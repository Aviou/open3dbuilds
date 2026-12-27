// Parametric CAD Author & Iterative Refinement Endpoint (Vercel AI SDK v5)

import { streamObject, streamText, zodSchema } from "ai";
import {
  briefThinkingHint,
  compactJsonSchema,
  generateStructuredObject,
  shouldPreferTextJson,
} from "@/lib/ai/structured-output";
import { extractByokFromRequest, resolveModelForRole } from "@/lib/ai/model-router";
import { supportsCustomTemperature } from "@/lib/ai/provider-probe";
import { extractCompletePrimitivesFromText, filterCompletePrimitives } from "@/lib/ai/stream-primitives";
import { toAiImagePart, type AiImagePart } from "@/lib/ai/image-part";
import { sanitizeAiError } from "@/lib/ai/error-sanitize";
import { authorDeadlineMs } from "@/lib/ai/author-deadline";
import { CAD_AUTHOR_PROMPT } from "@/lib/ai/prompts";
import { CadAuthorOutputSchema } from "@/lib/ai/schemas";
import {
  formatMultiViewPromptContext,
  referenceViewShortLabel,
  type DimensionConstraints,
  type ReferenceImageMeta,
} from "@/lib/vision/view-constraints";

export const maxDuration = 300;

/** Skip the automatic JSON-repair retry when there is not enough time left to finish it. */
const MIN_RETRY_BUDGET_MS = 90_000;

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      userPrompt: string;
      assemblyId: string;
      currentParams: Record<string, number>;
      paramDefs: unknown[];
      /** True on round 1 of a fresh object prompt so CAD Author never treats a fast sketch as an existing model. */
      isNewBuild?: boolean;
      /** Current custom assembly primitives so follow-up edits can modify existing geometry. */
      currentCustomAssembly?: unknown;
      /** Measured feature digests when an imported mesh is loaded. */
      importDigests?: unknown[];
      /** Open 3D Pin Notes with exact mm coordinates and surface normals. */
      pinNotes?: Array<{
        index: number;
        partId: string;
        partLabel: string;
        pointMm: [number, number, number];
        normal: [number, number, number];
        instruction: string;
      }>;
      blueprint?: unknown;
      referenceImages?: string[];
      referenceImageMeta?: ReferenceImageMeta[];
      dimensionConstraints?: DimensionConstraints | null;
      previousCritique?: unknown;
      /** Live kernel diagnostics & pairwise overlap hits fed back so AI fixes real geometry defects. */
      geometryFeedback?: {
        diagnostics?: string[];
        overlaps?: Array<{ bodyA: string; bodyB: string; depthMm: number; atMm: [number, number, number]; message: string }>;
      };
      /** Recent user/assistant conversation turns for multi-turn continuity. */
      conversationHistory?: Array<{ role: "user" | "assistant"; content: string }>;
      iteration?: number;
      customModelId?: string;
      customSupportsVision?: boolean;
    };

    const cfg = extractByokFromRequest(req, {
      customModelId: body.customModelId,
      customSupportsVision: body.customSupportsVision,
    });
    const resolved = resolveModelForRole("cad_author", cfg);

    const textPrompt = [
      `Iteration: ${body.iteration ?? 1}`,
      body.isNewBuild
        ? "Mode: BRAND-NEW BUILD FROM SCRATCH — generate a complete customAssembly. Do NOT refer to a prior model or claim geometry is unchanged."
        : "",
      // Later rounds edit the output of round 1, so "20 mm taller" must not be applied again.
      (body.iteration ?? 1) > 1
        ? `User Request (ALREADY APPLIED to the current model in an earlier round — do NOT apply relative changes such as "taller" or "add one more" a second time; fix only what the feedback below reports, and change a dimension only where that feedback requires it): ${body.userPrompt}`
        : `User Request: ${body.userPrompt}`,
      `Current Assembly ID: ${body.assemblyId}`,
      body.conversationHistory && body.conversationHistory.length > 0
        ? `Recent Conversation History:\n${body.conversationHistory.slice(-8).map((m) => `${m.role === "user" ? "User" : "Assistant"}: ${m.content.slice(0, 400)}`).join("\n")}`
        : "",
      body.currentCustomAssembly
        ? `Current Custom Assembly (for targeted/pin edits, prefer returning a surgical \`assemblyPatch\` with { add, update, remove } so untouched primitives stay exact; for major redesigns return the full \`customAssembly\`): ${JSON.stringify(body.currentCustomAssembly)}`
        : "",
      body.importDigests && body.importDigests.length > 0
        ? `Imported Mesh Feature Digest (use these measured dimensions as baseline): ${JSON.stringify(body.importDigests)}`
        : "",
      `Current Parameters: ${JSON.stringify(body.currentParams)}`,
      `Parameter Definitions: ${JSON.stringify(body.paramDefs)}`,
      body.pinNotes && body.pinNotes.length > 0
        ? `3D Pin Notes (assembly space, Z-up, millimetres — edit ONLY the features at these points, identified by partId, surface point and outward face normal): ${JSON.stringify(body.pinNotes)}`
        : "",
      body.blueprint ? `Reference DesignBlueprint: ${JSON.stringify(body.blueprint)}` : "",
      formatMultiViewPromptContext(body.referenceImageMeta, body.dimensionConstraints),
      body.previousCritique
        ? `Previous Vision Critic Feedback (FIX ALL CRITICAL/MAJOR DEFECTS): ${JSON.stringify(body.previousCritique)}`
        : "",
      body.geometryFeedback &&
      ((body.geometryFeedback.diagnostics?.length ?? 0) > 0 || (body.geometryFeedback.overlaps?.length ?? 0) > 0)
        ? `Deterministic Kernel Geometry Feedback (FIX THESE REAL GEOMETRY/INTERFERENCE ISSUES): ${JSON.stringify(body.geometryFeedback)}`
        : "",
    ]
      .filter(Boolean)
      .join("\n");

    const content: Array<{ type: "text"; text: string } | AiImagePart> = [
      { type: "text", text: textPrompt },
    ];

    if (resolved.supportsVision && body.referenceImages?.length) {
      const imgs = body.referenceImages.slice(0, 4);
      for (let i = 0; i < imgs.length; i++) {
        const meta = body.referenceImageMeta?.[i];
        if (meta?.view && meta.view !== "auto") {
          content.push({
            type: "text",
            text: `[Reference Image #${i + 1} — View: ${referenceViewShortLabel(meta.view)}]`,
          });
        }
        content.push(toAiImagePart(imgs[i]));
      }
    }

    const runAuthor = async () => {
      const { object } = await generateStructuredObject({
        model: resolved.model,
        schema: CadAuthorOutputSchema,
        system: CAD_AUTHOR_PROMPT,
        messages: [{ role: "user", content }],
        temperature: 0.15,
        abortSignal: req.signal,
        preferTextJson: shouldPreferTextJson(cfg.baseUrl, resolved.modelId),
      });
      return {
        ...object,
        modelUsed: `${resolved.provider}:${resolved.modelId}`,
      };
    };

    // Progressive NDJSON streaming: emits each complete primitive live as tokens arrive so the
    // 3D viewport grows piece-by-piece instead of waiting 40–180s for the full JSON response.
    if (req.headers.get("x-stream-ndjson") === "1") {
      const encoder = new TextEncoder();
      const preferText = shouldPreferTextJson(cfg.baseUrl, resolved.modelId);
      const safeTemp = supportsCustomTemperature(resolved.modelId) ? 0.15 : undefined;
      const upstreamAbort = new AbortController();
      // Stop before the host kills the function, otherwise the browser only sees a dropped
      // connection and cannot tell the user why.
      const deadlineMs = authorDeadlineMs();
      const startedAt = Date.now();
      let deadlineHit = false;
      const deadlineTimer =
        deadlineMs === null
          ? null
          : setTimeout(() => {
              deadlineHit = true;
              upstreamAbort.abort();
            }, deadlineMs);
      const canRetry = () => deadlineMs === null || deadlineMs - (Date.now() - startedAt) >= MIN_RETRY_BUDGET_MS;
      const onReqAbort = () => upstreamAbort.abort();
      req.signal.addEventListener("abort", onReqAbort, { once: true });

      const stream = new ReadableStream({
        async start(controller) {
          const sendLine = (obj: Record<string, unknown>) => {
            try {
              controller.enqueue(encoder.encode(`${JSON.stringify(obj)}\n`));
            } catch {
              // client disconnected
            }
          };

          sendLine({ type: "ping" });
          const heartbeat = setInterval(() => sendLine({ type: "ping" }), 5000);

          let lastSentCount = 0;

          const parseAndValidate = (raw: string) => {
            const trimmed = raw.trim();
            const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
            const cand = fenced ? fenced[1].trim() : trimmed;
            const startIdx = cand.indexOf("{");
            const endIdx = cand.lastIndexOf("}");
            const parsedJson = JSON.parse(
              startIdx >= 0 && endIdx > startIdx ? cand.slice(startIdx, endIdx + 1) : cand,
            );
            return CadAuthorOutputSchema.parse(parsedJson);
          };

          const runTextStream = async (retryFeedback?: string): Promise<Record<string, unknown>> => {
            let jsonSchemaText = "";
            try {
              jsonSchemaText = JSON.stringify(compactJsonSchema(zodSchema(CadAuthorOutputSchema).jsonSchema));
            } catch {
              jsonSchemaText = "";
            }
            const sys =
              `${CAD_AUTHOR_PROMPT}\n\nCRITICAL OUTPUT FORMAT: Respond with ONLY a single raw valid JSON object (no markdown fences, no prose before or after)` +
              (jsonSchemaText ? ` conforming to:\n${jsonSchemaText}` : ".") +
              briefThinkingHint(resolved.modelId);

            const msgs = retryFeedback
              ? [
                  { role: "user", content },
                  {
                    role: "user",
                    content: `Your previous JSON failed validation (${retryFeedback}). Fix ONLY those errors and output ONLY valid raw JSON.`,
                  },
                ]
              : [{ role: "user", content }];

            const res = streamText({
              model: resolved.model,
              system: sys,
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              messages: msgs as any,
              abortSignal: upstreamAbort.signal,
              ...(safeTemp !== undefined ? { temperature: safeTemp } : {}),
            });

            let rawBuf = "";
            for await (const delta of res.textStream) {
              if (upstreamAbort.signal.aborted) break;
              rawBuf += delta;
              const extracted = extractCompletePrimitivesFromText(rawBuf);
              if (extracted.primitives.length > lastSentCount) {
                const latest = extracted.primitives[extracted.primitives.length - 1];
                lastSentCount = extracted.primitives.length;
                sendLine({
                  type: "progress",
                  title: extracted.title,
                  primitives: extracted.primitives,
                  latestOp: latest.operation ?? "add",
                  latestName: latest.name,
                });
              }
            }

            if (upstreamAbort.signal.aborted) {
              throw new Error("Request aborted by client");
            }

            try {
              const validated = parseAndValidate(rawBuf);
              return {
                ...validated,
                modelUsed: `${resolved.provider}:${resolved.modelId}`,
              };
            } catch (parseErr) {
              if (!retryFeedback && !upstreamAbort.signal.aborted && canRetry()) {
                const maybeZod = parseErr as { issues?: Array<{ path?: (string | number)[]; message?: string }> };
                const reason = Array.isArray(maybeZod?.issues)
                  ? maybeZod.issues
                      .slice(0, 6)
                      .map((iss) => `${(iss.path ?? []).join(".") || "root"}: ${iss.message ?? "invalid"}`)
                      .join("; ")
                  : parseErr instanceof Error
                    ? parseErr.message
                    : String(parseErr);
                lastSentCount = 0;
                sendLine({ type: "ping" });
                return runTextStream(reason);
              }
              throw parseErr;
            }
          };

          try {
            let finalPayload: Record<string, unknown>;
            if (preferText) {
              finalPayload = await runTextStream();
            } else {
              try {
                const res = streamObject({
                  model: resolved.model,
                  schema: CadAuthorOutputSchema,
                  system: CAD_AUTHOR_PROMPT,
                  // eslint-disable-next-line @typescript-eslint/no-explicit-any
                  messages: [{ role: "user", content }] as any,
                  abortSignal: upstreamAbort.signal,
                  ...(safeTemp !== undefined ? { temperature: safeTemp } : {}),
                });

                for await (const partial of res.partialObjectStream) {
                  if (upstreamAbort.signal.aborted) break;
                  const ca = partial?.customAssembly;
                  if (ca?.primitives) {
                    const complete = filterCompletePrimitives(ca.primitives);
                    if (complete.length > lastSentCount) {
                      const latest = complete[complete.length - 1];
                      lastSentCount = complete.length;
                      sendLine({
                        type: "progress",
                        title: typeof ca.title === "string" ? ca.title : undefined,
                        primitives: complete,
                        latestOp: latest.operation ?? "add",
                        latestName: latest.name,
                      });
                    }
                  }
                }
                if (upstreamAbort.signal.aborted) {
                  throw new Error("Request aborted by client");
                }
                const finalObj = await res.object;
                finalPayload = {
                  ...finalObj,
                  modelUsed: `${resolved.provider}:${resolved.modelId}`,
                };
              } catch (streamObjErr) {
                if (upstreamAbort.signal.aborted || !canRetry()) throw streamObjErr;
                // Seamless fallback to incremental text streaming for gateways that reject json_schema streaming
                finalPayload = await runTextStream();
              }
            }
            sendLine({ type: "result", data: finalPayload });
          } catch (err) {
            if (deadlineHit) {
              sendLine({
                type: "error",
                error: `the model did not finish within ${Math.round((deadlineMs ?? 0) / 1000)} seconds`,
                status: 504,
              });
            } else if (!upstreamAbort.signal.aborted) {
              const message = sanitizeAiError(err, "CAD Author failed");
              sendLine({
                type: "error",
                error: message,
                status: message === "NO_BYOK_KEY" ? 401 : 500,
              });
            }
          } finally {
            clearInterval(heartbeat);
            if (deadlineTimer) clearTimeout(deadlineTimer);
            req.signal.removeEventListener("abort", onReqAbort);
            try {
              controller.close();
            } catch {
              // already closed
            }
          }
        },
        cancel() {
          upstreamAbort.abort();
        },
      });

      return new Response(stream, {
        status: 200,
        headers: {
          "Content-Type": "application/x-ndjson; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
        },
      });
    }

    // When the browser requests keepalive streaming, emit periodic JSON whitespace newlines so
    // reverse proxies / serverless gateways do not kill slow reasoning models with 504 at 60s.
    if (req.headers.get("x-keepalive") === "1") {
      const encoder = new TextEncoder();
      const stream = new ReadableStream({
        async start(controller) {
          controller.enqueue(encoder.encode(" \n"));
          const heartbeat = setInterval(() => {
            try {
              controller.enqueue(encoder.encode("\n"));
            } catch {
              // stream closed
            }
          }, 5000);
          try {
            const payload = await runAuthor();
            controller.enqueue(encoder.encode(JSON.stringify(payload)));
          } catch (err) {
            const message = sanitizeAiError(err, "CAD Author failed");
            controller.enqueue(
              encoder.encode(
                JSON.stringify({
                  error: message,
                  status: message === "NO_BYOK_KEY" ? 401 : 500,
                }),
              ),
            );
          } finally {
            clearInterval(heartbeat);
            controller.close();
          }
        },
      });
      return new Response(stream, {
        status: 200,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
        },
      });
    }

    return Response.json(await runAuthor());
  } catch (err) {
    const message = sanitizeAiError(err, "CAD Author failed");
    return Response.json({ error: message }, { status: message === "NO_BYOK_KEY" ? 401 : 500 });
  }
}
