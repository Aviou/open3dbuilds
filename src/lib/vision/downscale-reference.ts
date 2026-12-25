// Client-side reference image conditioning.
//
// A phone photo is routinely 4–12 MB, and a serverless request body tops out at 4.5 MB —
// so a raw data URL reaching `/api/vision/*` fails before the model ever sees it. Every
// reference image is therefore re-encoded in a browser canvas first: long edge capped at
// 1024 px, JPEG quality 0.82 (WebP where the browser encodes it), EXIF dropped along with
// the original container.

/** Longest edge of a conditioned reference image, in pixels. */
const MAX_EDGE_PX = 1024;
const QUALITY = 0.82;

function loadImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Could not decode the image"));
    img.src = dataUrl;
  });
}

/** True when this browser actually encodes WebP (rather than silently falling back to PNG). */
function canEncodeWebp(canvas: HTMLCanvasElement): boolean {
  return canvas.toDataURL("image/webp", 0.5).startsWith("data:image/webp");
}

/**
 * Reads one file into a compact data URL ready to POST.
 *
 * Non-images and anything that fails to decode are rejected rather than forwarded, so a
 * broken upload is reported here instead of as an opaque 413 later.
 */
export async function conditionReferenceImage(
  file: File,
): Promise<{ name: string; dataUrl: string }> {
  if (!file.type.startsWith("image/")) {
    throw new Error(`${file.name} is not an image`);
  }

  const sourceUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error(`Could not read ${file.name}`));
    reader.readAsDataURL(file);
  });

  const img = await loadImage(sourceUrl);
  const longEdge = Math.max(img.naturalWidth, img.naturalHeight) || MAX_EDGE_PX;
  const scale = Math.min(1, MAX_EDGE_PX / longEdge);
  const width = Math.max(1, Math.round(img.naturalWidth * scale));
  const height = Math.max(1, Math.round(img.naturalHeight * scale));

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return { name: file.name, dataUrl: sourceUrl };

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  // Flatten onto white: a transparent PNG re-encoded to JPEG would otherwise go black.
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);

  const mime = canEncodeWebp(canvas) ? "image/webp" : "image/jpeg";
  const dataUrl = canvas.toDataURL(mime, QUALITY);
  // Keep whichever encoding is genuinely smaller — a small source PNG can beat a re-encode.
  return { name: file.name, dataUrl: dataUrl.length < sourceUrl.length ? dataUrl : sourceUrl };
}

/** Conditions up to `limit` images, skipping any that could not be decoded. */
export async function conditionReferenceImages(
  files: FileList | File[],
  limit = 3,
): Promise<Array<{ name: string; dataUrl: string }>> {
  const picked = Array.from(files).slice(0, limit);
  const settled = await Promise.allSettled(picked.map((f) => conditionReferenceImage(f)));
  return settled.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
}
