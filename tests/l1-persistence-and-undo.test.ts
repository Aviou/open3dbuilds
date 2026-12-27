import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  _resetMemoryProjectStoreForTests,
  createProjectId,
  deleteSavedProject,
  getSavedProject,
  listSavedProjects,
  parseProjectBundle,
  putSavedProject,
  renameSavedProject,
  serializeProjectBundle,
  type SavedProjectRecord,
} from "@/lib/vfs/project-db";
import {
  applyRedo,
  applyUndo,
  createEmptyUndoState,
  pushUndoSnapshot,
  type EditSnapshot,
} from "@/lib/vfs/undo-stack";

function makeSnap(params: Record<string, number>, label: string, coalesceKey?: string, ts = 1000): EditSnapshot {
  return {
    kind: "draft",
    label,
    coalesceKey,
    timestamp: ts,
    activeVersion: 1,
    params,
    suppressedFeatures: {},
    customSpec: null,
  };
}

describe("L1 multi-project IndexedDB store & portable .o3d.json bundles", () => {
  it("supports CRUD, folder rename, and lossless .o3d.json round-trip", async () => {
    _resetMemoryProjectStoreForTests();
    const id = createProjectId();
    const rec: SavedProjectRecord = {
      id,
      title: "Desk Organizer",
      folder: "Office",
      assemblyId: "custom",
      customSpec: {
        id: "org-1",
        title: "Desk Organizer",
        description: "Tray",
        primitives: [{ id: "b1", name: "Base", kind: "box", position: [0, 0, 5], size: [100, 60, 10], colorHex: "#4b79b5" }],
      },
      params: { scale: 1.0 },
      paramDefs: [],
      suppressedFeatures: {},
      versions: [],
      versionCount: 2,
      activeVersion: 2,
      mode: "editor",
      chatMessages: [{ id: "m1", role: "user", content: "Make a desk tray", timestamp: "12:00" }],
      pinNotes: [],
      partCount: 1,
      massGrams: 42.5,
      createdAt: 1700000000000,
      updatedAt: 1700000001000,
    };

    await putSavedProject(rec);
    const loaded = await getSavedProject(id);
    assert.equal(loaded?.title, "Desk Organizer");
    assert.equal(loaded?.folder, "Office");

    await renameSavedProject(id, "Desk Tray Pro", "Studio");
    const list = await listSavedProjects();
    assert.equal(list.length, 1);
    assert.equal(list[0].title, "Desk Tray Pro");
    assert.equal(list[0].folder, "Studio");

    const updated = await getSavedProject(id);
    assert.ok(updated);
    const bundleJson = serializeProjectBundle(updated);
    const imported = parseProjectBundle(bundleJson);
    assert.notEqual(imported.id, updated.id, "Imported bundle must get a fresh local project ID");
    assert.equal(imported.title, "Desk Tray Pro");
    assert.equal(imported.customSpec?.primitives.length, 1);

    await deleteSavedProject(id);
    assert.equal((await listSavedProjects()).length, 0);
  });
});

describe("L1 two-layer undo/redo stack & slider coalescing", () => {
  it("coalesces rapid slider ticks on the same key and restores cleanly via undo/redo", () => {
    let state = createEmptyUndoState();
    // Simulate rapid dragging of `width` from 80 -> 85 -> 90 within 200ms
    state = pushUndoSnapshot(state, makeSnap({ width: 80 }, "Adjust width", "param:width", 1000));
    state = pushUndoSnapshot(state, makeSnap({ width: 85 }, "Adjust width", "param:width", 1120));
    state = pushUndoSnapshot(state, makeSnap({ width: 90 }, "Adjust width", "param:width", 1240));
    assert.equal(state.past.length, 1, "Rapid drags on same parameter must coalesce into 1 undo step");
    assert.equal(state.hasUnsavedDraft, true);

    // Separate parameter edit after pause pushes a second undo step
    state = pushUndoSnapshot(state, makeSnap({ width: 95, height: 20 }, "Adjust height", "param:height", 2000));
    assert.equal(state.past.length, 2);

    const u1 = applyUndo(state, makeSnap({ width: 95, height: 30 }, "current", undefined, 2100));
    assert.ok(u1);
    assert.equal(u1.target.params.height, 20);

    const u2 = applyUndo(u1.nextState, u1.target);
    assert.ok(u2);
    assert.equal(u2.target.params.width, 80);

    const r1 = applyRedo(u2.nextState, u2.target);
    assert.ok(r1);
    assert.equal(r1.target.params.width, 95);
    assert.equal(r1.target.params.height, 20);
  });
});
