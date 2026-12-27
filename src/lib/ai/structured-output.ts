// Universal structured-output wrapper for Vercel AI SDK v5.
// Uses native `generateObject` first (OpenAI / Anthropic / Google / strict JSON-schema models),
// and gracefully falls back to `generateText` + JSON extraction + Zod validation for
// OpenAI-compatible providers that do not support strict `json_schema` response_format
// (e.g., DeepSeek, Ollama, vLLM, Qwen, Kimi, Zhipu, SiliconFlow, custom gateways).

import { generateObject, generateText, zodSchema, type LanguageModel } from "ai";
import type { z } from "zod";
import { supportsCustomTemperature } from "./provider-probe";

type UserPart = { type: "text"; text: string } | { type: "image"; image: string; mediaType?: string };
type SimpleMessage = { role: "user" | "assistant" | "system"; content: string | UserPart[] };

function resolveSafeTemperature(model: LanguageModel, temperature?: number): number | undefined {
  if (temperature === undefined) return undefined;
  const modelId =
    typeof model === "string"
      ? model
      : typeof (model as { modelId?: unknown })?.modelId === "string"
        ? ((model as { modelId: string }).modelId)
        : "";
  return supportsCustomTemperature(modelId) ? temperature : undefined;
}

export interface StructuredObjectArgs<T extends z.ZodTypeAny> {
  model: LanguageModel;
  schema: T;
  system?: string;
  prompt?: string;
  messages?: SimpleMessage[];
  temperature?: number;
  /** Forwarded to the AI SDK so clicking Stop immediately cancels the upstream LLM HTTP call. */
  abortSignal?: AbortSignal;
  /** Skip native json_schema `generateObject` for providers known to reject it (e.g. DeepSeek). */
  preferTextJson?: boolean;
}

/** True for endpoints/models that reject OpenAI strict `json_schema` response_format. */
export function shouldPreferTextJson(baseUrl?: string, modelId?: string): boolean {
  const hay = `${baseUrl ?? ""} ${modelId ?? ""}`.toLowerCase();
  return /deepseek|ollama|lmstudio|vllm|siliconflow|moonshot|kimi|zhipu|bigmodel/.test(hay);
}

/** Strips verbose `description` fields from a JSON schema to keep token usage lean for budget/reasoning models. */
export function compactJsonSchema(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(compactJsonSchema);
  if (node && typeof node === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      if (k === "description" || k === "$schema") continue;
      out[k] = compactJsonSchema(v);
    }
    return out;
  }
  return node;
}

function extractJsonObject(raw: string): unknown {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    return JSON.parse(candidate);
  } catch {
    const start = candidate.indexOf("{");
    const end = candidate.lastIndexOf("}");
    if (start >= 0 && end > start) {
      return JSON.parse(candidate.slice(start, end + 1));
    }
    throw new Error("Model response did not contain a valid JSON object.");
  }
}

function formatSchemaError(err: unknown): string {
  const maybeZod = err as { issues?: Array<{ path?: (string | number)[]; message?: string }> };
  if (Array.isArray(maybeZod?.issues) && maybeZod.issues.length > 0) {
    return maybeZod.issues
      .slice(0, 6)
      .map((iss) => `${(iss.path ?? []).join(".") || "root"}: ${iss.message ?? "invalid"}`)
      .join("; ");
  }
  return err instanceof Error ? err.message : String(err);
}

/**
 * DeepSeek reasons for minutes on a CAD prompt before writing any JSON, often past the 300 s
 * serverless limit, and gateways ignore the switches that turn thinking off. Asking for it in
 * the prompt works everywhere. Goes last, after the schema.
 */
export function briefThinkingHint(modelId: string): string {
  return /deepseek/i.test(modelId)
    ? "\n\nThink briefly: decide the essentials, then write the JSON right away. Do not draft or re-verify the JSON in your reasoning. Output the filled-in data object itself, never the schema."
    : "";
}

