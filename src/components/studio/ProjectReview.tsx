"use client";

import { useState } from "react";
import { useWorkbenchStore } from "@/stores/useWorkbenchStore";
import {
  type Feedback, FEEDBACK_BYTES, downloadReview, makeReview, mergeFeedback, readFeedback,
} from "@/lib/review";

async function currentReview() {
  const before = useWorkbenchStore.getState();
  const review = await makeReview(before);
  const now = useWorkbenchStore.getState();
  if (now.activeView !== "workbench" || now.isBuilding || now.activeVersion !== before.activeVersion ||
      now.activeProjectId !== before.activeProjectId || now.parts !== before.parts || now.instances !== before.instances)
    throw new Error("The model changed during verification. Try again.");
  return review;
}

const button = "rounded-lg border border-black/10 bg-white px-2.5 py-2 font-medium hover:bg-black/5 disabled:opacity-40";

export function ProjectReview() {
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setMessage("");
    try { await action(); }
    catch (e) { setMessage(e instanceof Error ? e.message : "Could not process file."); }
    finally { setBusy(false); }
  }

  async function share() {
    const state = useWorkbenchStore.getState();
    if (!state.activeProjectId) await state.saveCurrentProjectToDb();
    const snapshot = await currentReview();
    downloadReview(snapshot);
    setMessage(`Snapshot v${snapshot.version} · ${snapshot.digest.slice(0, 8)} downloaded.`);
  }

  async function load(file: File) {
    setFeedback(null);
    if (file.size > FEEDBACK_BYTES) throw new Error("Feedback exceeds 256 KiB.");
    const incoming = readFeedback(await file.text());
    const snapshot = await currentReview();
    const existing = useWorkbenchStore.getState().pinNotes;
    const merged = mergeFeedback(snapshot, incoming, existing);
    if (merged.length === existing.length) setMessage("Feedback already merged.");
    else setFeedback(incoming);
  }

  async function apply() {
    if (!feedback) return;
    // The author can change the model or resolve pins while reading the preview.
    const snapshot = await currentReview();
    const existing = useWorkbenchStore.getState().pinNotes;
    const pinNotes = mergeFeedback(snapshot, feedback, existing);
    useWorkbenchStore.setState({pinNotes});
    setFeedback(null);
    await useWorkbenchStore.getState().saveCurrentProjectToDb();
    const added = pinNotes.length - existing.length;
    setMessage(`Added ${added} review ${added === 1 ? "pin" : "pins"}.`);
  }

  return (
    <details className="text-[12px] text-slate-800">
      <summary className="cursor-pointer py-1 font-medium">Team review</summary>
      <div className="mt-1 max-h-[45dvh] space-y-2 overflow-auto rounded-xl bg-slate-50 p-2.5">
        <p>Share all built parts, including hidden ones, without chat or history. Send the snapshot to a teammate to open in the{" "}
          <a className="text-blue-700 underline" href="/review" target="_blank" rel="noopener noreferrer">mobile viewer</a>.
        </p>
        <button type="button" className={button} disabled={busy} onClick={() => void run(share)}>Download snapshot</button>
        <label className="block">Open feedback
          <input type="file" accept=".json,application/json" disabled={busy} aria-label="Open feedback"
            className="mt-1 block w-full file:mr-2 file:rounded-lg file:border file:border-black/10 file:bg-white file:p-2"
            onChange={event => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) void run(() => load(file));
            }} />
        </label>
        {message && <p role="status">{message}</p>}
        {feedback && (
          <>
            <p className="break-words font-medium">{feedback.reviewer} · v{feedback.version} · {feedback.digest.slice(0, 8)}</p>
            <ol className="list-inside list-decimal space-y-1">
              {feedback.comments.map(c => <li className="break-words" key={c.id}>{c.text}</li>)}
            </ol>
            <p>Names are unverified. Only merge trusted comments. Open pins may be sent with your next AI request. Existing pins stay unchanged.</p>
            <div className="flex gap-2">
              <button type="button" className={button} disabled={busy} onClick={() => void run(apply)}>Merge as pins</button>
              <button type="button" className={button} disabled={busy} onClick={() => setFeedback(null)}>Cancel</button>
            </div>
          </>
        )}
      </div>
    </details>
  );
}
