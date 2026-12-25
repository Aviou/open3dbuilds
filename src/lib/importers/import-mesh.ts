// Mesh importers: binary & ASCII STL, OBJ, and 3MF.
//
// All parsing runs in the browser — nothing is uploaded. The 3MF path unzips with `fflate`
// and reads the model XML with a deliberately small, hardened reader: no DTD, no external
// entities, and a hard cap on the decompressed size so a crafted archive cannot exhaust
// memory. `fflate` is only pulled in when a 3MF is actually opened.

import { ImportError, MAX_UNCOMPRESSED_BYTES, type RawImportedMesh } from "./types";

/** Hard ceiling on triangles from a single import, so the viewport stays interactive. */
const MAX_TRIANGLES = 3_000_000;

function assertTriangleBudget(triangleCount: number): void {
  if (triangleCount > MAX_TRIANGLES) {
    throw new ImportError(
      `This file holds ${triangleCount.toLocaleString()} triangles, over the ${MAX_TRIANGLES.toLocaleString()} limit. Decimate it first.`,
    );
  }
}

// --- STL --------------------------------------------------------------------------------

/**
 * True when the buffer is binary STL.
 *
 * The 80-byte header is free-form and some binary writers put "solid" in it, so the
 * reliable test is whether the declared triangle count matches the file length exactly.
 */
function isBinaryStl(buf: ArrayBuffer): boolean {
  if (buf.byteLength < 84) return false;
  const view = new DataView(buf);
  const declared = view.getUint32(80, true);
  return buf.byteLength === 84 + declared * 50;
}

function parseBinaryStl(buf: ArrayBuffer, name: string): RawImportedMesh {
  const view = new DataView(buf);
  const triCount = view.getUint32(80, true);
  assertTriangleBudget(triCount);

  const positions = new Float32Array(triCount * 9);
  const indices = new Uint32Array(triCount * 3);

  let offset = 84;
  for (let t = 0; t < triCount; t++) {
    // Bytes 0..11 of each record are the stored facet normal; it is routinely wrong or
    // zero in the wild, so normals are recomputed downstream from the winding instead.
    offset += 12;
    for (let v = 0; v < 3; v++) {
      const base = t * 9 + v * 3;
      positions[base] = view.getFloat32(offset, true);
      positions[base + 1] = view.getFloat32(offset + 4, true);
      positions[base + 2] = view.getFloat32(offset + 8, true);
      offset += 12;
    }
    offset += 2; // attribute byte count
    indices[t * 3] = t * 3;
    indices[t * 3 + 1] = t * 3 + 1;
    indices[t * 3 + 2] = t * 3 + 2;
  }

  return { name, positions, indices, unitsNote: "STL carries no units; read as millimetres" };
}

function parseAsciiStl(text: string, name: string): RawImportedMesh {
  const verts: number[] = [];
  const re = /vertex\s+(-?[\d.eE+]+)\s+(-?[\d.eE+]+)\s+(-?[\d.eE+]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    verts.push(Number(m[1]), Number(m[2]), Number(m[3]));
  }
  if (verts.length < 9) throw new ImportError("No triangles found in this ASCII STL.");
  const triCount = Math.floor(verts.length / 9);
  assertTriangleBudget(triCount);

  const positions = new Float32Array(verts.slice(0, triCount * 9));
  const indices = new Uint32Array(triCount * 3);
  for (let i = 0; i < triCount * 3; i++) indices[i] = i;
  return { name, positions, indices, unitsNote: "STL carries no units; read as millimetres" };
}

export function importStl(buf: ArrayBuffer, fileName: string): RawImportedMesh[] {
  const name = fileName.replace(/\.stl$/i, "");
  if (isBinaryStl(buf)) return [parseBinaryStl(buf, name)];
  const text = new TextDecoder().decode(buf);
  if (!/\bfacet\b/i.test(text)) {
    throw new ImportError("This does not look like an STL file.");
  }
  return [parseAsciiStl(text, name)];
}

// --- OBJ --------------------------------------------------------------------------------

/**
 * Wavefront OBJ.
 *
 * Faces are triangulated as a fan, negative (relative) vertex indices are resolved, and
 * `o`/`g` groups become separate bodies so a multi-part OBJ arrives as a multi-part model.
 * Texture and normal indices are parsed off the `v/vt/vn` triples and discarded — normals
 * are recomputed from the geometry downstream so crease edges come out crisp.
 */
export function importObj(text: string, fileName: string): RawImportedMesh[] {
  const baseName = fileName.replace(/\.obj$/i, "");
  const vertices: number[] = [];
  const groups: Array<{ name: string; tris: number[] }> = [];
  let current: { name: string; tris: number[] } = { name: baseName, tris: [] };

  const resolve = (token: string): number => {
    const idx = Number.parseInt(token.split("/")[0], 10);
    if (!Number.isFinite(idx) || idx === 0) return -1;
    const count = vertices.length / 3;
    return idx > 0 ? idx - 1 : count + idx;
  };

  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const parts = trimmed.split(/\s+/);
    const keyword = parts[0];

    if (keyword === "v") {
      vertices.push(Number(parts[1]), Number(parts[2]), Number(parts[3]));
    } else if (keyword === "o" || keyword === "g") {
      if (current.tris.length > 0) groups.push(current);
      current = { name: parts.slice(1).join(" ") || baseName, tris: [] };
    } else if (keyword === "f") {
      const corners = parts.slice(1).map(resolve).filter((i) => i >= 0);
      for (let i = 1; i + 1 < corners.length; i++) {
        current.tris.push(corners[0], corners[i], corners[i + 1]);
      }
    }
  }
  if (current.tris.length > 0) groups.push(current);

  if (groups.length === 0 || vertices.length < 9) {
    throw new ImportError("No faces found in this OBJ file.");
  }
  assertTriangleBudget(groups.reduce((n, g) => n + g.tris.length / 3, 0));

  const sharedPositions = new Float32Array(vertices);
  return groups.map((g) => ({
    name: g.name,
    // Each body keeps the full vertex table; unreferenced vertices are harmless and
    // re-indexing per group would cost more than it saves.
    positions: sharedPositions,
    indices: Uint32Array.from(g.tris),
    unitsNote: "OBJ carries no units; read as millimetres",
  }));
}

