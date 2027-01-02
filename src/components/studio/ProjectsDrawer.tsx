"use client";

// Multi-Project Library Drawer backed by browser IndexedDB + portable `.o3d.json` bundles.

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Download,
  Folder,
  FolderOpen,
  Pencil,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useWorkbenchStore } from "@/stores/useWorkbenchStore";
import { ProjectReview } from "./ProjectReview";

function formatRelative(ts: number): string {
  const diff = Math.max(0, Date.now() - ts);
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

export function ProjectsDrawer() {
  const open = useWorkbenchStore((s) => s.projectsDrawerOpen);
  const setOpen = useWorkbenchStore((s) => s.setProjectsDrawerOpen);
  const savedProjects = useWorkbenchStore((s) => s.savedProjects);
  const activeProjectId = useWorkbenchStore((s) => s.activeProjectId);
  const refreshProjectLibrary = useWorkbenchStore((s) => s.refreshProjectLibrary);
  const openSavedProject = useWorkbenchStore((s) => s.openSavedProject);
  const deleteSavedProjectById = useWorkbenchStore((s) => s.deleteSavedProjectById);
  const renameSavedProjectById = useWorkbenchStore((s) => s.renameSavedProjectById);
  const exportActiveProjectJson = useWorkbenchStore((s) => s.exportActiveProjectJson);
  const importProjectJson = useWorkbenchStore((s) => s.importProjectJson);
  const goHome = useWorkbenchStore((s) => s.goHome);

  const [query, setQuery] = useState("");
  const [selectedFolder, setSelectedFolder] = useState<string>("All");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editFolder, setEditFolder] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) void refreshProjectLibrary();
  }, [open, refreshProjectLibrary]);

  const folders = useMemo(() => {
    const set = new Set<string>();
    for (const p of savedProjects) set.add(p.folder || "My Projects");
    return ["All", ...Array.from(set).sort()];
  }, [savedProjects]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return savedProjects.filter((p) => {
      if (selectedFolder !== "All" && (p.folder || "My Projects") !== selectedFolder) return false;
      if (!q) return true;
      return p.title.toLowerCase().includes(q) || (p.folder || "").toLowerCase().includes(q);
    });
  }, [savedProjects, selectedFolder, query]);

  if (!open) return null;

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const text = await file.text();
    await importProjectJson(text);
  };

  return (
    <div
      data-testid="projects-drawer"
      className="o3d-drawer fixed left-3 top-[56px] bottom-3 z-40 flex w-[340px] max-w-[calc(100vw-24px)] flex-col overflow-hidden"
    >
      <div className="flex items-center justify-between border-b border-black/8 px-3.5 py-2.5">
        <div className="flex items-center gap-2">
          <FolderOpen className="h-4 w-4 text-[#257de0]" />
          <span className="text-[13.5px] font-semibold text-[#000000e6]">My Projects</span>
          <span className="rounded-full bg-black/5 px-1.5 py-0.5 font-mono-num text-[10.5px] text-[#00000080]">
            {savedProjects.length}
          </span>
        </div>
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="flex h-6 w-6 items-center justify-center rounded-lg text-[#00000080] hover:bg-black/5"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Actions + Search */}
      <div className="space-y-2 border-b border-black/8 px-3 py-2.5">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              goHome();
            }}
            className="flex flex-1 items-center justify-center gap-1 rounded-lg bg-[#0b0b0b] px-2.5 py-1.5 text-[11.5px] font-medium text-white hover:bg-[#222]"
          >
            <Plus className="h-3.5 w-3.5" />
            New
          </button>
          <button
            type="button"
            onClick={() => void exportActiveProjectJson()}
            title="Export active project (.o3d.json)"
            className="flex items-center gap-1 rounded-lg border border-black/12 bg-white px-2.5 py-1.5 text-[11.5px] font-medium text-[#000000cc] hover:bg-black/5"
          >
            <Download className="h-3.5 w-3.5" />
            Backup
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            title="Import .o3d.json project"
            className="flex items-center gap-1 rounded-lg border border-black/12 bg-white px-2.5 py-1.5 text-[11.5px] font-medium text-[#000000cc] hover:bg-black/5"
          >
            <Upload className="h-3.5 w-3.5" />
            Open
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,.o3d.json,application/json"
            onChange={(e) => void handleImportFile(e)}
            className="hidden"
          />
        </div>

        <ProjectReview />

        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[#00000055]" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search projects or folders…"
            className="h-7 w-full rounded-lg border border-black/10 bg-[#faf9f5] pl-8 pr-2.5 text-[12px] outline-none focus:border-[#257de0]"
          />
        </div>

        {folders.length > 2 && (
          <div className="flex flex-wrap gap-1">
            {folders.map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setSelectedFolder(f)}
                className={`flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium transition ${
                  selectedFolder === f
                    ? "bg-[#e7f2fc] text-[#257de0]"
                    : "bg-black/[0.04] text-[#00000099] hover:bg-black/8"
                }`}
              >
                <Folder className="h-2.5 w-2.5" />
                {f}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Project list */}
      <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
        {filtered.length === 0 ? (
          <div className="px-3 py-8 text-center text-[12px] text-[#00000066]">
            {savedProjects.length === 0
              ? "Projects auto-save locally in your browser's IndexedDB."
              : "No matching projects."}
          </div>
        ) : (
          filtered.map((proj) => {
            const isActive = proj.id === activeProjectId;
            const isEditing = editingId === proj.id;
            return (
              <div
                key={proj.id}
                className={`group rounded-xl border p-2.5 transition ${
                  isActive
                    ? "border-[#257de0]/40 bg-[#e7f2fc]/50"
                    : "border-black/8 bg-white hover:border-black/15"
                }`}
              >
                {isEditing ? (
                  <div className="space-y-1.5">
                    <input
                      type="text"
                      value={editTitle}
                      onChange={(e) => setEditTitle(e.target.value)}
                      placeholder="Project name"
                      className="h-7 w-full rounded-md border border-black/15 px-2 text-[12px]"
                    />
                    <input
                      type="text"
                      value={editFolder}
                      onChange={(e) => setEditFolder(e.target.value)}
                      placeholder="Folder (e.g. My Projects)"
                      className="h-7 w-full rounded-md border border-black/15 px-2 text-[11.5px]"
                    />
                    <div className="flex justify-end gap-1">
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="rounded-md px-2 py-1 text-[11px] text-[#00000080] hover:bg-black/5"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          void renameSavedProjectById(proj.id, editTitle, editFolder);
                          setEditingId(null);
                        }}
                        className="rounded-md bg-[#257de0] px-2.5 py-1 text-[11px] font-medium text-white"
                      >
                        Save
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        void openSavedProject(proj.id);
                        setOpen(false);
                      }}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-[12.5px] font-semibold text-[#000000e6]">
                          {proj.title}
                        </span>
                        {isActive && (
                          <span className="shrink-0 rounded bg-[#257de0]/15 px-1 py-0.5 text-[9.5px] font-semibold text-[#1757ac]">
                            Open
                          </span>
                        )}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[#00000077] font-mono-num">
                        <span>{proj.folder}</span>
                        <span>· v{proj.activeVersion} ({proj.versionCount})</span>
                        <span>· {proj.partCount}p</span>
                        <span>· {proj.massGrams.toFixed(0)}g</span>
                        <span>· {formatRelative(proj.updatedAt)}</span>
                      </div>
                    </button>
                    <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition group-hover:opacity-100">
                      <button
                        type="button"
                        title="Rename or move folder"
                        onClick={() => {
                          setEditingId(proj.id);
                          setEditTitle(proj.title);
                          setEditFolder(proj.folder);
                        }}
                        className="flex h-6 w-6 items-center justify-center rounded-md text-[#00000080] hover:bg-black/8"
                      >
                        <Pencil className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        title="Delete project"
                        onClick={() => void deleteSavedProjectById(proj.id)}
                        className="flex h-6 w-6 items-center justify-center rounded-md text-[#00000080] hover:bg-red-50 hover:text-red-600"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      <div className="border-t border-black/8 bg-[#faf9f5] px-3 py-2 text-[11px] text-[#00000077]">
        Stored locally in IndexedDB · Zero cloud upload · Undo with ⌘Z / ⇧⌘Z
      </div>
    </div>
  );
}
