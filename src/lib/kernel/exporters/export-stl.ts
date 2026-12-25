// Spec 03 §4.2 & §4.3:
// Binary STL exporter (with det(M) < 0 mirrored winding fix & unit scaling)
// + Deduplicated Shop ZIP exporter ({index}-{slug}-x{count}.stl flattened to Z=0 + notes.txt + buy.txt)

import { zipSync, strToU8 } from "fflate";
import type { PackedPartMesh, PartInstance } from "@/workers/protocol";
import type { BomItem } from "@/lib/kernel/showcase-assemblies";

export function matrixDet3(m: Float32Array): number {
  return (
    m[0] * (m[5] * m[10] - m[6] * m[9]) -
    m[4] * (m[1] * m[10] - m[2] * m[9]) +
    m[8] * (m[1] * m[6] - m[2] * m[5])
  );
}

function applyMat(m: Float32Array, x: number, y: number, z: number): [number, number, number] {
  return [
    m[0] * x + m[4] * y + m[8] * z + m[12],
    m[1] * x + m[5] * y + m[9] * z + m[13],
    m[2] * x + m[6] * y + m[10] * z + m[14],
  ];
}

function computeTriNormal(
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  cx: number, cy: number, cz: number,
): [number, number, number] {
  const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
  const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
  const nx = e1y * e2z - e1z * e2y;
  const ny = e1z * e2x - e1x * e2z;
  const nz = e1x * e2y - e1y * e2x;
  const len = Math.hypot(nx, ny, nz) || 1;
  return [nx / len, ny / len, nz / len];
}

/**
 * Generates a valid little-endian Binary STL buffer from selected instances.
 * Automatically flips triangle winding for mirrored instances (det(M) < 0).
 */
export function buildBinaryStl(
  parts: PackedPartMesh[],
  instances: PartInstance[],
  options?: { units?: "metric" | "imperial"; flattenToBedZ0?: boolean },
): Uint8Array {
  const partMap = new Map(parts.map((p) => [p.partId, p]));
  const scale = options?.units === "imperial" ? 1 / 25.4 : 1;

  let totalTris = 0;
  for (const inst of instances) {
    const part = partMap.get(inst.partId);
    if (part) totalTris += Math.floor(part.indices.length / 3);
  }

  // Optional bed flattening offset (Z_min -> 0)
  let minZ = Infinity;
  if (options?.flattenToBedZ0) {
    for (const inst of instances) {
      const part = partMap.get(inst.partId);
      if (!part) continue;
      for (let i = 0; i < part.positions.length; i += 3) {
        const [, , wz] = applyMat(inst.matrix16, part.positions[i], part.positions[i + 1], part.positions[i + 2]);
        if (wz < minZ) minZ = wz;
      }
    }
  }
  const zShift = Number.isFinite(minZ) ? -minZ : 0;

  const byteLen = 84 + totalTris * 50;
  const buf = new ArrayBuffer(byteLen);
  const view = new DataView(buf);
  const headerStr =
    options?.units === "imperial"
      ? "open3dbuilds Binary STL - Coordinates in inch"
      : "open3dbuilds Binary STL - Coordinates in mm";
  for (let i = 0; i < Math.min(80, headerStr.length); i++) {
    view.setUint8(i, headerStr.charCodeAt(i));
  }
  view.setUint32(80, totalTris, true);

  let offset = 84;
  for (const inst of instances) {
    const part = partMap.get(inst.partId);
    if (!part) continue;
    const m = inst.matrix16;
    const flip = matrixDet3(m) < 0;
    const pos = part.positions;
    const idx = part.indices;
    const triCount = Math.floor(idx.length / 3);

    for (let t = 0; t < triCount; t++) {
      const i0 = idx[t * 3] * 3;
      const i1 = idx[t * 3 + (flip ? 2 : 1)] * 3;
      const i2 = idx[t * 3 + (flip ? 1 : 2)] * 3;

      const a = applyMat(m, pos[i0], pos[i0 + 1], pos[i0 + 2]);
      const b = applyMat(m, pos[i1], pos[i1 + 1], pos[i1 + 2]);
      const c = applyMat(m, pos[i2], pos[i2 + 1], pos[i2 + 2]);

      const ax = a[0] * scale, ay = a[1] * scale, az = (a[2] + zShift) * scale;
      const bx = b[0] * scale, by = b[1] * scale, bz = (b[2] + zShift) * scale;
      const cx = c[0] * scale, cy = c[1] * scale, cz = (c[2] + zShift) * scale;
      const [nx, ny, nz] = computeTriNormal(ax, ay, az, bx, by, bz, cx, cy, cz);

      view.setFloat32(offset, nx, true);
      view.setFloat32(offset + 4, ny, true);
      view.setFloat32(offset + 8, nz, true);

      view.setFloat32(offset + 12, ax, true);
      view.setFloat32(offset + 16, ay, true);
      view.setFloat32(offset + 20, az, true);

      view.setFloat32(offset + 24, bx, true);
      view.setFloat32(offset + 28, by, true);
      view.setFloat32(offset + 32, bz, true);

      view.setFloat32(offset + 36, cx, true);
      view.setFloat32(offset + 40, cy, true);
      view.setFloat32(offset + 44, cz, true);

      view.setUint16(offset + 48, 0, true);
      offset += 50;
    }
  }

  return new Uint8Array(buf);
}

