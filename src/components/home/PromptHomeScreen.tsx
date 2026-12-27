"use client";

// Prompt-First Home Screen: the default landing state of open3dbuilds.
//
// Nothing heavy is loaded here — no CAD kernel, no showcase geometry, no WebGL context, no
// refinement loop. The cards come from the metadata-only `showcase-cards.ts`, and the 3D
// workbench mounts only once the user submits a prompt or opens a curated example.
//
// Everything below the fold is plain server-rendered markup: it is the page Googlebot and
// the AI answer engines read, so it spells out every capability in words while the
// above-the-fold viewport stays uncluttered and prompt-first.

import React, { useRef, useState } from "react";
import Image from "next/image";
import {
  ArrowRight,
  Boxes,
  FileUp,
  Github,
  ImagePlus,
  KeyRound,
  Layers,
  Settings,
  Sparkles,
  X,
} from "lucide-react";
import { useWorkbenchStore } from "@/stores/useWorkbenchStore";
import { GALLERY_CARDS } from "@/lib/kernel/gallery-cards";
import { isByokVerified, byokShortLabel } from "@/lib/ai/byok";
import { GITHUB_ISSUES_URL, GITHUB_REPO_URL, LICENSE_URL } from "@/lib/links";
import { IsoLogoMark } from "@/components/studio/IsoLogoMark";
import {
  inferReferenceViewTag,
  nextReferenceViewTag,
  referenceViewShortLabel,
  type ReferenceImageAttachment,
} from "@/lib/vision/view-constraints";

/** Extensions the importer can read; anything else dropped on the composer is ignored. */
const CAD_FILE_RE = /\.(stl|obj|3mf|step|stp|svg|dxf)$/i;

const STARTER_PROMPTS = [
  "A wall-mounted 3-slot controller dock with cable pass-throughs",
  "A tapered desk pen cup with a hidden weighted base",
  "A snap-fit Raspberry Pi 5 case with 40 mm fan vents",
  "A parametric camera tripod quick-release plate",
];

/** The four workbench modes, written out for crawlers as well as for people. */
const WORKFLOW_MODES = [
  {
    title: "Parametric Editor + 3D Pin-to-Edit",
    body: "Drag real dimension sliders and watch the Manifold-3D WASM boolean kernel rebuild watertight solids in milliseconds, with OpenCASCADE (Replicad) handling STEP import and analytic B-Rep STEP export for custom builds. Click any face to drop a numbered 3D pin with exact millimetre coordinates and surface normal.",
  },
  {
    title: "Try it — MuJoCo 6-DOF Physics Sandbox",
    body: "Drop the finished assembly onto a sunlit oak desk and grab, throw and bounce it under a real MuJoCo WASM rigid-body solver (`mj_step`), with automatic deterministic fallback if WebAssembly is unavailable.",
  },
  {
    title: "Build it — 28 FDM Printers & Keep-Out Zones",
    body: "Pick from 28 real printer profiles, see your parts packed across plates inside the true bed volume, and watch the CoreXY toolhead lay the model down layer by layer — with the slicer keep-out zones of machines like the Bambu Lab P1S drawn on the plate.",
  },
  {
    title: "Stress Test — Nominal FDM Stress Estimate",
    body: "Load built-in assemblies under declared load cases and read a closed-form nominal cantilever stress heatmap, peak deflection and safety factor computed against FDM's anisotropic Z-interlayer yield (an engineering estimate, not a solved FEA).",
  },
];

