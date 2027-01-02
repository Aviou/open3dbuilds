import { Matrix4, Triangle, Vector3 } from "three";
import { z } from "zod";
import type { PinNote, WorkbenchState } from "@/stores/useWorkbenchStore";

export const SNAPSHOT_BYTES = 16 * 1024 * 1024;
export const FEEDBACK_BYTES = 256 * 1024;
export const COMMENT_LIMIT = 40;
const MAX_VERTICES = 250_000;
const MAX_TRIANGLES = 200_000;
const MAX_BODIES = 256;
const id = z.string().min(1).max(160);
const identity = {
  projectId: id,
  version: z.number().int().positive().safe(),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
};

// Check numeric buffers in-place. Per-element schema errors for malformed meshes
// can otherwise allocate far more memory than the entire review file.
function triples(max: number, valid: (n: number) => boolean) {
  return z.custom<number[]>((v) =>
    Array.isArray(v) && v.length >= 3 && v.length <= max * 3 && v.length % 3 === 0 && v.every(valid),
  );
}
const bodySchema = z.object({
  partId: id,
  label: id,
  color: z.string().regex(/^#[0-9a-f]{6}$/i),
  positions: triples(MAX_VERTICES, n => Number.isFinite(n) && Math.abs(n) <= 1e7),
  indices: triples(MAX_TRIANGLES, n => Number.isInteger(n) && n >= 0),
}).strict().refine(b => b.indices.every(i => i < b.positions.length / 3));

const snapshotSchema = z.object({
  schema: z.literal("open3d/review@1"),
  ...identity,
  bodies: z.array(bodySchema).min(1).max(MAX_BODIES),
}).strict().refine(({bodies}) =>
  bodies.reduce((n, b) => n + b.positions.length, 0) <= MAX_VERTICES * 3 &&
  bodies.reduce((n, b) => n + b.indices.length, 0) <= MAX_TRIANGLES * 3,
);

const commentSchema = z.object({
  id: z.string().uuid(),
  body: z.number().int().nonnegative().lt(MAX_BODIES),
  triangle: z.number().int().nonnegative().lt(MAX_TRIANGLES),
  u: z.number().min(0).max(1),
  v: z.number().min(0).max(1),
  text: z.string().trim().min(1).max(1000),
}).strict().refine(c => c.u + c.v <= 1);
const feedbackSchema = z.object({
  schema: z.literal("open3d/feedback@1"),
  ...identity,
  reviewer: z.string().trim().min(1).max(60).regex(/^[^\r\n]+$/),
  comments: z.array(commentSchema).min(1).max(COMMENT_LIMIT),
}).strict().refine(f => new Set(f.comments.map(c => c.id)).size === f.comments.length);

export type Review = z.infer<typeof snapshotSchema>;
export type Feedback = z.infer<typeof feedbackSchema>;
export type Comment = Feedback["comments"][number];
export type Anchor = Omit<Comment, "id" | "text">;
type Source = Pick<WorkbenchState, "activeProjectId" | "activeVersion" | "isBuilding" | "parts" | "instances">;

async function fingerprint({projectId, version, bodies}: Pick<Review, "projectId" | "version" | "bodies">) {
  if (!globalThis.crypto?.subtle) throw new Error("Open this page via HTTPS or localhost to verify review files.");
  const data = new TextEncoder().encode(JSON.stringify([projectId, version, bodies]));
  if (data.length > SNAPSHOT_BYTES) throw new Error("Model exceeds the 16 MiB review limit.");
  const hash = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("");
}

export async function makeReview(source: Source): Promise<Review> {
  const {activeProjectId: projectId, activeVersion: version, instances, parts} = source;
  if (!projectId || source.isBuilding || !instances.length) throw new Error("Open a saved model and wait for the build to finish.");
  const meshes = new Map(parts.map(p => [p.partId, p]));
  let vertices = 0, triangles = 0;
  const bodies = instances.map(inst => {
    const mesh = meshes.get(inst.partId);
    if (!mesh) throw new Error("Incomplete model. Rebuild before sharing.");
    vertices += mesh.positions.length / 3;
    triangles += mesh.indices.length / 3;
    if (vertices > MAX_VERTICES || triangles > MAX_TRIANGLES || instances.length > MAX_BODIES)
      throw new Error("Review supports 256 bodies, 250,000 vertices and 200,000 triangles.");
    const matrix = new Matrix4().fromArray(inst.matrix16);
    const positions = new Float32Array(mesh.positions.length);
    const v = new Vector3();
    for (let i = 0; i < positions.length; i += 3)
      v.fromArray(mesh.positions, i).applyMatrix4(matrix).toArray(positions, i);
    const indices = Array.from(mesh.indices);
    if (matrix.determinant() < 0) {
      for (let i = 0; i < indices.length; i += 3) [indices[i], indices[i+1]] = [indices[i+1], indices[i]];
    }
    return {
      partId: mesh.partId, label: (inst.name || mesh.partId).slice(0, 160),
      color: /^#[0-9a-f]{6}$/i.test(inst.colorHex) ? inst.colorHex : "#abc8db",
      positions: Array.from(positions), indices,
    };
  });
  const digest = await fingerprint({projectId, version, bodies});
  const result = snapshotSchema.safeParse({schema: "open3d/review@1", projectId, version, digest, bodies});
  if (!result.success) throw new Error("Invalid mesh or project identity.");
  if (new Blob([JSON.stringify(result.data)]).size > SNAPSHOT_BYTES) throw new Error("Model exceeds the 16 MiB review limit.");
  return result.data;
}

function read(raw: string, limit: number) {
  if (raw.length > limit || new Blob([raw]).size > limit) throw new Error("File too large.");
  try { return JSON.parse(raw); }
  catch { throw new Error("Invalid JSON file."); }
}

export async function readReview(raw: string) {
  const value = read(raw, SNAPSHOT_BYTES);
  if (!Array.isArray(value?.bodies) || value.bodies.length > MAX_BODIES) throw new Error("Invalid review snapshot.");
  const result = snapshotSchema.safeParse(value);
  if (!result.success) throw new Error("Invalid review snapshot.");
  if (await fingerprint(result.data) !== result.data.digest) throw new Error("Review snapshot has changed.");
  return result.data;
}

export function readFeedback(raw: string): Feedback {
  const value = read(raw, FEEDBACK_BYTES);
  if (!Array.isArray(value?.comments) || value.comments.length > COMMENT_LIMIT) throw new Error("Invalid feedback.");
  const result = feedbackSchema.safeParse(value);
  if (!result.success) throw new Error("Invalid feedback. Check the name, comment text and file format.");
  return result.data;
}

export function makeFeedback({projectId, version, digest}: Review, reviewer: string, comments: Comment[]) {
  // Explicit field allowlist, even when passed a full snapshot or a rich UI object.
  return readFeedback(JSON.stringify({
    schema: "open3d/feedback@1", projectId, version, digest, reviewer,
    comments: comments.map(({id, body, triangle, u, v, text}) => ({id, body, triangle, u, v, text})),
  }));
}

function surface(review: Review, body: number, triangle: number) {
  const mesh = review.bodies[body];
  const offset = triangle * 3;
  if (!mesh || offset + 2 >= mesh.indices.length) throw new Error("Missing review surface.");
  const vertex = (i: number) => new Vector3().fromArray(mesh.positions, mesh.indices[offset + i] * 3);
  const tri = new Triangle(vertex(0), vertex(1), vertex(2));
  if (!tri.getArea()) throw new Error("Choose another surface.");
  return tri;
}

export function locate(review: Review, body: number, triangle: number, point: Vector3): Anchor {
  const weights = surface(review, body, triangle).getBarycoord(point, new Vector3());
  if (!weights) throw new Error("Choose another surface.");
  const u = Math.max(0, Math.min(1, weights.y));
  return {body, triangle, u, v: Math.max(0, Math.min(1 - u, weights.z))};
}

export function position(review: Review, {body, triangle, u, v}: Anchor) {
  const tri = surface(review, body, triangle);
  const point = tri.a.clone().multiplyScalar(1 - u - v).addScaledVector(tri.b, u).addScaledVector(tri.c, v);
  return {point: point.toArray(), normal: tri.getNormal(new Vector3()).toArray()};
}

export function mergeFeedback(review: Review, feedback: Feedback, existing: PinNote[]) {
  if (feedback.projectId !== review.projectId) throw new Error("Feedback belongs to a different project.");
  if (feedback.version !== review.version) throw new Error(`Open version ${feedback.version} to merge this feedback.`);
  if (feedback.digest !== review.digest) throw new Error("Geometry differs from the reviewed snapshot.");
  const notes = [...existing];
  const known = new Set(existing.map(p => p.id));
  for (const comment of feedback.comments) {
    const id = "review-" + comment.id;
    const anchor = position(review, comment);
    if (known.has(id)) continue; // Local edits, replies and resolutions always win.
    const {partId, label} = review.bodies[comment.body];
    notes.push({
      id, index: notes.length + 1, partId, partLabel: label, ...anchor,
      text: `[${feedback.reviewer}] ${comment.text}`, status: "open", createdAt: new Date().toISOString(),
    });
  }
  if (notes.length > 200) throw new Error("Merge would exceed the 200-pin project limit.");
  return notes;
}

export function downloadReview(data: Review | Feedback) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data)], {type: "application/json"}));
  const link = document.createElement("a");
  link.href = url;
  link.download = `v${data.version}-${data.digest.slice(0, 8)}.${"comments" in data ? "feedback" : "review"}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
