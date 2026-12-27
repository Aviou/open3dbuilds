// Sanitizes upstream AI SDK / server errors before sending them to the browser UI.
// Prevents raw base64 image payloads, data URLs, and server filesystem paths from leaking
// into the chat transcript.

export function sanitizeAiError(err: unknown, fallback = "AI request failed"): string {
  // Schema dumps and JSON parser errors about the model's answer mean nothing to a user.
  if (err instanceof Error && (err.name === "ZodError" || err.name === "SyntaxError")) return "the model's answer did not match the expected format";
  const raw = err instanceof Error ? err.message : typeof err === "string" ? err : fallback;
  if (!raw || !raw.trim()) return fallback;
  if (raw === "NO_BYOK_KEY") return "NO_BYOK_KEY";

  let cleaned = raw
    // Strip data URLs (often huge base64 strings echoed by SDK validation or fetch errors)
    .replace(/data:[a-z0-9.+-]+\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]+/gi, "[image omitted]")
    // Strip any remaining long base64 blobs
    .replace(/[A-Za-z0-9+/=]{120,}/g, "[binary data omitted]")
    // Strip server filesystem paths & stack frames
    .replace(/\s+at\s+[^\n]+/g, "")
    .replace(/(?:\/(?:var|home|root|Users|tmp|opt|app|srv|usr|etc)\/[^\s'",):]+)/g, "[server path]")
    .replace(/[A-Za-z]:\\[^\s'",):]+/g, "[server path]")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned) return fallback;
  if (cleaned.length > 260) {
    cleaned = `${cleaned.slice(0, 257).trimEnd()}...`;
  }
  return cleaned;
}