async function runTextJsonFallback<T extends z.ZodTypeAny>(
  args: StructuredObjectArgs<T>,
): Promise<{ object: z.infer<T> }> {
  let jsonSchemaText = "";
  try {
    const wrapped = zodSchema(args.schema);
    jsonSchemaText = JSON.stringify(compactJsonSchema(wrapped.jsonSchema));
  } catch {
    jsonSchemaText = "";
  }

  const jsonSuffix =
    "\n\nCRITICAL OUTPUT FORMAT: Respond with ONLY a single raw valid JSON object (no markdown fences, no prose before or after)" +
    (jsonSchemaText ? ` conforming to:\n${jsonSchemaText}` : ".");

  const modelId = typeof args.model === "string" ? args.model : args.model.modelId;
  const fallbackSystem = `${args.system ?? ""}${jsonSuffix}${briefThinkingHint(modelId)}`.trim();
  const safeTemp = resolveSafeTemperature(args.model, args.temperature);

  const callText = async (temp: number | undefined, retryFeedback?: string) => {
    const baseMsgs: SimpleMessage[] = args.messages
      ? [...args.messages]
      : [{ role: "user", content: args.prompt ?? "" }];
    if (retryFeedback) {
      baseMsgs.push({
        role: "user",
        content: `Your previous JSON failed validation (${retryFeedback}). Fix ONLY those schema errors and return ONLY the corrected raw JSON object.`,
      });
    }
    return generateText({
      model: args.model,
      system: fallbackSystem,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      messages: baseMsgs as any,
      ...(temp !== undefined ? { temperature: temp } : {}),
      ...(args.abortSignal ? { abortSignal: args.abortSignal } : {}),
    });
  };

  let textRes;
  try {
    textRes = await callText(safeTemp);
  } catch (err) {
    if (args.abortSignal?.aborted) throw err;
    // If an unfamiliar reasoning/GPT model rejects custom temperature, retry once with default temperature
    if (safeTemp !== undefined && /temperature/i.test(err instanceof Error ? err.message : String(err))) {
      textRes = await callText(undefined);
    } else {
      throw err;
    }
  }

  try {
    const parsed = extractJsonObject(textRes.text);
    const validated = args.schema.parse(parsed);
    return { object: validated as z.infer<T> };
  } catch (firstParseErr) {
    if (args.abortSignal?.aborted) throw firstParseErr;
    // One targeted retry with the concise validation error so budget/non-strict models self-correct
    const retryRes = await callText(safeTemp, formatSchemaError(firstParseErr));
    const parsedRetry = extractJsonObject(retryRes.text);
    const validatedRetry = args.schema.parse(parsedRetry);
    return { object: validatedRetry as z.infer<T> };
  }
}

export async function generateStructuredObject<T extends z.ZodTypeAny>(
  args: StructuredObjectArgs<T>,
): Promise<{ object: z.infer<T> }> {
  if (args.preferTextJson) {
    return runTextJsonFallback(args);
  }

  const safeTemp = resolveSafeTemperature(args.model, args.temperature);

  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const opts: any = args.messages
      ? {
          model: args.model,
          schema: args.schema,
          system: args.system,
          messages: args.messages,
          ...(safeTemp !== undefined ? { temperature: safeTemp } : {}),
          ...(args.abortSignal ? { abortSignal: args.abortSignal } : {}),
        }
      : {
          model: args.model,
          schema: args.schema,
          system: args.system,
          prompt: args.prompt ?? "",
          ...(safeTemp !== undefined ? { temperature: safeTemp } : {}),
          ...(args.abortSignal ? { abortSignal: args.abortSignal } : {}),
        };
    const res = await generateObject(opts);
    return { object: res.object as z.infer<T> };
  } catch (err) {
    if (args.abortSignal?.aborted) throw err;
    return runTextJsonFallback(args);
  }
}
