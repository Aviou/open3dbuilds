// Incremental JSON primitive extractor for progressive part-by-part streaming.
// Works both with Vercel AI SDK `streamObject` partial arrays AND raw `streamText`
// buffers (for DeepSeek / Qwen / Ollama / custom OpenAI-compatible gateways).

import { CustomPrimitiveSchema } from "@/lib/ai/schemas";
import type { CustomPrimitiveSpec } from "@/workers/protocol";

/**
 * Validates and returns only complete, geometrically valid primitives from a partial
 * `streamObject` array (ignoring the trailing in-progress element until its required fields arrive).
 */
export function filterCompletePrimitives(partialList: unknown): CustomPrimitiveSpec[] {
  if (!Array.isArray(partialList)) return [];
  const valid: CustomPrimitiveSpec[] = [];
  for (const item of partialList) {
    const parsed = CustomPrimitiveSchema.safeParse(item);
    if (parsed.success) {
      valid.push(parsed.data as CustomPrimitiveSpec);
    }
  }
  return valid;
}

/**
 * Incrementally scans a raw streaming JSON text buffer (possibly wrapped in ```json fences)
 * and extracts every complete, Zod-valid object inside `"primitives": [ ... ]` plus the
 * partial assembly `title` if already emitted.
 */
export function extractCompletePrimitivesFromText(rawBuffer: string): {
  title?: string;
  primitives: CustomPrimitiveSpec[];
} {
  const titleMatch = /"title"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(rawBuffer);
  let title: string | undefined;
  if (titleMatch) {
    try {
      title = JSON.parse(`"${titleMatch[1]}"`) as string;
    } catch {
      title = titleMatch[1];
    }
  }

  const keyMatch = /"primitives"\s*:\s*\[/.exec(rawBuffer);
  if (!keyMatch) return { title, primitives: [] };

  let i = keyMatch.index + keyMatch[0].length;
  const n = rawBuffer.length;
  const primitives: CustomPrimitiveSpec[] = [];

  while (i < n) {
    // Skip whitespace & commas between array elements
    while (i < n && /[\s,]/.test(rawBuffer[i])) i++;
    if (i >= n || rawBuffer[i] === "]") break;
    if (rawBuffer[i] !== "{") break;

    const start = i;
    let depth = 0;
    let inString = false;
    let escaped = false;
    let end = -1;

    for (; i < n; i++) {
      const ch = rawBuffer[i];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (ch === "\\") {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }
      if (ch === '"') {
        inString = true;
      } else if (ch === "{") {
        depth++;
      } else if (ch === "}") {
        depth--;
        if (depth === 0) {
          end = i + 1;
          i++;
          break;
        }
      }
    }

    if (end === -1) {
      // Trailing primitive object is still streaming in — stop here cleanly
      break;
    }

    try {
      const candidate = JSON.parse(rawBuffer.slice(start, end)) as unknown;
      const parsed = CustomPrimitiveSchema.safeParse(candidate);
      if (parsed.success) {
        primitives.push(parsed.data as CustomPrimitiveSpec);
      }
    } catch {
      // Malformed element — skip and keep scanning
    }
  }

  return { title, primitives };
}