function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "part";
}

/**
 * Spec 03 §4.3: Deduplicated Shop ZIP ({idx}-{slug}-x{count}.stl flattened to Z=0)
 * Mirrored parts (det < 0) are kept separate from non-mirrored parts.
 */
export function buildShopStlZip(
  projectSlug: string,
  parts: PackedPartMesh[],
  instances: PartInstance[],
  bom?: BomItem[],
): Uint8Array {
  const partMap = new Map(parts.map((p) => [p.partId, p]));

  // Group identical instances (same partId + same handedness)
  const groups = new Map<
    string,
    { part: PackedPartMesh; sample: PartInstance; count: number; mirrored: boolean }
  >();

  for (const inst of instances) {
    const part = partMap.get(inst.partId);
    if (!part) continue;
    const mirrored = matrixDet3(inst.matrix16) < 0 || Boolean(inst.mirrored);
    const key = `${inst.partId}:${mirrored ? "L" : "R"}`;
    const existing = groups.get(key);
    if (existing) {
      existing.count++;
    } else {
      groups.set(key, { part, sample: inst, count: 1, mirrored });
    }
  }

  const files: Record<string, Uint8Array> = {};
  const notesLines: string[] = [
    `open3dbuilds Manufacturing Shop Package: ${projectSlug}`,
    `Units: millimeters (mm). All STLs are flattened to Z = 0 print-bed orientation.`,
    `Note: For exact analytic dimensions and tolerances, refer to the companion STEP AP242 file.`,
    "",
    "Parts Manifest:",
  ];

  let idx = 1;
  for (const grp of groups.values()) {
    // Use identity (or X-mirror if mirrored) and flatten Z to 0
    const identityOrMirror = new Float32Array([
      grp.mirrored ? -1 : 1, 0, 0, 0,
      0, 1, 0, 0,
      0, 0, 1, 0,
      0, 0, 0, 1,
    ]);
    const flattenedInst: PartInstance = { ...grp.sample, matrix16: identityOrMirror };
    const stlBytes = buildBinaryStl([grp.part], [flattenedInst], {
      units: "metric",
      flattenToBedZ0: true,
    });
    const suffix = grp.mirrored ? "-mirrored" : "";
    const fileName = `${idx}-${slugify(grp.part.name)}${suffix}-x${grp.count}.stl`;
    files[fileName] = stlBytes;

    const ps = grp.part.printSettings;
    notesLines.push(
      `  ${fileName} | Qty: ${grp.count} | ${grp.sample.materialLabel} | ${ps.walls} walls, ${ps.infill}% infill, ${ps.layerHeightMm}mm layer | ${grp.part.massGrams}g each`,
    );
    idx++;
  }

  files["notes.txt"] = strToU8(notesLines.join("\n"));

  if (bom && bom.length > 0) {
    const buyLines = [
      `Bill of Materials — ${projectSlug}`,
      ...bom.map((b) => `- [${b.category.toUpperCase()}] ${b.name} (${b.quantityLabel}): ${b.note}`),
    ];
    files["buy.txt"] = strToU8(buyLines.join("\n"));
  }

  return zipSync(files, { level: 6 });
}
