"use client";

// Spec 05 §3G: Left Split-Pane Chat Sidebar
// Includes warm-clay Artifact cards, Non-Blocking Engineering Questionnaire Card,
// Multimodal Reference Image Upload, 2×SSAA Vision Critique Previews, and Mode-Adaptive Suggestions.

import React, { useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  Box,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ImagePlus,
  KeyRound,
  Loader2,
  MapPin,
  MessageSquare,
  RotateCcw,
  Sparkles,
  Square,
  X,
} from "lucide-react";
import { useWorkbenchStore, type ChatMessage } from "@/stores/useWorkbenchStore";
import { pinPillLabel } from "@/lib/ai/pin-context";
import { submitAiAction } from "@/lib/ai/pending-action";
import { abortActiveRefinementLoop } from "@/lib/vision/refinement-loop";
import {
  inferReferenceViewTag,
  nextReferenceViewTag,
  referenceViewShortLabel,
  type ReferenceImageAttachment,
} from "@/lib/vision/view-constraints";
import { IsoLogoMark } from "./IsoLogoMark";

function renderFormattedText(text: string): React.ReactNode {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((segment, idx) => {
    if (segment.startsWith("**") && segment.endsWith("**")) {
      return (
        <strong key={idx} className="font-semibold text-[#000000e6]">
          {segment.slice(2, -2)}
        </strong>
      );
    }
    return <React.Fragment key={idx}>{segment}</React.Fragment>;
  });
}

