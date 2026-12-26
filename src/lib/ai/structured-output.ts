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
  /** Skip native json_schema `generateObject` for providers known to reject it (e.g. DeepSeek). */
  preferTextJson?: boolean;
}

/** True for endpoints/models that reject OpenAI strict `json_schema` response_format. */
export function shouldPreferTextJson(baseUrl?: string, modelId?: string): boolean {
  const hay = `${baseUrl ?? ""} ${modelId ?? ""}`.toLowerCase();
  return /deepseek|ollama|lmstudio|vllm|siliconflow|moonshot|kimi|zhipu|bigmodel/.test(hay);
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

async function runTextJsonFallback<T extends z.ZodTypeAny>(
  args: StructuredObjectArgs<T>,
): Promise<{ object: z.infer<T> }> {
  let jsonSchemaText = "";
  try {
    const wrapped = zodSchema(args.schema);
    jsonSchemaText = JSON.stringify(wrapped.jsonSchema);
  } catch {
    jsonSchemaText = "";
  }

  const jsonSuffix =
    "\n\nCRITICAL OUTPUT FORMAT: Respond with ONLY a single raw valid JSON object (no markdown fences, no prose before or after)" +
    (jsonSchemaText ? ` strictly conforming to this JSON Schema:\n${jsonSchemaText}` : ".");

  const fallbackSystem = `${args.system ?? ""}${jsonSuffix}`.trim();
  const safeTemp = resolveSafeTemperature(args.model, args.temperature);

  const callText = async (temp?: number) =>
    args.messages
      ? generateText({
          model: args.model,
          system: fallbackSystem,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          messages: args.messages as any,
          ...(temp !== undefined ? { temperature: temp } : {}),
        })
      : generateText({
          model: args.model,
          system: fallbackSystem,
          prompt: args.prompt ?? "",
          ...(temp !== undefined ? { temperature: temp } : {}),
        });

  let textRes;
  try {
    textRes = await callText(safeTemp);
  } catch (err) {
    // If an unfamiliar reasoning/GPT model rejects custom temperature, retry once with default temperature
    if (safeTemp !== undefined && /temperature/i.test(err instanceof Error ? err.message : String(err))) {
      textRes = await callText(undefined);
    } else {
      throw err;
    }
  }

  const parsed = extractJsonObject(textRes.text);
  const validated = args.schema.parse(parsed);
  return { object: validated as z.infer<T> };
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
        }
      : {
          model: args.model,
          schema: args.schema,
          system: args.system,
          prompt: args.prompt ?? "",
          ...(safeTemp !== undefined ? { temperature: safeTemp } : {}),
        };
    const res = await generateObject(opts);
    return { object: res.object as z.infer<T> };
  } catch {
    return runTextJsonFallback(args);
  }
}
