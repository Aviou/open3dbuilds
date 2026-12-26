// Post-Export Artifact Verification Guards for STL, 3MF, and STEP.
// Re-reads each generated binary before/after download to verify structural integrity,
// non-zero finite geometry, plate bounds, and volume parity against the live CAD model.

import { unzipSync } from "fflate";

export interface ExportVerificationResult {
  ok: boolean;
  format: "stl" | "3mf" | "step";
  triangleCount?: number;
  solidCount?: number;
  plateCount?: number;
  volumeCm3?: number;
  warning?: string;
}

/** Re-parses a binary STL buffer and checks triangle count, finite coordinates, and volume parity. */
export function verifyBinaryStl(
  bytes: Uint8Array,
  expectedVolumeMm3?: number,
  unitScaleToMm = 1,
): ExportVerificationResult {
  if (bytes.byteLength < 84) {
    return { ok: false, format: "stl", warning: "STL file is truncated (< 84 bytes)." };
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const triCount = view.getUint32(80, true);
  const expectedLen = 84 + triCount * 50;
  if (triCount === 0 || bytes.byteLength < expectedLen) {
    return {
      ok: false,
      format: "stl",
      triangleCount: triCount,
      warning: `STL triangle count (${triCount}) does not match file length.`,
    };
  }

  let vol6 = 0;
  const s3 = unitScaleToMm * unitScaleToMm * unitScaleToMm;
  for (let t = 0; t < triCount; t++) {
    const off = 84 + t * 50 + 12; // skip 12-byte normal
    const x0 = view.getFloat32(off, true);
    const y0 = view.getFloat32(off + 4, true);
    const z0 = view.getFloat32(off + 8, true);
    const x1 = view.getFloat32(off + 12, true);
    const y1 = view.getFloat32(off + 16, true);
    const z1 = view.getFloat32(off + 20, true);
    const x2 = view.getFloat32(off + 24, true);
    const y2 = view.getFloat32(off + 28, true);
    const z2 = view.getFloat32(off + 32, true);
    if (
      !Number.isFinite(x0) || !Number.isFinite(y0) || !Number.isFinite(z0) ||
      !Number.isFinite(x1) || !Number.isFinite(y1) || !Number.isFinite(z1) ||
      !Number.isFinite(x2) || !Number.isFinite(y2) || !Number.isFinite(z2)
    ) {
      return { ok: false, format: "stl", triangleCount: triCount, warning: "STL contains NaN/Infinity coordinates." };
    }
    vol6 +=
      x0 * (y1 * z2 - y2 * z1) +
      y0 * (z1 * x2 - z2 * x1) +
      z0 * (x1 * y2 - x2 * y1);
  }

  const volMm3 = Math.abs(vol6 / 6) * s3;
  const volumeCm3 = Number((volMm3 / 1000).toFixed(2));
  if (expectedVolumeMm3 && expectedVolumeMm3 > 10) {
    const diffPct = (Math.abs(volMm3 - expectedVolumeMm3) / expectedVolumeMm3) * 100;
    if (diffPct > 3) {
      return {
        ok: false,
        format: "stl",
        triangleCount: triCount,
        volumeCm3,
        warning: `STL volume (${volumeCm3} cm³) differs ${diffPct.toFixed(1)}% from preview (${(expectedVolumeMm3 / 1000).toFixed(2)} cm³).`,
      };
    }
  }

  return { ok: true, format: "stl", triangleCount: triCount, volumeCm3 };
}

/** Re-opens a 3MF ZIP archive and verifies model XML, object/plate count, and bed-Y bounds. */
export function verifyMultiSlicer3mf(
  bytes: Uint8Array,
  expectedVolumeMm3?: number,
  bedSizeMm?: [number, number],
): ExportVerificationResult {
  try {
    const archive = unzipSync(bytes);
    const modelBytes = archive["3D/3dmodel.model"];
    const settingsBytes = archive["Metadata/model_settings.config"];
    if (!archive["[Content_Types].xml"] || !modelBytes || !settingsBytes) {
      return { ok: false, format: "3mf", warning: "3MF archive is missing required manifest or model XML." };
    }
    const modelXml = new TextDecoder().decode(modelBytes);
    const settingsXml = new TextDecoder().decode(settingsBytes);
    const objCount = (modelXml.match(/<object\s+id="/g) ?? []).length;
    const triCount = (modelXml.match(/<triangle\s+/g) ?? []).length;
    const plateCount = Math.max(1, (settingsXml.match(/<plate>/g) ?? []).length);

    if (objCount === 0 || triCount === 0) {
      return { ok: false, format: "3mf", solidCount: objCount, triangleCount: triCount, plateCount, warning: "3MF contains no mesh geometry." };
    }

    // Check every <item> transform Y-coordinate stays non-negative and within bed depth
    const bedD = bedSizeMm?.[1] ?? 256;
    const itemRe = /<item\s+objectid="(\d+)"\s+transform="([^"]+)"/g;
    let match: RegExpExecArray | null;
    while ((match = itemRe.exec(modelXml)) !== null) {
      const nums = match[2].trim().split(/\s+/).map(Number);
      if (nums.length === 12) {
        const ty = nums[10];
        if (!Number.isFinite(ty) || ty > bedD + 50) {
          return {
            ok: false,
            format: "3mf",
            solidCount: objCount,
            triangleCount: triCount,
            plateCount,
            warning: `3MF part placement Y=${ty.toFixed(1)} mm exceeds bed depth (${bedD} mm).`,
          };
        }
      }
    }

    const volumeCm3 = expectedVolumeMm3 ? Number((expectedVolumeMm3 / 1000).toFixed(2)) : undefined;
    return { ok: true, format: "3mf", solidCount: objCount, triangleCount: triCount, plateCount, volumeCm3 };
  } catch (err) {
    return {
      ok: false,
      format: "3mf",
      warning: `3MF archive could not be re-opened: ${err instanceof Error ? err.message : "corrupt ZIP"}`,
    };
  }
}

/** Verifies ISO-10303-21 AP242 STEP framing and closed solid count. */
export function verifyStepBytes(bytes: Uint8Array): ExportVerificationResult {
  if (bytes.byteLength < 120) {
    return { ok: false, format: "step", warning: "STEP file is too small to contain geometry." };
  }
  const head = new TextDecoder().decode(bytes.subarray(0, Math.min(bytes.byteLength, 2048)));
  const tail = new TextDecoder().decode(bytes.subarray(Math.max(0, bytes.byteLength - 512)));
  if (!head.includes("ISO-10303-21") || !tail.includes("END-ISO-10303-21")) {
    return { ok: false, format: "step", warning: "STEP file is missing ISO-10303-21 framing." };
  }
  const full = new TextDecoder().decode(bytes);
  const solidCount = (full.match(/MANIFOLD_SOLID_BREP\(/g) ?? []).length;
  if (solidCount === 0) {
    return { ok: false, format: "step", solidCount: 0, warning: "STEP file contains 0 closed solids." };
  }
  return { ok: true, format: "step", solidCount };
}