export function PromptHomeScreen() {
  const openExample = useWorkbenchStore((s) => s.openExample);
  const openSpecExample = useWorkbenchStore((s) => s.openSpecExample);
  const openApiKeyModal = useWorkbenchStore((s) => s.openApiKeyModal);
  const openSettingsModal = useWorkbenchStore((s) => s.openSettingsModal);
  const setImportModalOpen = useWorkbenchStore((s) => s.setImportModalOpen);
  const setDroppedImportFile = useWorkbenchStore((s) => s.setDroppedImportFile);
  const [composerDragging, setComposerDragging] = React.useState(false);
  const byok = useWorkbenchStore((s) => s.byok);

  const [prompt, setPrompt] = useState("");
  const [attachments, setAttachments] = useState<ReferenceImageAttachment[]>([]);
  const [dimLockX, setDimLockX] = useState("");
  const [dimLockY, setDimLockY] = useState("");
  const [dimLockZ, setDimLockZ] = useState("");
  const [attaching, setAttaching] = useState(false);
  // A ref, not state: submitting swaps this whole screen for the workbench in the same
  // commit, so re-rendering the button first would mutate a subtree React is unmounting.
  const submittedRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const verified = isByokVerified(byok);

  const handleImageFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setAttaching(true);
    try {
      // Reference photos are re-encoded to <= 1024 px in a canvas before they ever reach
      // the network: a raw phone photo would blow past the 4.5 MB request body limit.
      const { conditionReferenceImages } = await import("@/lib/vision/downscale-reference");
      const next = await conditionReferenceImages(files, 4);
      const tagged: ReferenceImageAttachment[] = next.map((item) => ({
        ...item,
        view: inferReferenceViewTag(item.name),
      }));
      setAttachments((prev) => [...prev, ...tagged].slice(0, 4));
    } finally {
      setAttaching(false);
    }
  };

  const parseDim = (raw: string): number | undefined => {
    const n = Number(raw);
    return Number.isFinite(n) && n >= 2 && n <= 2000 ? n : undefined;
  };

  const submit = async (override?: string) => {
    const text = (override ?? prompt).trim();
    if (!text && attachments.length === 0) return;
    if (submittedRef.current) return;

    const xMm = parseDim(dimLockX);
    const yMm = parseDim(dimLockY);
    const zMm = parseDim(dimLockZ);
    const dimensionLock =
      xMm !== undefined || yMm !== undefined || zMm !== undefined ? { xMm, yMm, zMm } : undefined;

    // Every AI action goes through the verified-key gate. Without a verified key the
    // request is held and the API Key modal opens; the held prompt runs the moment a live
    // Test & Save passes — nothing is faked and nothing is lost.
    const { submitAiAction } = await import("@/lib/ai/pending-action");
    const ran = await submitAiAction({ kind: "home_prompt", text, attachments, dimensionLock });
    if (ran) submittedRef.current = true;
  };

  return (
    <main
      data-testid="prompt-home"
      className="relative min-h-screen w-full bg-[#faf9f5] text-[#16191d]"
    >
      {/* Architectural paper canvas: a subtle 24 px engineering grid with a soft vignette */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0"
        style={{
          backgroundImage:
            "linear-gradient(to right, rgba(22,25,29,0.055) 1px, transparent 1px)," +
            "linear-gradient(to bottom, rgba(22,25,29,0.055) 1px, transparent 1px)",
          backgroundSize: "24px 24px",
          maskImage: "radial-gradient(ellipse 95% 75% at 50% 32%, #000 42%, transparent 100%)",
          WebkitMaskImage: "radial-gradient(ellipse 95% 75% at 50% 32%, #000 42%, transparent 100%)",
        }}
      />

      {/* Minimal top header: API Key pill · GitHub CTA · Settings */}
      <header className="relative z-10 flex h-[58px] items-center justify-between px-5 sm:px-8">
        <div className="flex items-center gap-2">
          <IsoLogoMark className="h-[22px] w-[22px]" />
          <span className="text-[15px] font-semibold tracking-[-0.01em]">open3dbuilds</span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            data-testid="home-api-key-btn"
            onClick={() => openApiKeyModal(null)}
            title={verified ? "AI provider connected" : "Add your AI API key"}
            className={`flex h-8 min-w-0 items-center gap-1.5 rounded-lg px-2.5 text-[12.5px] font-medium transition ${
              verified
                ? "bg-[#e6f6ee] text-[#0f7a52] hover:bg-[#d8f1e4]"
                : "text-[#16191dcc] hover:bg-black/[0.055]"
            }`}
          >
            {verified ? (
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#10a122]" />
            ) : (
              <KeyRound className="h-3.5 w-3.5 shrink-0" />
            )}
            <span className="max-w-[170px] truncate">{verified ? byokShortLabel(byok) : "API Key"}</span>
          </button>

          <a
            data-testid="home-github-cta"
            href={GITHUB_REPO_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="flex h-8 items-center gap-1.5 rounded-lg bg-[#16191d] px-2.5 text-[12.5px] font-semibold text-white transition hover:bg-[#2b3038]"
          >
            <Github className="h-4 w-4" />
            <span className="hidden sm:inline">Star on GitHub</span>
            <span className="sm:hidden">GitHub</span>
          </a>

          <button
            type="button"
            data-testid="home-settings-btn"
            onClick={() => openSettingsModal("general")}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[#16191d99] transition hover:bg-black/[0.055] hover:text-[#16191d]"
            title="Settings"
            aria-label="Settings"
          >
            <Settings className="h-4 w-4" />
          </button>
        </div>
      </header>

      <div className="relative z-10 mx-auto w-full max-w-[1080px] px-5 pb-16 pt-[5vh] sm:px-8">
        {/* Centered hero prompt composer */}
        <section className="mx-auto max-w-[740px] text-center">
          <h1 className="text-balance text-[34px] font-semibold leading-[1.1] tracking-[-0.022em] sm:text-[44px]">
            Design 3D-Printable CAD from a Prompt
          </h1>
          <p className="mx-auto mt-3.5 max-w-[560px] text-pretty text-[15px] leading-[1.55] text-[#16191d99]">
            Open-source AI parametric 3D CAD in your browser. Describe a part, attach a reference photo, or
            open a curated multi-part example — then test real physics, check 28 FDM printers, and export
            3MF, STL, STEP or an offline kit.
          </p>

          <div
            data-testid="home-prompt-box"
            onDragOver={(e) => {
              // A CAD file dropped on the composer is an import, not an attachment.
              if (e.dataTransfer.types.includes("Files")) {
                e.preventDefault();
                setComposerDragging(true);
              }
            }}
            onDragLeave={() => setComposerDragging(false)}
            onDrop={(e) => {
              const file = e.dataTransfer.files?.[0];
              if (!file) return;
              e.preventDefault();
              setComposerDragging(false);
              if (CAD_FILE_RE.test(file.name)) {
                setDroppedImportFile(file);
                setImportModalOpen(true);
              } else if (file.type.startsWith("image/")) {
                void handleImageFiles(e.dataTransfer.files);
              }
            }}
            className={`mt-7 rounded-[18px] border bg-white p-2 text-left shadow-[0_1px_2px_rgba(22,25,29,0.04),0_12px_32px_-12px_rgba(22,25,29,0.14)] focus-within:border-[#2563eb]/35 focus-within:shadow-[0_1px_2px_rgba(22,25,29,0.04),0_12px_32px_-10px_rgba(37,99,235,0.22)] ${
              composerDragging ? "border-[#2563eb] bg-[#e7f2fc]" : "border-black/[0.085]"
            }`}
          >
            <label htmlFor="home-prompt" className="sr-only">
              Describe the part you want to build
            </label>
            <textarea
              id="home-prompt"
              data-testid="home-prompt-input"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void submit();
                }
              }}
              rows={3}
              placeholder="e.g. A minimalist under-desk headphone hook with M14 clamp screw and 3-slot USB-C cable comb…"
              className="block w-full resize-none bg-transparent px-3 pb-2 pt-2.5 text-left text-[14.5px] leading-[1.5] text-[#16191d] outline-none placeholder:text-[#16191d66]"
            />

            {attachments.length > 0 && (
              <div className="space-y-1.5 px-3 pb-2">
                <div className="flex flex-wrap gap-1.5">
                  {attachments.map((att, idx) => (
                    <span
                      key={`${att.name}-${idx}`}
                      className="flex items-center gap-1.5 rounded-lg border border-black/10 bg-[#faf9f5] py-1 pl-1 pr-1.5 text-[11.5px]"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={att.dataUrl} alt="" className="h-5 w-5 rounded object-cover" />
                      <span className="max-w-[110px] truncate text-[#16191daa]">{att.name}</span>
                      <button
                        type="button"
                        data-testid={`home-ref-view-${idx}`}
                        onClick={() =>
                          setAttachments((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, view: nextReferenceViewTag(item.view) } : item,
                            ),
                          )
                        }
                        title="Click to cycle orthographic view angle (Front / Right / Top / 3-View)"
                        className="rounded bg-[#e7f2fc] px-1.5 py-0.5 text-[10px] font-semibold text-[#1d5fbf] hover:bg-[#d5e8fa]"
                      >
                        {referenceViewShortLabel(att.view)}
                      </button>
                      <button
                        type="button"
                        onClick={() => setAttachments((prev) => prev.filter((_, i) => i !== idx))}
                        className="text-[#16191d66] hover:text-[#16191d]"
                        aria-label={`Remove ${att.name}`}
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#16191d88]">
                  <span className="font-medium text-[#16191daa]">Target size (mm, optional):</span>
                  <input
                    type="number"
                    min={2}
                    max={2000}
                    step={1}
                    placeholder="W (X)"
                    aria-label="Target width X in mm"
                    data-testid="home-dim-x"
                    value={dimLockX}
                    onChange={(e) => setDimLockX(e.target.value)}
                    className="h-6 w-[62px] rounded border border-black/12 bg-[#faf9f5] px-1.5 font-mono-num text-[11px] text-[#16191d] outline-none focus:border-[#2563eb]"
                  />
                  <span>×</span>
                  <input
                    type="number"
                    min={2}
                    max={2000}
                    step={1}
                    placeholder="D (Y)"
                    aria-label="Target depth Y in mm"
                    data-testid="home-dim-y"
                    value={dimLockY}
                    onChange={(e) => setDimLockY(e.target.value)}
                    className="h-6 w-[62px] rounded border border-black/12 bg-[#faf9f5] px-1.5 font-mono-num text-[11px] text-[#16191d] outline-none focus:border-[#2563eb]"
                  />
                  <span>×</span>
                  <input
                    type="number"
                    min={2}
                    max={2000}
                    step={1}
                    placeholder="H (Z)"
                    aria-label="Target height Z in mm"
                    data-testid="home-dim-z"
                    value={dimLockZ}
                    onChange={(e) => setDimLockZ(e.target.value)}
                    className="h-6 w-[62px] rounded border border-black/12 bg-[#faf9f5] px-1.5 font-mono-num text-[11px] text-[#16191d] outline-none focus:border-[#2563eb]"
                  />
                  <span className="text-[10.5px] text-[#16191d66]">up to 4 views</span>
                </div>
              </div>
            )}

            <div className="flex items-center justify-between gap-2 px-1.5 pb-0.5">
              <div className="flex min-w-0 items-center gap-1">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  className="hidden"
                  onChange={(e) => void handleImageFiles(e.target.files)}
                />
                <button
                  type="button"
                  data-testid="home-attach-btn"
                  onClick={() => fileInputRef.current?.click()}
                  title="Attach a reference image"
                  className="flex h-8 items-center gap-1.5 rounded-lg px-2 text-[12.5px] font-medium text-[#16191daa] transition hover:bg-black/[0.055] hover:text-[#16191d]"
                >
                  <ImagePlus className="h-4 w-4" />
                  <span className="hidden sm:inline">{attaching ? "Preparing…" : "Reference image"}</span>
                </button>

                <button
                  type="button"
                  data-testid="home-import-btn"
                  onClick={() => setImportModalOpen(true)}
                  title="Import an existing STL, OBJ, 3MF, STEP, SVG or DXF file"
                  className="flex h-8 items-center gap-1.5 rounded-lg px-2 text-[12.5px] font-medium text-[#16191daa] transition hover:bg-black/[0.055] hover:text-[#16191d]"
                >
                  <FileUp className="h-4 w-4" />
                  <span className="hidden sm:inline">Import CAD/SVG</span>
                </button>
              </div>

              <button
                type="button"
                data-testid="home-submit-btn"
                disabled={!prompt.trim() && attachments.length === 0}
                onClick={() => void submit()}
                className="flex h-9 shrink-0 items-center gap-1.5 rounded-xl bg-[#2563eb] px-3.5 text-[13px] font-semibold text-white shadow-[0_1px_2px_rgba(22,25,29,0.12)] transition hover:bg-[#1d4fd7] disabled:cursor-not-allowed disabled:bg-black/[0.09] disabled:text-[#16191d55] disabled:shadow-none"
              >
                <Sparkles className="h-4 w-4" />
                <span>Build 3D</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Quick prompt starters */}
          <div className="mt-3.5 flex flex-wrap justify-center gap-1.5">
            {STARTER_PROMPTS.map((sp) => (
              <button
                key={sp}
                type="button"
                data-testid="home-starter-chip"
                onClick={() => setPrompt(sp)}
                className="rounded-full border border-black/[0.085] bg-white/70 px-2.5 py-1 text-[12px] text-[#16191daa] transition hover:border-[#2563eb]/35 hover:bg-white hover:text-[#16191d]"
              >
                {sp}
              </button>
            ))}
          </div>
        </section>

        {/* Curated interactive example cards — no API key, no sign-up */}
        <section className="mt-14" aria-labelledby="examples-heading">
          <div className="mb-3.5 flex items-baseline gap-2">
            <h2
              id="examples-heading"
              className="text-[13px] font-semibold uppercase tracking-[0.07em] text-[#16191d88]"
            >
              Or explore {GALLERY_CARDS.length} engineered examples
            </h2>
            <span className="text-[12px] text-[#16191d66]">
              Every one opens instantly — no API key, no sign-up
            </span>
          </div>

          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
            {GALLERY_CARDS.map((card, idx) => (
              <button
                key={card.id}
                type="button"
                data-testid={`example-card-${card.id}`}
                onClick={() => (card.kind === "spec" ? openSpecExample(card.id) : openExample(card.id))}
                className="group flex flex-col overflow-hidden rounded-[14px] border border-black/[0.085] bg-white text-left shadow-[0_1px_2px_rgba(22,25,29,0.04)] transition hover:-translate-y-0.5 hover:border-[#2563eb]/35 hover:shadow-[0_8px_26px_-10px_rgba(22,25,29,0.26)]"
              >
                <div className="relative aspect-[4/3] w-full overflow-hidden bg-[#f2f0ea]">
                  <Image
                    src={card.previewImage}
                    alt={`${card.title} rendered preview`}
                    fill
                    priority={idx < 4}
                    sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 25vw"
                    className="object-cover transition-transform duration-300 group-hover:scale-[1.035]"
                  />
                  <span
                    className="absolute left-2 top-2 flex items-center gap-1 rounded-md bg-white/88 px-1.5 py-0.5 text-[10.5px] font-semibold backdrop-blur-sm"
                    style={{ color: card.accentHex }}
                  >
                    <Layers className="h-3 w-3" />
                    {card.partCount} parts
                  </span>
                  <span className="absolute right-2 top-2 rounded-md bg-[#16191d]/72 px-1.5 py-0.5 font-mono-num text-[10.5px] font-semibold text-white backdrop-blur-sm">
                    ~{card.massGrams} g
                  </span>
                </div>

                <div className="flex flex-1 flex-col gap-1.5 p-3">
                  <h3 className="text-[13.5px] font-semibold leading-snug tracking-[-0.008em]">
                    {card.title}
                  </h3>
                  <p className="text-pretty text-[11.5px] leading-[1.45] text-[#16191d8c]">
                    {card.description}
                  </p>
                  <div className="mt-auto flex flex-wrap gap-1 pt-1.5">
                    {card.tags.map((tag) => (
                      <span
                        key={tag}
                        className="rounded border border-black/[0.075] bg-[#faf9f5] px-1.5 py-[1px] text-[10px] font-medium text-[#16191d99]"
                      >
                        {tag}
                      </span>
                    ))}
                  </div>
                </div>
              </button>
            ))}
          </div>
        </section>

        {/* ---------- Below-the-fold product showcase ---------- */}

        <section className="mt-20" aria-labelledby="workflow-heading">
          <h2
            id="workflow-heading"
            className="text-balance text-[24px] font-semibold leading-tight tracking-[-0.018em] sm:text-[28px]"
          >
            One model, four working modes
          </h2>
          <p className="mt-2.5 max-w-[680px] text-pretty text-[14px] leading-[1.6] text-[#16191d99]">
            open3dbuilds is a parametric CAD workbench, not a mesh toy. Every example and every generated
            part carries real dimensions, real materials and a real feature history, so the same model can
            be edited, simulated, printed and load-checked without ever leaving the browser.
          </p>

          <div className="mt-6 grid grid-cols-1 gap-3.5 md:grid-cols-2">
            {WORKFLOW_MODES.map((mode, i) => (
              <article
                key={mode.title}
                className="rounded-[14px] border border-black/[0.085] bg-white p-4 shadow-[0_1px_2px_rgba(22,25,29,0.04)]"
              >
                <div className="flex items-center gap-2">
                  <span className="flex h-6 w-6 items-center justify-center rounded-md bg-[#16191d] font-mono-num text-[11px] font-bold text-white">
                    {i + 1}
                  </span>
                  <h3 className="text-[14px] font-semibold tracking-[-0.008em]">{mode.title}</h3>
                </div>
                <p className="mt-2 text-pretty text-[12.5px] leading-[1.6] text-[#16191d99]">{mode.body}</p>
              </article>
            ))}
          </div>
        </section>

        <section className="mt-16 grid grid-cols-1 gap-3.5 md:grid-cols-3" aria-labelledby="pipeline-heading">
          <h2 id="pipeline-heading" className="sr-only">
            Import, template and offline kit pipeline
          </h2>

          <article className="rounded-[14px] border border-black/[0.085] bg-white p-4">
            <div className="flex items-center gap-2 text-[#2563eb]">
              <FileUp className="h-4 w-4" />
              <h3 className="text-[14px] font-semibold tracking-[-0.008em] text-[#16191d]">
                Direct CAD &amp; vector import
              </h3>
            </div>
            <p className="mt-2 text-pretty text-[12.5px] leading-[1.6] text-[#16191d99]">
              Drop in an existing <strong>STL</strong>, <strong>OBJ</strong>, <strong>3MF</strong>,{" "}
              <strong>STEP</strong>, <strong>SVG</strong> or <strong>DXF</strong> file. It is parsed in your
              browser, normalised to millimetres and measured: bounding box, volume, triangle count,
              watertight status, dominant planar faces and detected cylindrical bore diameters. That
              geometry feature digest goes straight into the chat, so you can ask for a modification to a
              part you did not design.
            </p>
          </article>

          <article className="rounded-[14px] border border-black/[0.085] bg-white p-4">
            <div className="flex items-center gap-2 text-[#d97757]">
              <Boxes className="h-4 w-4" />
              <h3 className="text-[14px] font-semibold tracking-[-0.008em] text-[#16191d]">
                1:1 templates &amp; offline kit.zip
              </h3>
            </div>
            <p className="mt-2 text-pretty text-[12.5px] leading-[1.6] text-[#16191d99]">
              Export a true-scale 1:1 mm SVG template — orthographic outlines, hole crosshairs, dimension
              callouts and a 50 mm calibration square — to print and mark out by hand. Or take the whole
              project as a self-contained <code className="font-mono-num">kit.zip</code>: STEP, a packed
              3MF plate, per-part STLs, the template, a <code className="font-mono-num">make.md</code> with
              the printer profile and bill of materials, and a zero-dependency 3D viewer that opens from{" "}
              <code className="font-mono-num">file://</code> with no network at all.
            </p>
          </article>

          <article className="rounded-[14px] border border-black/[0.085] bg-white p-4">
            <div className="flex items-center gap-2 text-[#0f7a52]">
              <KeyRound className="h-4 w-4" />
              <h3 className="text-[14px] font-semibold tracking-[-0.008em] text-[#16191d]">
                100% private BYOK
              </h3>
            </div>
            <p className="mt-2 text-pretty text-[12.5px] leading-[1.6] text-[#16191d99]">
              There is no account to create and no database to leak. Bring a key from any of 18 providers —
              OpenAI, Anthropic, Google Gemini, DeepSeek, OpenRouter, xAI, Qwen, Groq, Together, Ollama or
              any OpenAI/Anthropic-compatible endpoint — and it is stored only in this browser, verified by
              one live test, and forwarded on a single ephemeral header per request. An optional Claude Code
              or Codex agent skill drives the same workbench over a localhost-only bridge.
            </p>
          </article>
        </section>

        <footer className="mt-16 border-t border-black/[0.08] pt-6">
          <div className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-center">
            <div className="flex items-center gap-2">
              <IsoLogoMark className="h-[18px] w-[18px]" />
              <span className="text-[12.5px] font-medium text-[#16191daa]">
                open3dbuilds — open-source parametric CAD in the browser
              </span>
            </div>
            <nav className="flex items-center gap-4 text-[12.5px] font-medium text-[#16191d99]">
              <a
                href="/claude-3d-builds-alternative"
                className="transition hover:text-[#16191d]"
              >
                vs Claude 3D Builds
              </a>
              <a
                href={GITHUB_REPO_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 transition hover:text-[#16191d]"
              >
                <Github className="h-3.5 w-3.5" />
                GitHub
              </a>
              <a
                href={GITHUB_ISSUES_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="transition hover:text-[#16191d]"
              >
                Issues
              </a>
              <a
                href={LICENSE_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="transition hover:text-[#16191d]"
              >
                MIT License
              </a>
            </nav>
          </div>
          <p className="mt-4 text-[11.5px] leading-[1.6] text-[#16191d77]">
            open3dbuilds generates engineering geometry, and the simulations are models, not certificates.
            Have someone qualified check any design before it&apos;s used.
          </p>
        </footer>
      </div>
    </main>
  );
}
