// Converts data URLs (`data:image/png;base64,...`) into raw base64 + explicit mediaType
// parts so Vercel AI SDK v5 does not parse them as `URL` instances and attempt to download
// them via `undici` in serverless runtimes.

export interface AiImagePart {
  type: "image";
  image: string;
  mediaType: string;
}

const DATA_URL_RE = /^data:([^;,]+);base64,([\s\S]+)$/i;

export function toAiImagePart(input: string): AiImagePart {
  const trimmed = input.trim();
  const match = DATA_URL_RE.exec(trimmed);
  if (match) {
    return {
      type: "image",
      image: match[2].replace(/\s+/g, ""),
      mediaType: match[1].trim() || "image/png",
    };
  }
  return {
    type: "image",
    image: trimmed,
    mediaType: "image/png",
  };
}