function NonBlockingQuestionCard({ msg }: { msg: ChatMessage }) {
  const answerQuestionCard = useWorkbenchStore((s) => s.answerQuestionCard);
  const submitQuestionCard = useWorkbenchStore((s) => s.submitQuestionCard);
  const [pageIdx, setPageIdx] = useState(0);

  const questions = msg.questions ?? [];
  if (questions.length === 0) return null;

  if (msg.questionsSubmitted) {
    return (
      <div className="mt-2 rounded-xl border border-black/10 bg-[#faf9f5] px-3 py-2 text-[12px]">
        <div className="flex items-center gap-1.5 font-medium text-[#006c10]">
          <Check className="h-3.5 w-3.5" />
          <span>Preferences applied to live CAD parameters</span>
        </div>
        <div className="mt-1 space-y-0.5 text-[11.5px] text-[#00000099]">
          {questions.map((q) => {
            const picked = q.options.find((o) => o.id === q.selectedOptionId);
            return (
              <div key={q.id}>
                • {q.question} <strong className="text-[#000000dd]">{picked?.label ?? "Default"}</strong>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  const q = questions[pageIdx] ?? questions[0];

  return (
    <div
      data-testid="question-card"
      className="mt-2 rounded-[14px] border border-black/12 bg-white p-3 shadow-xs"
    >
      <div className="flex items-center justify-between text-[11px] text-[#00000077]">
        <span className="font-medium text-[#257de0]">Non-blocking engineering check</span>
        <div className="flex items-center gap-1 font-mono-num">
          <button
            type="button"
            disabled={pageIdx === 0}
            onClick={() => setPageIdx((i) => Math.max(0, i - 1))}
            className="rounded p-0.5 hover:bg-black/5 disabled:opacity-30"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>
          <span>
            {pageIdx + 1} of {questions.length}
          </span>
          <button
            type="button"
            disabled={pageIdx >= questions.length - 1}
            onClick={() => setPageIdx((i) => Math.min(questions.length - 1, i + 1))}
            className="rounded p-0.5 hover:bg-black/5 disabled:opacity-30"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div className="mt-1.5 text-[13px] font-semibold text-[#000000e6]">{q.question}</div>

      <div className="mt-2 space-y-1.5">
        {q.options.map((opt, idx) => {
          const selected = q.selectedOptionId === opt.id;
          const letter = String.fromCharCode(65 + idx);
          return (
            <button
              key={opt.id}
              type="button"
              onClick={() => answerQuestionCard(msg.id, q.id, opt.id)}
              className={`flex w-full items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left text-[12.5px] transition ${
                selected
                  ? "border-[#257de0] bg-[#e7f2fc]/60 text-[#000000e6]"
                  : "border-black/10 hover:bg-black/[0.03]"
              }`}
            >
              <span
                className={`flex h-5 w-5 shrink-0 items-center justify-center rounded text-[11px] font-semibold font-mono-num ${
                  selected ? "bg-[#257de0] text-white" : "bg-black/6 text-[#00000088]"
                }`}
              >
                {letter}
              </span>
              <span className="flex-1">{opt.label}</span>
              {opt.isGuess && (
                <span className="rounded-full bg-black/[0.06] px-1.5 py-0.5 text-[10px] font-medium text-[#00000080]">
                  my guess
                </span>
              )}
            </button>
          );
        })}
      </div>

      <div className="mt-2.5 flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={() => submitQuestionCard(msg.id)}
          className="h-7 rounded-lg px-2.5 text-[12px] font-medium text-[#00000088] hover:bg-black/5"
        >
          Skip
        </button>
        <button
          type="button"
          onClick={() => submitQuestionCard(msg.id)}
          className="h-7 rounded-lg bg-[#0b0b0b] px-3 text-[12px] font-medium text-white hover:bg-[#2a2a2a]"
        >
          Send all
        </button>
      </div>
    </div>
  );
}

export function ChatSidebar() {
  const projectTitle = useWorkbenchStore((s) => s.projectTitle);
  const mode = useWorkbenchStore((s) => s.mode);
  const setMode = useWorkbenchStore((s) => s.setMode);
  const setExplodeAmount = useWorkbenchStore((s) => s.setExplodeAmount);
  const setSectionEnabled = useWorkbenchStore((s) => s.setSectionEnabled);
  const chatMessages = useWorkbenchStore((s) => s.chatMessages);
  const addChatMessage = useWorkbenchStore((s) => s.addChatMessage);
  const chatBusy = useWorkbenchStore((s) => s.chatBusy);
  const chatStatusText = useWorkbenchStore((s) => s.chatStatusText);
  const setChatBusy = useWorkbenchStore((s) => s.setChatBusy);
  const setHowToPrintModalOpen = useWorkbenchStore((s) => s.setHowToPrintModalOpen);
  const composerAnchorChips = useWorkbenchStore((s) => s.composerAnchorChips);
  const removeComposerAnchorChip = useWorkbenchStore((s) => s.removeComposerAnchorChip);
  const clearComposerAnchorChips = useWorkbenchStore((s) => s.clearComposerAnchorChips);
  const composerPrefill = useWorkbenchStore((s) => s.composerPrefill);
  const goHome = useWorkbenchStore((s) => s.goHome);
  const openApiKeyModal = useWorkbenchStore((s) => s.openApiKeyModal);
  const setComposerPrefill = useWorkbenchStore((s) => s.setComposerPrefill);
  const pinNotes = useWorkbenchStore((s) => s.pinNotes);
  const setActivePin = useWorkbenchStore((s) => s.setActivePin);
  const clearPinNotes = useWorkbenchStore((s) => s.clearPinNotes);
  const showToast = useWorkbenchStore((s) => s.showToast);

  const [input, setInput] = useState("");
  const [attachments, setAttachments] = useState<ReferenceImageAttachment[]>([]);
  const [dimLockX, setDimLockX] = useState("");
  const [dimLockY, setDimLockY] = useState("");
  const [dimLockZ, setDimLockZ] = useState("");
  const [mobileOpen, setMobileOpen] = useState(false);
  const [queuedMessages, setQueuedMessages] = useState<string[]>([]);
  const prevBusyRef = useRef(chatBusy);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const scrollEndRef = useRef<HTMLDivElement>(null);

  // Auto-dispatch queued type-ahead messages when the current AI turn finishes cleanly
  useEffect(() => {
    const wasBusy = prevBusyRef.current;
    prevBusyRef.current = chatBusy;
    if (wasBusy && !chatBusy && queuedMessages.length > 0) {
      const combined = queuedMessages.join("\n");
      setQueuedMessages([]);
      void handleSend(combined);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatBusy]);

  useEffect(() => {
    if (composerPrefill) {
      setInput(previous => previous.trim() ? previous + "\n\n" + composerPrefill : composerPrefill);
      setComposerPrefill(null);
      setMobileOpen(true);
    }
  }, [composerPrefill, setComposerPrefill]);

  // Auto-open mobile drawer when a brand-new AI request begins so the user sees progress.
  useEffect(() => {
    if (chatBusy) setMobileOpen(true);
  }, [chatBusy]);

  const handleImageFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    // Re-encoded to <= 1024 px in a canvas first: a raw phone photo would exceed the
    // 4.5 MB serverless request body limit before the model ever saw it.
    const { conditionReferenceImages } = await import("@/lib/vision/downscale-reference");
    const next = await conditionReferenceImages(files, 4);
    const tagged: ReferenceImageAttachment[] = next.map((item) => ({
      ...item,
      view: inferReferenceViewTag(item.name),
    }));
    setAttachments((prev) => [...prev, ...tagged].slice(0, 4));
  };

  const parseDim = (raw: string): number | undefined => {
    const n = Number(raw);
    return Number.isFinite(n) && n >= 2 && n <= 2000 ? n : undefined;
  };

  const handleSend = async (promptOverride?: string) => {
    const text = (promptOverride ?? input).trim();
    if (!text && attachments.length === 0) return;
    if (chatBusy) {
      // Type-ahead queue: let the user keep writing while the AI works
      if (text) {
        setQueuedMessages((prev) => [...prev, text]);
        if (!promptOverride) setInput("");
      }
      return;
    }

    const currentAttachments = [...attachments];
    const xMm = parseDim(dimLockX);
    const yMm = parseDim(dimLockY);
    const zMm = parseDim(dimLockZ);
    const dimensionLock =
      xMm !== undefined || yMm !== undefined || zMm !== undefined ? { xMm, yMm, zMm } : undefined;
    const openPinCount = useWorkbenchStore
      .getState()
      .pinNotes.filter((p) => p.status === "open" && p.text.trim()).length;
    const anchorPrefix =
      composerAnchorChips.length > 0
        ? composerAnchorChips.map((c) => `[${c.label}]`).join(" ") + " "
        : "";
    const dimSuffix = dimensionLock
      ? ` [Target: ${[xMm && `X=${xMm}`, yMm && `Y=${yMm}`, zMm && `Z=${zMm}`].filter(Boolean).join("×")} mm]`
      : "";
    const pinSuffix = openPinCount > 0 ? ` (with ${openPinCount} 3D pin note${openPinCount === 1 ? "" : "s"})` : "";
    if (!promptOverride) setInput("");
    setAttachments([]);
    setDimLockX("");
    setDimLockY("");
    setDimLockZ("");
    clearComposerAnchorChips();

    const composed = `${anchorPrefix}${text || "Analyze attached reference image"}${dimSuffix}${pinSuffix}`.trim();

    addChatMessage({
      role: "user",
      content: composed,
      attachments: currentAttachments.length > 0 ? currentAttachments : undefined,
    });

    setTimeout(() => scrollEndRef.current?.scrollIntoView({ behavior: "smooth" }), 50);

    // Goes through the verified-key gate: with no verified key this parks the message and
    // opens the API Key modal, and the held message is sent the moment Test & Save passes.
    await submitAiAction({
      kind: "chat_message",
      text: text || "Design a 3D printable part matching the reference image",
      attachments: currentAttachments,
      dimensionLock,
    });
    setTimeout(() => scrollEndRef.current?.scrollIntoView({ behavior: "smooth" }), 80);
  };

  const openPins = pinNotes.filter((p) => p.status === "open");

  const suggestions =
    mode === "build_it"
      ? [
          { label: "Try it in physics", action: () => setMode("try_it") },
          { label: "How to print", action: () => setHowToPrintModalOpen(true) },
          { label: "Run 4-view visual check", action: () => void handleSend("Run a 4-view visual inspection") },
        ]
      : [
          { label: "Try it", action: () => setMode("try_it") },
          { label: "Take it apart", action: () => setExplodeAmount(0.68) },
          { label: "Section cut", action: () => setSectionEnabled(true) },
          { label: "Make it wider", action: () => void handleSend("Make the base wider by 12 mm") },
        ];

  return (
    <>
      {/* Mobile (<768px) Collapsed Bottom Chat Bar — keeps 3D viewport 100% full-width */}
      {!mobileOpen && (
        <div
          data-testid="mobile-chat-bar"
          className="fixed inset-x-0 bottom-0 z-30 flex h-[56px] items-center gap-1.5 border-t border-black/10 bg-white/95 px-2.5 backdrop-blur-md shadow-[0_-4px_16px_rgba(0,0,0,0.08)] md:hidden"
        >
          <button
            type="button"
            data-testid="mobile-chat-expand-btn"
            onClick={() => setMobileOpen(true)}
            className="flex h-9 shrink-0 items-center gap-1.5 rounded-xl border border-black/10 bg-[#faf9f5] px-2.5 text-[12px] font-semibold text-[#000000dd] active:bg-black/5"
            title="Expand AI chat drawer"
          >
            {chatBusy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-[#d97757]" />
            ) : (
              <MessageSquare className="h-3.5 w-3.5 text-[#2563eb]" />
            )}
            <span>Chat</span>
            {chatMessages.length > 0 && (
              <span className="rounded-full bg-black/[0.08] px-1.5 py-0.5 font-mono-num text-[10px] text-[#000000aa]">
                {chatMessages.length}
              </span>
            )}
            <ChevronUp className="h-3.5 w-3.5 text-[#00000066]" />
          </button>

          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                setMobileOpen(true);
                void handleSend();
              }
            }}
            placeholder="Describe a change or new build…"
            className="h-9 min-w-0 flex-1 rounded-xl border border-black/12 bg-white px-3 text-[13px] text-[#000000e6] outline-none placeholder:text-[#00000055] focus:border-[#257de0]"
          />

          <button
            type="button"
            disabled={!input.trim() && attachments.length === 0}
            onClick={() => {
              setMobileOpen(true);
              void handleSend();
            }}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#0b0b0b] text-white transition hover:bg-[#2a2a2a] disabled:opacity-30"
            title="Send"
          >
            <ArrowUp className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Mobile Backdrop when Chat Drawer is expanded */}
      {mobileOpen && (
        <div
          data-testid="mobile-chat-backdrop"
          onClick={() => setMobileOpen(false)}
          className="fixed inset-0 z-30 bg-black/25 backdrop-blur-[1px] md:hidden"
        />
      )}

      {/* Desktop Left Split-Pane Sidebar / Mobile 68dvh Bottom Sheet Drawer */}
      <aside
        data-testid="chat-sidebar"
        className={`${
          mobileOpen
            ? "fixed inset-x-0 bottom-0 z-40 flex h-[68dvh] max-h-[640px] flex-col rounded-t-2xl border-t border-black/12 bg-white shadow-[0_-12px_36px_rgba(0,0,0,0.18)]"
            : "hidden"
        } md:static md:z-auto md:flex md:h-full md:max-h-none md:w-[38%] md:min-w-[330px] md:max-w-[460px] md:shrink-0 md:flex-col md:rounded-none md:border-r md:border-t-0 md:border-black/8 md:bg-white md:shadow-none`}
      >
        {/* Mobile Drag Handle */}
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          aria-label="Collapse chat drawer"
          className="flex w-full shrink-0 items-center justify-center pt-2 pb-1 md:hidden"
        >
          <span className="h-1 w-10 rounded-full bg-black/20" />
        </button>

        {/* Top 45px Session Bar */}
        <div className="flex h-[45px] shrink-0 items-center justify-between border-b border-black/8 px-3.5">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              data-testid="sidebar-home-btn"
              onClick={goHome}
              title="New build — back to the prompt home screen"
              className="flex min-w-0 items-center gap-2 rounded-lg px-1 py-0.5 transition hover:bg-black/[0.055]"
            >
              <IsoLogoMark className="h-[19px] w-[19px] shrink-0" />
              <span className="truncate text-[13.5px] font-semibold text-[#000000e6]">open3dbuilds</span>
            </button>
            <span className="truncate rounded-md bg-black/[0.05] px-1.5 py-0.5 text-[11px] font-medium text-[#00000099]">
              {projectTitle}
            </span>
          </div>
          <button
            type="button"
            data-testid="mobile-chat-collapse-btn"
            onClick={() => setMobileOpen(false)}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[#00000080] hover:bg-black/5 md:hidden"
            title="Minimize chat"
            aria-label="Minimize chat"
          >
            <ChevronDown className="h-4 w-4" />
          </button>
        </div>

      {/* Scrolling Message Stream */}
      <div className="flex-1 overflow-y-auto px-3.5 py-3 space-y-3.5">
        {chatMessages.map((msg) => (
          <div
            key={msg.id}
            className={`flex flex-col ${msg.role === "user" ? "items-end" : "items-start"}`}
          >
            <div
              className={`max-w-[94%] rounded-2xl px-3.5 py-2.5 text-[13.5px] leading-[1.45] ${
                msg.role === "user"
                  ? "bg-black/[0.055] text-[#000000e6]"
                  : "bg-transparent px-0.5 py-0.5 text-[#000000dd]"
              }`}
            >
              {msg.attachments && msg.attachments.length > 0 && (
                <div className="mb-2 flex flex-wrap gap-1.5">
                  {msg.attachments.map((att, idx) => (
                    <div key={idx} className="relative">
                      <img
                        src={att.dataUrl}
                        alt={att.name}
                        className="h-20 w-20 rounded-lg border border-black/10 object-cover"
                      />
                      {att.view && att.view !== "auto" && (
                        <span className="absolute bottom-1 left-1 rounded bg-[#0b0b0b]/80 px-1 py-px text-[9.5px] font-semibold text-white">
                          {referenceViewShortLabel(att.view)}
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              )}

              <div className="whitespace-pre-wrap">{renderFormattedText(msg.content)}</div>

              {/* One-click "Connect API Key" callout on auth/config failure */}
              {msg.connectKeyCta && (
                <button
                  type="button"
                  data-testid="connect-key-cta"
                  onClick={() => openApiKeyModal(null)}
                  className="mt-2.5 flex w-full items-center gap-2.5 rounded-xl border border-[#2563eb]/25 bg-[#e7f2fc] px-3 py-2 text-left transition hover:border-[#2563eb]/45 hover:bg-[#dcebfb]"
                >
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#2563eb]/15 text-[#2563eb]">
                    <KeyRound className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[13px] font-semibold text-[#000000e6]">
                      Re-test your AI API key
                    </div>
                    <div className="text-[11.5px] text-[#00000088]">
                      Anthropic, OpenAI, Gemini, DeepSeek, OpenRouter, Ollama or any compatible endpoint
                    </div>
                  </div>
                </button>
              )}

              {/* One-click Retry callout on timeout or transient model failure */}
              {msg.retryAction && !chatBusy && (
                <button
                  type="button"
                  data-testid="retry-ai-cta"
                  onClick={() => {
                    const retry = msg.retryAction!;
                    void submitAiAction({
                      kind: retry.freshBuild ? "home_prompt" : "chat_message",
                      text: retry.prompt,
                      attachments: retry.attachments.map((dataUrl, i) => ({
                        name: retry.referenceImageMeta?.[i]?.name || `reference-${i + 1}.png`,
                        dataUrl,
                        view: retry.referenceImageMeta?.[i]?.view,
                      })),
                      dimensionLock: retry.dimensionLock,
                    });
                  }}
                  className="mt-2.5 flex items-center gap-1.5 rounded-xl border border-black/15 bg-[#faf9f5] px-3 py-1.5 text-[12.5px] font-semibold text-[#000000e6] transition hover:border-[#2563eb]/40 hover:bg-[#e7f2fc]/60"
                >
                  <RotateCcw className="h-3.5 w-3.5 text-[#2563eb]" />
                  <span>Retry generation</span>
                </button>
              )}

              {/* Warm Clay Artifact Card (Spec 05 §3G) */}
              {msg.artifactCard && (
                <div className="mt-2.5 flex items-center justify-between rounded-xl border border-[#d97757]/25 bg-[#f9ece7] px-3 py-2">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#d97757]/15 text-[#ba5b3c]">
                      <Box className="h-4 w-4" />
                    </div>
                    <div>
                      <div className="text-[13px] font-semibold text-[#000000e6]">
                        {msg.artifactCard.title}
                      </div>
                      <div className="text-[11px] text-[#00000080] font-mono-num">
                        3D Builds · {msg.artifactCard.version} · {msg.artifactCard.partCount} parts ·{" "}
                        {msg.artifactCard.massGrams} g
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* 2×SSAA Vision Critique Contact Sheet Preview */}
              {msg.visionCritique && (
                <div className="mt-2.5 rounded-xl border border-black/10 bg-[#faf9f5] p-2.5">
                  <div className="mb-1.5 flex items-center justify-between text-[11.5px]">
                    <span className="flex items-center gap-1 font-semibold text-[#000000cc]">
                      <Sparkles className="h-3.5 w-3.5 text-[#d97757]" />
                      2×SSAA Vision Audit · Round {msg.visionCritique.iteration}
                    </span>
                    <span className="rounded-full bg-[#10a122]/15 px-2 py-0.5 text-[10.5px] font-semibold text-[#006c10]">
                      {msg.visionCritique.verdict}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {msg.visionCritique.contactSheetDataUrl && (
                      <img
                        src={msg.visionCritique.contactSheetDataUrl}
                        alt="4-view contact sheet"
                        className="w-full rounded-lg border border-black/10 bg-white"
                      />
                    )}
                    {msg.visionCritique.sectionCutDataUrl && (
                      <img
                        src={msg.visionCritique.sectionCutDataUrl}
                        alt="Hatched section cut"
                        className="w-full rounded-lg border border-black/10 bg-white"
                      />
                    )}
                  </div>
                </div>
              )}

              {/* Non-Blocking Questionnaire Card */}
              {msg.questions && <NonBlockingQuestionCard msg={msg} />}
            </div>
          </div>
        ))}

        {chatBusy && (
          <div className="flex items-center gap-2 rounded-xl bg-[#f9ece7] px-3 py-2 text-[12px] font-medium text-[#ba5b3c]">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            <span>{chatStatusText || "Updating 3D build..."}</span>
          </div>
        )}
        <div ref={scrollEndRef} />
      </div>

      {/* Mode-Adaptive Suggestion Pills + Composer */}
      <div className="shrink-0 border-t border-black/8 bg-white px-3 pb-3 pt-2">
        {!chatBusy && (
          <div className="mb-2 flex flex-wrap gap-1.5">
            {suggestions.map((s) => (
              <button
                key={s.label}
                type="button"
                onClick={s.action}
                className="rounded-full border border-black/10 bg-[#faf9f5] px-2.5 py-1 text-[11.5px] font-medium text-[#000000bb] transition hover:border-black/20 hover:bg-black/5"
              >
                {s.label}
              </button>
            ))}
          </div>
        )}

        {/* Open 3D Pin Notes travel with the next message automatically */}
        {openPins.length > 0 && (
          <div
            data-testid="pin-notes-pill"
            className="mb-2 flex items-center justify-between gap-2 rounded-xl border border-[#2563eb]/25 bg-[#e7f2fc] px-2.5 py-1.5"
          >
            <button
              type="button"
              onClick={() => setActivePin(openPins[0].id)}
              className="flex min-w-0 items-center gap-1.5 text-left text-[11.5px] font-medium text-[#1757ac]"
              title="Jump to the first pinned note in the 3D viewport"
            >
              <MapPin className="h-3.5 w-3.5 shrink-0 text-[#2563eb]" />
              <span className="truncate">{pinPillLabel(openPins.length, projectTitle)}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                clearPinNotes();
                showToast("Cleared all 3D pin notes");
              }}
              className="shrink-0 rounded-full p-0.5 text-[#1757ac]/70 hover:bg-[#2563eb]/15 hover:text-[#1757ac]"
              title="Clear all pinned notes"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        )}

        {/* Spatial 3D Pin Anchor Chips injected automatically from Change mode */}
        {composerAnchorChips.length > 0 && (
          <div data-testid="spatial-anchor-chips" className="mb-2 flex flex-wrap gap-1.5">
            {composerAnchorChips.map((chip) => (
              <span
                key={chip.id}
                className="inline-flex items-center gap-1 rounded-full border border-[#2563eb]/30 bg-[#e7f2fc] px-2.5 py-0.5 text-[11px] font-medium text-[#1757ac] font-mono-num"
              >
                <MapPin className="h-3 w-3 shrink-0 text-[#2563eb]" />
                <span>{chip.label}</span>
                <button
                  type="button"
                  onClick={() => removeComposerAnchorChip(chip.id)}
                  className="ml-0.5 rounded-full hover:bg-[#2563eb]/15"
                  title="Remove spatial anchor"
                >
                  <X className="h-2.5 w-2.5" />
                </button>
              </span>
            ))}
          </div>
        )}

        {/* Attached Multi-View Reference Image Previews + Optional 3-View Dimension Locks */}
        {attachments.length > 0 && (
          <div className="mb-2 space-y-1.5">
            <div className="flex flex-wrap gap-1.5">
              {attachments.map((att, idx) => (
                <div key={idx} className="relative">
                  <img
                    src={att.dataUrl}
                    alt={att.name}
                    className="h-14 w-14 rounded-lg border border-black/15 object-cover"
                  />
                  <button
                    type="button"
                    data-testid={`chat-ref-view-${idx}`}
                    onClick={() =>
                      setAttachments((prev) =>
                        prev.map((item, i) =>
                          i === idx ? { ...item, view: nextReferenceViewTag(item.view) } : item,
                        ),
                      )
                    }
                    title="Click to cycle orthographic view angle (Front / Right / Top / 3-View)"
                    className="absolute bottom-0.5 left-0.5 rounded bg-[#0b0b0b]/80 px-1 py-px text-[9px] font-semibold text-white hover:bg-[#2563eb]"
                  >
                    {referenceViewShortLabel(att.view)}
                  </button>
                  <button
                    type="button"
                    onClick={() => setAttachments((prev) => prev.filter((_, i) => i !== idx))}
                    className="absolute -right-1 -top-1 flex h-4 w-4 items-center justify-center rounded-full bg-[#0b0b0b] text-white"
                  >
                    <X className="h-2.5 w-2.5" />
                  </button>
                </div>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-1 text-[10.5px] text-[#00000080]">
              <span className="font-medium">Size (mm):</span>
              <input
                type="number"
                min={2}
                max={2000}
                step={1}
                placeholder="W"
                aria-label="Target width X in mm"
                data-testid="chat-dim-x"
                value={dimLockX}
                onChange={(e) => setDimLockX(e.target.value)}
                className="h-6 w-[52px] rounded border border-black/15 bg-white px-1 font-mono-num text-[11px] text-[#000000e6] outline-none focus:border-[#257de0]"
              />
              <span>×</span>
              <input
                type="number"
                min={2}
                max={2000}
                step={1}
                placeholder="D"
                aria-label="Target depth Y in mm"
                data-testid="chat-dim-y"
                value={dimLockY}
                onChange={(e) => setDimLockY(e.target.value)}
                className="h-6 w-[52px] rounded border border-black/15 bg-white px-1 font-mono-num text-[11px] text-[#000000e6] outline-none focus:border-[#257de0]"
              />
              <span>×</span>
              <input
                type="number"
                min={2}
                max={2000}
                step={1}
                placeholder="H"
                aria-label="Target height Z in mm"
                data-testid="chat-dim-z"
                value={dimLockZ}
                onChange={(e) => setDimLockZ(e.target.value)}
                className="h-6 w-[52px] rounded border border-black/15 bg-white px-1 font-mono-num text-[11px] text-[#000000e6] outline-none focus:border-[#257de0]"
              />
            </div>
          </div>
        )}

        <div className="flex items-end gap-1.5 rounded-[14px] border border-black/15 bg-white p-1.5 shadow-xs focus-within:border-[#257de0]">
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
            onClick={() => fileInputRef.current?.click()}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[#00000080] hover:bg-black/5 hover:text-[#000000e6]"
            title="Upload reference photo or orthographic sketch"
          >
            <ImagePlus className="h-4 w-4" />
          </button>

          {queuedMessages.length > 0 && (
            <div className="mb-1.5 flex items-center justify-between rounded-lg border border-[#257de0]/25 bg-[#e7f2fc]/60 px-2.5 py-1 text-[11.5px] text-[#1757ac]">
              <span className="truncate">
                Queued ({queuedMessages.length}): “{queuedMessages[queuedMessages.length - 1]}” — sends next
              </span>
              <button
                type="button"
                onClick={() => setQueuedMessages([])}
                className="ml-2 shrink-0 text-[11px] font-medium underline"
              >
                Clear
              </button>
            </div>
          )}

          <textarea
            rows={1}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void handleSend();
              }
            }}
            placeholder={
              chatBusy
                ? "Type next instruction (queues until current turn finishes)..."
                : "Describe a change, ask a question, or start a new build..."
            }
            className="max-h-28 min-h-[32px] flex-1 resize-none bg-transparent py-1.5 text-[13.5px] leading-snug text-[#000000e6] outline-none placeholder:text-[#00000055]"
          />

          {chatBusy ? (
            <div className="flex items-center gap-1">
              {input.trim() && (
                <button
                  type="button"
                  onClick={() => void handleSend()}
                  className="flex h-8 shrink-0 items-center justify-center rounded-full bg-[#257de0] px-2.5 text-[11px] font-semibold text-white hover:bg-[#1e6bc4]"
                  title="Queue message for after current turn"
                >
                  Queue
                </button>
              )}
              <button
                type="button"
                data-testid="chat-stop-btn"
                onClick={() => abortActiveRefinementLoop()}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#0b0b0b] text-white hover:bg-[#2a2a2a]"
                title="Stop generation"
              >
                <Square className="h-3 w-3 fill-current" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              data-testid="chat-send-btn"
              disabled={!input.trim() && attachments.length === 0}
              onClick={() => void handleSend()}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#0b0b0b] text-white transition hover:bg-[#2a2a2a] disabled:opacity-30"
              title="Send"
            >
              <ArrowUp className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>
    </aside>
    </>
  );
}
