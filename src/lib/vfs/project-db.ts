// Browser-local IndexedDB Multi-Project Library + Portable `.o3d.json` Bundle Format.
// Replaces tab-ephemeral sessionStorage so projects, folders, version histories, and pins
// survive browser restarts, with a zero-crash in-memory fallback for SSR / Node tests.

import type { CustomAssemblySpec, ParamDef } from "@/workers/protocol";
import type { ProjectVersionSnapshot } from "./project-store";

export interface SavedProjectMeta {
  id: string;
  title: string;
  folder: string;
  assemblyId: string;
  partCount: number;
  massGrams: number;
  versionCount: number;
  activeVersion: number;
  updatedAt: number;
  createdAt: number;
  thumbnailDataUrl?: string;
}

export interface SavedProjectRecord extends SavedProjectMeta {
  customSpec: CustomAssemblySpec | null;
  params: Record<string, number>;
  paramDefs: ParamDef[];
  suppressedFeatures: Record<string, boolean>;
  versions: ProjectVersionSnapshot[];
  mode: "editor" | "try_it" | "build_it" | "stress_test";
  chatMessages: Array<{
    id: string;
    role: "user" | "assistant" | "system";
    content: string;
    timestamp: string;
  }>;
  pinNotes: Array<{
    id: string;
    index: number;
    partId: string;
    partLabel: string;
    point: [number, number, number];
    normal: [number, number, number];
    text: string;
    status: "open" | "resolved";
    reply?: string;
    createdAt: string;
  }>;
}

const DB_NAME = "open3dbuilds_projects_v1";
const DB_VERSION = 1;
const STORE_NAME = "projects";
const LAST_PROJECT_KEY = "open3dbuilds:last_project_id:v1";

// In-memory fallback for SSR, Node unit tests, or restricted private-browsing contexts.
const memoryStore = new Map<string, SavedProjectRecord>();
let memoryLastProjectId: string | null = null;

function hasIndexedDb(): boolean {
  return typeof indexedDB !== "undefined" && indexedDB !== null;
}

function openProjectDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: "id" });
        store.createIndex("updatedAt", "updatedAt", { unique: false });
        store.createIndex("folder", "folder", { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Failed to open IndexedDB"));
  });
}