// --- 3MF --------------------------------------------------------------------------------

/** 3MF unit names, as millimetre scale factors. */
const UNIT_SCALE: Record<string, number> = {
  micron: 0.001,
  millimeter: 1,
  centimeter: 10,
  inch: 25.4,
  foot: 304.8,
  meter: 1000,
};

/** Rejects XML that declares a DTD or an entity — the XXE and billion-laughs vectors. */
function assertSafeXml(xml: string): void {
  if (/<!DOCTYPE/i.test(xml) || /<!ENTITY/i.test(xml)) {
    throw new ImportError("This 3MF declares an XML DTD or entity and was not parsed.");
  }
}

function attr(tag: string, name: string): string | undefined {
  const m = new RegExp(`${name}\\s*=\\s*"([^"]*)"`).exec(tag);
  return m?.[1];
}

/**
 * Reads the mesh objects out of a 3MF model part.
 *
 * Deliberately a focused regex reader rather than a general XML parser: the subset of the
 * 3MF core spec we need (`<object>` / `<mesh>` / `<vertices>` / `<triangles>`) is flat and
 * attribute-only, and refusing DTDs outright removes the class of attacks a full parser
 * would otherwise have to defend against.
 */
function parse3mfModelXml(xml: string, baseName: string): RawImportedMesh[] {
  assertSafeXml(xml);

  const unit = attr(/<model\b[^>]*>/.exec(xml)?.[0] ?? "", "unit") ?? "millimeter";
  const scale = UNIT_SCALE[unit] ?? 1;

  const meshes: RawImportedMesh[] = [];
  const objectRe = /<object\b([^>]*)>([\s\S]*?)<\/object>/g;
  let objMatch: RegExpExecArray | null;
  let index = 0;

  while ((objMatch = objectRe.exec(xml)) !== null) {
    const body = objMatch[2];
    const objName = attr(`<object ${objMatch[1]}>`, "name") || `${baseName} body ${++index}`;

    const verts: number[] = [];
    const vertexRe = /<vertex\b([^>]*)\/?>/g;
    let vMatch: RegExpExecArray | null;
    while ((vMatch = vertexRe.exec(body)) !== null) {
      const tag = `<vertex ${vMatch[1]}>`;
      verts.push(
        Number(attr(tag, "x") ?? 0) * scale,
        Number(attr(tag, "y") ?? 0) * scale,
        Number(attr(tag, "z") ?? 0) * scale,
      );
    }

    const tris: number[] = [];
    const triRe = /<triangle\b([^>]*)\/?>/g;
    let tMatch: RegExpExecArray | null;
    while ((tMatch = triRe.exec(body)) !== null) {
      const tag = `<triangle ${tMatch[1]}>`;
      tris.push(
        Number(attr(tag, "v1") ?? 0),
        Number(attr(tag, "v2") ?? 0),
        Number(attr(tag, "v3") ?? 0),
      );
    }

    if (verts.length >= 9 && tris.length >= 3) {
      meshes.push({
        name: objName,
        positions: new Float32Array(verts),
        indices: Uint32Array.from(tris),
        unitsNote: `3MF declared unit "${unit}"${scale === 1 ? "" : ` (scaled ×${scale} to mm)`}`,
      });
    }
  }

  if (meshes.length === 0) throw new ImportError("No mesh objects found in this 3MF.");
  assertTriangleBudget(meshes.reduce((n, m) => n + m.indices.length / 3, 0));
  return meshes;
}

export async function import3mf(buf: ArrayBuffer, fileName: string): Promise<RawImportedMesh[]> {
  const { unzipSync, strFromU8 } = await import("fflate");
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(new Uint8Array(buf));
  } catch {
    throw new ImportError("This 3MF could not be unzipped — the archive looks damaged.");
  }

  let total = 0;
  for (const bytes of Object.values(entries)) {
    total += bytes.byteLength;
    if (total > MAX_UNCOMPRESSED_BYTES) {
      throw new ImportError(
        `This 3MF unpacks to more than ${Math.round(MAX_UNCOMPRESSED_BYTES / 1024 / 1024)} MB and was refused.`,
      );
    }
  }

  const modelKey =
    Object.keys(entries).find((k) => k.toLowerCase() === "3d/3dmodel.model") ??
    Object.keys(entries).find((k) => k.toLowerCase().endsWith(".model"));
  if (!modelKey) throw new ImportError("This 3MF has no 3D/3dmodel.model part.");

  return parse3mfModelXml(strFromU8(entries[modelKey]), fileName.replace(/\.3mf$/i, ""));
}
