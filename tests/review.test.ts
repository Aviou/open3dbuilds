import { it } from "node:test";
import assert from "node:assert/strict";
import { Matrix4, Vector3 } from "three";
import {
  type Feedback, FEEDBACK_BYTES, locate, makeFeedback, makeReview, mergeFeedback,
  position, readFeedback, readReview,
} from "@/lib/review";
import type { PackedPartMesh, PartInstance } from "@/workers/protocol";

const source = {
  activeProjectId: "proj-42", activeVersion: 4, isBuilding: false,
  parts: [{
    partId: "side",
    positions: new Float32Array([0,0,0, 4,0,0, 0,4,0]),
    indices: new Uint32Array([0,1,2]),
    features: [{summary:"confidential"}],
  } as PackedPartMesh],
  instances: [{
    partId: "side", name: "Side A", colorHex: "#bca012",
    matrix16: new Float32Array(new Matrix4().makeTranslation(11, -8, 2).toArray()),
  } as PartInstance],
  byok: {key:"confidential"}, pinNotes:[{text:"confidential"}],
  chatMessages: ["confidential"], versions: ["confidential"],
};

const comment = {
  id: "c7802025-0d06-44df-b986-7e14f40e8ed9",
  body: 0, triangle: 0, u: 0.25, v: 0.25, text: "Round this edge",
};

it("shares only mesh data and returns only new feedback", async () => {
  const snapshot = await makeReview(source);
  const review = await readReview(JSON.stringify(snapshot));
  assert.deepEqual(review, snapshot);
  assert.ok(!JSON.stringify(snapshot).includes("confidential"));
  const richComment = {...comment, reply: "confidential"};
  const feedback = makeFeedback(review, "Lee", [richComment]);
  assert.deepEqual(readFeedback(JSON.stringify(feedback)), {
    schema: "open3d/feedback@1", projectId: "proj-42", version: 4,
    digest: review.digest, reviewer: "Lee", comments: [comment],
  });
});

it("reconstructs the exact surface point and outward normal, including mirrored instances", async () => {
  const mirrored = {
    ...source.instances[0], name: "Side B",
    matrix16: new Float32Array(new Matrix4().makeScale(-1, 1, 1).toArray()),
  };
  const review = await makeReview({...source, instances:[...source.instances, mirrored]});
  const first = locate(review, 0, 0, new Vector3(12,-7,2));
  assert.deepEqual(first, {body:0, triangle:0, u:0.25, v:0.25});
  assert.deepEqual(position(review, first), {point:[12,-7,2], normal:[0,0,1]});
  const hit = locate(review, 1, 0, new Vector3(-1,1,0));
  const result = position(review, hit);
  assert.deepEqual(result.point, [-1,1,0]);
  assert.equal(result.normal[2], 1);
});

it("merges once per ID without reverting locally edited or resolved comments", async () => {
  const review = await makeReview(source);
  const first = makeFeedback(review, "Lee", [comment]);
  const pins = mergeFeedback(review, first, []);
  assert.equal(pins[0].partId, "side");
  assert.deepEqual(pins[0].point, [12,-7,2]);
  assert.equal(pins[0].text, "[Lee] Round this edge");
  const existing = [{...pins[0], text:"Locally edited", reply:"Done", status:"resolved" as const}];
  const next = makeFeedback(review, "Lee", [comment, {...comment, id:crypto.randomUUID()}]);
  const merged = mergeFeedback(review, next, existing);
  assert.equal(existing.length, 1);
  assert.equal(merged.length, 2);
  assert.equal(merged[1].index, 2);
  assert.deepEqual(merged[0], existing[0]);
  assert.deepEqual(mergeFeedback(review, next, merged), merged);
});

it("rejects foreign projects, stale versions, geometry changes and invalid triangles atomically", async () => {
  const review = await makeReview(source);
  const feedback = makeFeedback(review, "Lee", [comment]);
  const merge = (patch: Partial<Feedback>) => mergeFeedback(review, {...feedback, ...patch}, []);
  assert.throws(() => merge({projectId:"proj-43"}), /different project/);
  assert.throws(() => merge({version:3}), /version 3/);
  const edited = await makeReview({...source, parts: [{...source.parts[0], positions: new Float32Array([0,0,0, 5,0,0, 0,4,0])}]});
  assert.throws(() => mergeFeedback(edited, feedback, []), /Geometry differs/);
  for (const patch of [{triangle:1}, {body:1}]) {
    const conflicting = makeFeedback(review, "Lee", [comment, {...comment, id:crypto.randomUUID(), ...patch}]);
    assert.throws(() => mergeFeedback(review, conflicting, []), /surface/);
  }
  await assert.rejects(makeReview({...source, isBuilding:true}));
  await assert.rejects(makeReview({...source, activeProjectId:null}));
});

it("rejects changed or malformed snapshots before rendering", async () => {
  const review = await makeReview(source);
  for (const change of [{indices:[0,1,3]}, {positions:[0,0]}, {color:"url(bad)"}, {extra:42}, {label:"renamed"}]) {
    const copy = {...review, bodies:[{...review.bodies[0], ...change}]};
    await assert.rejects(readReview(JSON.stringify(copy)), /snapshot/);
  }
  await assert.rejects(readReview(JSON.stringify({...review, schema:"open3d/review@2"})));
});

it("rejects hidden fields, duplicate IDs, out-of-bounds anchors and oversized feedback", async () => {
  const review = await makeReview(source);
  const feedback = makeFeedback(review, "Lee", [comment]);
  for (const patch of [
    {reviewer:" "}, {schema:"open3d/feedback@2"}, {history:[]}, {comments:[]}, {comments:[comment,comment]},
    ...[{id:"?"}, {u:1}, {v:-1}, {text:" "}, {point:[10,4,2]}, {triangle:0.3}, {text:"a".repeat(1001)}]
      .map(value => ({comments:[{...comment, ...value}]})),
  ]) assert.throws(() => readFeedback(JSON.stringify({...feedback, ...patch})), /Invalid feedback/);
  assert.throws(() => readFeedback(" ".repeat(FEEDBACK_BYTES+1)), /too large/);
});