export function createProjectId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `proj-${crypto.randomUUID().slice(0, 12)}`;
  }
  return `proj-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export async function putSavedProject(record: SavedProjectRecord): Promise<void> {
  const clean: SavedProjectRecord = {
    ...record,
    folder: record.folder.trim() || "My Projects",
    updatedAt: record.updatedAt || Date.now(),
    createdAt: record.createdAt || Date.now(),
  };
  memoryStore.set(clean.id, clean);
  if (!hasIndexedDb()) return;
  try {
    const db = await openProjectDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(clean);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("IndexedDB write failed"));
    });
    db.close();
  } catch {
    // Keep memoryStore copy if IndexedDB is blocked or full
  }
}

export async function getSavedProject(id: string): Promise<SavedProjectRecord | null> {
  if (!hasIndexedDb()) return memoryStore.get(id) ?? null;
  try {
    const db = await openProjectDb();
    const result = await new Promise<SavedProjectRecord | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(id);
      req.onsuccess = () => resolve((req.result as SavedProjectRecord | undefined) ?? null);
      req.onerror = () => reject(req.error ?? new Error("IndexedDB read failed"));
    });
    db.close();
    return result ?? memoryStore.get(id) ?? null;
  } catch {
    return memoryStore.get(id) ?? null;
  }
}

export async function listSavedProjects(): Promise<SavedProjectMeta[]> {
  let rows: SavedProjectRecord[] = [];
  if (!hasIndexedDb()) {
    rows = Array.from(memoryStore.values());
  } else {
    try {
      const db = await openProjectDb();
      rows = await new Promise<SavedProjectRecord[]>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readonly");
        const req = tx.objectStore(STORE_NAME).getAll();
        req.onsuccess = () => resolve((req.result as SavedProjectRecord[]) ?? []);
        req.onerror = () => reject(req.error ?? new Error("IndexedDB list failed"));
      });
      db.close();
    } catch {
      rows = Array.from(memoryStore.values());
    }
  }
  return rows
    .map((r) => ({
      id: r.id,
      title: r.title,
      folder: r.folder || "My Projects",
      assemblyId: r.assemblyId,
      partCount: r.partCount,
      massGrams: r.massGrams,
      versionCount: r.versions?.length ?? r.versionCount ?? 1,
      activeVersion: r.activeVersion ?? 1,
      updatedAt: r.updatedAt,
      createdAt: r.createdAt,
      thumbnailDataUrl: r.thumbnailDataUrl,
    }))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function deleteSavedProject(id: string): Promise<void> {
  memoryStore.delete(id);
  if (!hasIndexedDb()) return;
  try {
    const db = await openProjectDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("IndexedDB delete failed"));
    });
    db.close();
  } catch {
    // ignore
  }
}

export async function renameSavedProject(id: string, title: string, folder?: string): Promise<SavedProjectRecord | null> {
  const existing = await getSavedProject(id);
  if (!existing) return null;
  const next: SavedProjectRecord = {
    ...existing,
    title: title.trim() || existing.title,
    folder: folder !== undefined ? (folder.trim() || "My Projects") : existing.folder,
    updatedAt: Date.now(),
  };
  await putSavedProject(next);
  return next;
}

export function getLastActiveProjectId(): string | null {
  if (typeof localStorage === "undefined") return memoryLastProjectId;
  try {
    return localStorage.getItem(LAST_PROJECT_KEY);
  } catch {
    return memoryLastProjectId;
  }
}

export function setLastActiveProjectId(id: string | null): void {
  memoryLastProjectId = id;
  if (typeof localStorage === "undefined") return;
  try {
    if (id) localStorage.setItem(LAST_PROJECT_KEY, id);
    else localStorage.removeItem(LAST_PROJECT_KEY);
  } catch {
    // ignore
  }
}

export interface PortableProjectBundle {
  format: "open3dbuilds-project";
  schemaVersion: 1;
  exportedAt: string;
  project: SavedProjectRecord;
}

/** Serializes a saved project (including full version history & pins) into `.o3d.json`. */
export function serializeProjectBundle(record: SavedProjectRecord): string {
  const bundle: PortableProjectBundle = {
    format: "open3dbuilds-project",
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    project: record,
  };
  return JSON.stringify(bundle, null, 2);
}

/** Parses and validates a `.o3d.json` bundle, assigning a fresh local project ID on import. */
export function parseProjectBundle(rawJson: string): SavedProjectRecord {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error("Project file is not valid JSON.");
  }
  if (!parsed || typeof parsed !== "object") {
    throw new Error("Project file must be a JSON object.");
  }
  const obj = parsed as Partial<PortableProjectBundle>;
  if (obj.format !== "open3dbuilds-project" || !obj.project || typeof obj.project !== "object") {
    throw new Error("Unrecognized project file format (expected open3dbuilds-project v1).");
  }
  const p = obj.project;
  const now = Date.now();
  return {
    id: createProjectId(),
    title: typeof p.title === "string" && p.title.trim() ? p.title.trim().slice(0, 120) : "Imported Project",
    folder: typeof p.folder === "string" && p.folder.trim() ? p.folder.trim().slice(0, 60) : "My Projects",
    assemblyId: typeof p.assemblyId === "string" ? p.assemblyId : "custom",
    customSpec: p.customSpec ?? null,
    params: p.params && typeof p.params === "object" ? { ...p.params } : {},
    paramDefs: Array.isArray(p.paramDefs) ? p.paramDefs : [],
    suppressedFeatures:
      p.suppressedFeatures && typeof p.suppressedFeatures === "object" ? { ...p.suppressedFeatures } : {},
    versions: Array.isArray(p.versions) ? p.versions : [],
    activeVersion: typeof p.activeVersion === "number" ? p.activeVersion : 1,
    mode: p.mode === "try_it" || p.mode === "build_it" || p.mode === "stress_test" ? p.mode : "editor",
    chatMessages: Array.isArray(p.chatMessages) ? p.chatMessages.slice(-40) : [],
    pinNotes: Array.isArray(p.pinNotes) ? p.pinNotes.slice(0, 200) : [],
    partCount: typeof p.partCount === "number" ? p.partCount : 0,
    massGrams: typeof p.massGrams === "number" ? p.massGrams : 0,
    versionCount: Array.isArray(p.versions) ? p.versions.length : 1,
    createdAt: now,
    updatedAt: now,
    thumbnailDataUrl: typeof p.thumbnailDataUrl === "string" ? p.thumbnailDataUrl : undefined,
  };
}

/** Clears the in-memory fallback store (for isolated unit tests). */
export function _resetMemoryProjectStoreForTests(): void {
  memoryStore.clear();
  memoryLastProjectId = null;
}
