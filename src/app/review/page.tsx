"use client";

import { useMemo, useState } from "react";
import { Canvas } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import { Box3, DoubleSide, Vector3 } from "three";
import { WebglErrorBoundary } from "@/components/viewport/WebglErrorBoundary";
import {
  type Anchor, type Comment, type Review, COMMENT_LIMIT, SNAPSHOT_BYTES,
  downloadReview, locate, makeFeedback, position, readReview,
} from "@/lib/review";

function Viewer({review, comments, picked, select, onError}: {
  review: Review;
  comments: Comment[];
  picked: Anchor | null;
  select: (a: Anchor) => void;
  onError: (message: string) => void;
}) {
  const {center, radius, bodies} = useMemo(() => {
    const box = new Box3();
    const bodies = review.bodies.map(body => {
      box.union(new Box3().setFromArray(body.positions));
      return {...body, positions: new Float32Array(body.positions), indices: new Uint32Array(body.indices)};
    });
    return {center: box.getCenter(new Vector3()), radius: box.getSize(new Vector3()).length() / 2 || 1, bodies};
  }, [review]);
  const eye = new Vector3(2.6, -2.6, 2).multiplyScalar(radius).add(center);
  return (
    <div className="h-[clamp(240px,40dvh,480px)] touch-none overflow-hidden rounded-2xl bg-[#e6ecf2]">
      <WebglErrorBoundary>
        <Canvas frameloop="demand" dpr={[1, 2]}
          camera={{position: eye.toArray(), up: [0,0,1], near: radius / 1000, far: radius * 100, fov: 45}}>
          <OrbitControls target={center} minDistance={radius * 0.1} maxDistance={radius * 15} />
          <ambientLight intensity={0.9} />
          <directionalLight position={[5, -4, 8]} intensity={2} />
          <directionalLight position={[-3, 5, -2]} intensity={1.2} />
          {bodies.map((body, i) => (
            <mesh key={i} onClick={e => {
              e.stopPropagation();
              if (e.delta > 5 || e.faceIndex == null) return;
              try { select(locate(review, i, e.faceIndex, e.point)); }
              catch { onError("Choose another surface."); }
            }}>
              <bufferGeometry>
                <bufferAttribute attach="attributes-position" args={[body.positions, 3]} />
                <bufferAttribute attach="index" args={[body.indices, 1]} />
              </bufferGeometry>
              <meshStandardMaterial color={body.color} flatShading side={DoubleSide} />
            </mesh>
          ))}
          {[...comments, ...(picked ? [picked] : [])].map((a, i) => (
            <mesh key={i} position={position(review, a).point}>
              <sphereGeometry args={[radius * 0.024, 16, 12]} />
              <meshBasicMaterial color={a === picked ? "#ff7415" : "#1266ca"} />
            </mesh>
          ))}
        </Canvas>
      </WebglErrorBoundary>
    </div>
  );
}

const action = "min-h-11 rounded-xl bg-[#172d42] px-4 py-2 text-sm font-medium text-white disabled:opacity-40";
const input = "w-full rounded-xl border border-black/15 bg-white px-3 py-2 text-base";
export default function ReviewPage() {
  const [review, setReview] = useState<Review | null>(null);
  const [reviewer, setReviewer] = useState("");
  const [comments, setComments] = useState<Comment[]>([]);
  const [picked, setPicked] = useState<Anchor | null>(null);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function open(file: File) {
    setBusy(true);
    setError("");
    try {
      if (file.size > SNAPSHOT_BYTES) throw new Error("Reviews are limited to 16 MiB.");
      setReview(await readReview(await file.text()));
    } catch (e) { setError(e instanceof Error ? e.message : "Could not open snapshot."); }
    finally { setBusy(false); }
  }

  return (
    <main className="mx-auto max-w-2xl space-y-4 p-4 pb-14 text-sm text-[#172d42]">
      <header className="flex items-center justify-between gap-2">
        <h1 className="text-xl font-semibold">3D review</h1>
        {review && <span className="rounded-full bg-blue-50 px-3 py-1 font-mono text-xs">v{review.version} · {review.digest.slice(0,8)}</span>}
      </header>
      {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-red-800">{error}</p>}
      {!review ? (
        <section className="space-y-4 rounded-2xl border border-black/10 bg-white p-5">
          <h2 className="text-lg font-medium">Open a review snapshot</h2>
          <p>Choose the .review.json file shared from My Projects. You can mark surfaces and return feedback without changing the model.</p>
          <input type="file" aria-label="Review snapshot" accept=".json,application/json" disabled={busy}
            className="block w-full text-sm file:mr-3 file:min-h-11 file:rounded-xl file:bg-[#172d42] file:px-4 file:text-white"
            onChange={event => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) void open(file);
            }} />
          <p className="text-xs text-slate-600">{busy ? "Verifying file…" : "Files stay in this browser. Send downloads yourself."}</p>
        </section>
      ) : (
        <>
          <p>Drag to rotate, pinch to zoom and tap a surface to mark it.</p>
          <Viewer review={review} comments={comments} picked={picked} onError={setError}
            select={a => {setPicked(a); setError("");}} />
          <form className="space-y-3" onSubmit={event => {
            event.preventDefault();
            if (!picked || !draft.trim() || comments.length >= COMMENT_LIMIT) return;
            setComments([...comments, {...picked, id: crypto.randomUUID(), text: draft.trim()}]);
            setDraft("");
            setPicked(null);
          }}>
            <p role="status" className="break-words font-medium">
              {picked ? `${review.bodies[picked.body].label} · ${position(review, picked).point.map(n => n.toFixed(1)).join(", ")} mm` : "Tap a surface to add a comment"}
            </p>
            <textarea className={input} rows={2} aria-label="Comment" placeholder="What should change here?"
              value={draft} maxLength={1000} onChange={e => setDraft(e.target.value)} />
            <button type="submit" className={action} disabled={!picked || !draft.trim() || comments.length >= COMMENT_LIMIT}>Add comment</button>
          </form>
          <section className="space-y-3 border-t border-black/10 pt-4">
            <h2 className="font-semibold">Feedback ({comments.length}/{COMMENT_LIMIT})</h2>
            {comments.map(c => (
              <div key={c.id} className="flex items-center gap-2 rounded-xl bg-white px-3 py-2">
                <p className="min-w-0 flex-1 break-words"><b>{review.bodies[c.body].label}</b><br/>{c.text}</p>
                <button type="button" className="min-h-11 text-red-800"
                  onClick={() => setComments(comments.filter(other => other.id !== c.id))}>Remove</button>
              </div>
            ))}
            <input aria-label="Reviewer name" placeholder="Your name or alias" maxLength={60}
              value={reviewer} className={input} onChange={e => setReviewer(e.target.value)} />
            <button className={action} disabled={!comments.length || !reviewer.trim() || !!draft.trim()}
              onClick={() => {
                try { downloadReview(makeFeedback(review, reviewer, comments)); }
                catch (e) { setError(e instanceof Error ? e.message : "Could not download."); }
              }}>Download feedback</button>
            <p className="text-xs text-slate-600">Add any draft before downloading. Send the .feedback.json file back to the owner. Closing this page clears the session.</p>
          </section>
        </>
      )}
    </main>
  );
}
