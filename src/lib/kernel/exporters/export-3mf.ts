// Spec 03 §4.1: Multi-Slicer Compatible 3MF Exporter
// Generates a single standards-compliant 3MF ZIP archive compatible with
// Bambu Studio / OrcaSlicer, PrusaSlicer / SuperSlicer, and UltiMaker Cura.

import { zipSync, strToU8 } from "fflate";
import type { BedPlacement, PackedPartMesh, PartInstance } from "@/workers/protocol";
import { rectHitsZones, rotatePointXYZ } from "@/lib/kernel/print-check";
import { matrixDet3 } from "./export-stl";

function escapeXml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function hexToRgba3mf(hex: string): string {
  const clean = hex.replace(/^#/, "").toUpperCase();
  if (clean.length === 6) return `#${clean}FF`;
  if (clean.length === 8) return `#${clean}`;
  return "#C4694BFF";
}

interface PlacedMesh3mf {
  objectId: number;
  name: string;
  colorHex: string;
  extruderIndex: number; // 1-based for Bambu/Prusa
  plateIndex: number;
  vertices: number[];
  triangles: number[];
  walls: number;
  infill: number;
  layerHeightMm: number;
  supports: boolean;
  tx: number;
  ty: number;
  tz: number;
}

/**
 * Generates a real client-side 3MF file containing:
 * - [Content_Types].xml
 * - _rels/.rels
 * - 3D/3dmodel.model (with Cura metadata, basematerials, m:colorgroup, shelf-packed build items)
 * - Metadata/model_settings.config (Bambu Studio / OrcaSlicer)
 * - Metadata/Slic3r_PE_model.config (PrusaSlicer / SuperSlicer)
 * - Metadata/layer_config_ranges.xml (Bambu/Orca layer ranges)
 */
export function buildMultiSlicer3mf(
  projectTitle: string,
  parts: PackedPartMesh[],
  instances: PartInstance[],
  options?: {
    bedSizeMm?: [number, number];
    printerName?: string;
    placements?: BedPlacement[];
    excludeZones?: Array<[number, number, number, number]>;
  },
): Uint8Array {
  const partMap = new Map(parts.map((p) => [p.partId, p]));
  const [bedW, bedD] = options?.bedSizeMm ?? [256, 256];
  const excludeZones = options?.excludeZones ?? [];
  const placementByBody = new Map((options?.placements ?? []).map((pl) => [pl.bodyId, pl]));
  const placementByPart = new Map((options?.placements ?? []).map((pl) => [pl.partId, pl]));
  const colorToExtruder = new Map<string, number>();
  const colorToLabel = new Map<string, string>();

  // Prepare deduplicated vertex/triangle geometry per instance oriented onto Z = 0
  // (honoring print-check lay-flat rotations, keep-out zones, and multi-plate offsets).
  const placed: PlacedMesh3mf[] = [];
  let plateIndex = 0;
  let cursorX = 16;
  let cursorY = 16;
  let rowDepth = 0;
  const gap = 8;

  let nextObjId = 2;
  for (const inst of instances) {
    const part = partMap.get(inst.partId);
    if (!part) continue;

    const placement = placementByBody.get(inst.bodyId) ?? placementByPart.get(inst.partId);
    const layFlatRot = placement?.layFlatRotDeg ?? [0, 0, 0];
    const rotZ = placement?.rotationZDeg ?? 0;

    const colorKey = inst.colorHex.toLowerCase();
    let extruder = colorToExtruder.get(colorKey);
    if (!extruder) {
      extruder = colorToExtruder.size + 1;
      colorToExtruder.set(colorKey, extruder);
    }
    if (inst.materialLabel && !colorToLabel.has(colorKey)) {
      colorToLabel.set(colorKey, inst.materialLabel);
    }

    const m = inst.matrix16;
    const flip = matrixDet3(m) < 0;

    // Weld vertices locally in millimeter space after applying lay-flat + Z rotation
    const vertMap = new Map<string, number>();
    const vertices: number[] = [];
    const triangles: number[] = [];
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity;

    const sx = flip ? -1 : 1;
    const getVertIdx = (lx: number, ly: number, lz: number): number => {
      const [rx, ry, rz] = rotatePointXYZ(lx * sx, ly, lz, layFlatRot);
      const [x, y, z] = rotZ !== 0 ? rotatePointXYZ(rx, ry, rz, [0, 0, rotZ]) : [rx, ry, rz];
      const k = `${Math.round(x * 1e4)},${Math.round(y * 1e4)},${Math.round(z * 1e4)}`;
      let id = vertMap.get(k);
      if (id === undefined) {
        id = vertices.length / 3;
        vertMap.set(k, id);
        vertices.push(x, y, z);
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (z < minZ) minZ = z;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
      return id;
    };

    const pos = part.positions;
    const idx = part.indices;
    const triCount = Math.floor(idx.length / 3);
    for (let t = 0; t < triCount; t++) {
      const a0 = idx[t * 3] * 3;
      const a1 = idx[t * 3 + (flip ? 2 : 1)] * 3;
      const a2 = idx[t * 3 + (flip ? 1 : 2)] * 3;
      const v0 = getVertIdx(pos[a0], pos[a0 + 1], pos[a0 + 2]);
      const v1 = getVertIdx(pos[a1], pos[a1 + 1], pos[a1 + 2]);
      const v2 = getVertIdx(pos[a2], pos[a2 + 1], pos[a2 + 2]);
      if (v0 !== v1 && v1 !== v2 && v2 !== v0) {
        triangles.push(v0, v1, v2);
      }
    }

    const w = Math.max(4, maxX - minX);
    const d = Math.max(4, maxY - minY);
    let itemPlateIndex: number;
    let tx: number;
    let ty: number;

    if (placement && placement.fitsBed && !placement.hitsKeepOut) {
      itemPlateIndex = placement.plateIndex;
      const plateOffsetX = itemPlateIndex * (bedW + 40);
      const bedCenterX = bedW * 0.5 + placement.offsetMm[0];
      const bedCenterY = bedD * 0.5 + placement.offsetMm[1];
      tx = plateOffsetX + bedCenterX - (minX + maxX) * 0.5;
      ty = bedCenterY - (minY + maxY) * 0.5;
    } else {
      // Shelf-row pack avoiding printer keep-out zones
      let guard = 0;
      for (;;) {
        if (cursorX + w > bedW - 12 && cursorX > 16) {
          cursorX = 16;
          cursorY += rowDepth + gap;
          rowDepth = 0;
        }
        if (cursorY + d > bedD - 12 && (cursorY > 16 || cursorX > 16)) {
          plateIndex++;
          cursorX = 16;
          cursorY = 16;
          rowDepth = 0;
        }
        if (
          excludeZones.length === 0 ||
          !rectHitsZones(cursorX, cursorY, cursorX + w, cursorY + d, excludeZones) ||
          guard++ > 64
        ) {
          break;
        }
        let nextX = cursorX;
        for (const z of excludeZones) {
          const zx1 = Math.max(z[0], z[2]);
          const zy0 = Math.min(z[1], z[3]);
          const zy1 = Math.max(z[1], z[3]);
          if (cursorY < zy1 && cursorY + d > zy0) nextX = Math.max(nextX, zx1 + gap);
        }
        cursorX = nextX > cursorX ? nextX : cursorX + gap;
      }
      itemPlateIndex = plateIndex;
      const plateOffsetX = itemPlateIndex * (bedW + 40);
      tx = plateOffsetX + cursorX - minX;
      ty = cursorY - minY;
      cursorX += w + gap;
      rowDepth = Math.max(rowDepth, d);
    }
    const tz = -minZ;

    placed.push({
      objectId: nextObjId++,
      name: inst.name,
      colorHex: inst.colorHex,
      extruderIndex: extruder,
      plateIndex: itemPlateIndex,
      vertices,
      triangles,
      walls: part.printSettings.walls,
      infill: part.printSettings.infill,
      layerHeightMm: part.printSettings.layerHeightMm,
      supports: placement ? placement.needsSupport || part.printSettings.supports : part.printSettings.supports,
      tx: Number(tx.toFixed(3)),
      ty: Number(ty.toFixed(3)),
      tz: Number(tz.toFixed(3)),
    });
  }

  // Unique colors list for <basematerials> and <m:colorgroup>
  const uniqueColors = Array.from(colorToExtruder.entries()).sort((a, b) => a[1] - b[1]);

  const baseMaterialsXml = uniqueColors
    .map(([hex, idx]) => {
      const label = colorToLabel.get(hex) || `Filament ${idx}`;
      return `        <base name="${escapeXml(label)}" displaycolor="${hexToRgba3mf(hex)}" />`;
    })
    .join("\n");

  const colorGroupXml = uniqueColors
    .map(([hex]) => `        <m:color color="${hexToRgba3mf(hex)}" />`)
    .join("\n");

  const objectsXml = placed
    .map((obj) => {
      const vertsXml: string[] = [];
      for (let i = 0; i < obj.vertices.length; i += 3) {
        vertsXml.push(
          `          <vertex x="${obj.vertices[i].toFixed(4)}" y="${obj.vertices[i + 1].toFixed(4)}" z="${obj.vertices[i + 2].toFixed(4)}" />`,
        );
      }
      const trisXml: string[] = [];
      for (let i = 0; i < obj.triangles.length; i += 3) {
        trisXml.push(
          `          <triangle v1="${obj.triangles[i]}" v2="${obj.triangles[i + 1]}" v3="${obj.triangles[i + 2]}" />`,
        );
      }
      const pindex = obj.extruderIndex - 1;
      return `      <object id="${obj.objectId}" name="${escapeXml(obj.name)}" type="model" pid="1" pindex="${pindex}">
        <metadatagroup>
          <metadata name="cura:extruder_nr">${pindex}</metadata>
          <metadata name="cura:wall_line_count">${obj.walls}</metadata>
          <metadata name="cura:infill_sparse_density">${obj.infill}</metadata>
          <metadata name="cura:support_enable">${obj.supports ? "True" : "False"}</metadata>
        </metadatagroup>
        <mesh>
          <vertices>
${vertsXml.join("\n")}
          </vertices>
          <triangles>
${trisXml.join("\n")}
          </triangles>
        </mesh>
      </object>`;
    })
    .join("\n");

  const buildItemsXml = placed
    .map(
      (obj) =>
        `    <item objectid="${obj.objectId}" transform="1 0 0 0 1 0 0 0 1 ${obj.tx} ${obj.ty} ${obj.tz}" />`,
    )
    .join("\n");

  const modelXml = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xml:lang="en-US"
  xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"
  xmlns:m="http://schemas.microsoft.com/3dmanufacturing/material/2015/02"
  xmlns:cura="http://software.ultimaker.com/xml/cura/3mf/2015/10">
  <metadata name="Title">${escapeXml(projectTitle)}</metadata>
  <metadata name="Application">open3dbuilds</metadata>
  <metadata name="Description">Multi-slicer 3MF package (Bambu/Orca/Prusa/Cura) — Bed ${bedW}x${bedD}mm</metadata>
  <resources>
    <basematerials id="1">
${baseMaterialsXml}
    </basematerials>
    <m:colorgroup id="999">
${colorGroupXml}
    </m:colorgroup>
${objectsXml}
  </resources>
  <build>
${buildItemsXml}
  </build>
</model>`;

  // Bambu Studio / OrcaSlicer Metadata/model_settings.config
  const bambuObjectsXml = placed
    .map(
      (obj) => `  <object id="${obj.objectId}">
    <metadata key="name" value="${escapeXml(obj.name)}" />
    <metadata key="extruder" value="${obj.extruderIndex}" />
    <metadata key="wall_loops" value="${obj.walls}" />
    <metadata key="sparse_infill_density" value="${obj.infill}%" />${
      obj.infill >= 100 ? `\n    <metadata key="sparse_infill_pattern" value="zig-zag" />` : ""
    }
    <metadata key="layer_height" value="${obj.layerHeightMm}" />
    <metadata key="enable_support" value="${obj.supports ? "1" : "0"}" />
  </object>`,
    )
    .join("\n");

  const plateCount = Math.max(1, ...placed.map((p) => p.plateIndex + 1));
  const platesXml = Array.from({ length: plateCount }, (_, pi) => {
    const plateObjs = placed.filter((p) => p.plateIndex === pi);
    const instancesXml = plateObjs
      .map(
        (obj) =>
          `    <model_instance>\n      <metadata key="object_id" value="${obj.objectId}" />\n      <metadata key="instance_id" value="0" />\n    </model_instance>`,
      )
      .join("\n");
    return `  <plate>
    <metadata key="plater_id" value="${pi + 1}" />
    <metadata key="plater_name" value="${escapeXml(options?.printerName ?? "Plate")} #${pi + 1}" />
${instancesXml}
  </plate>`;
  }).join("\n");

  const bambuSettingsConfig = `<?xml version="1.0" encoding="UTF-8"?>
<config>
${bambuObjectsXml}
${platesXml}
</config>`;

  // PrusaSlicer / SuperSlicer Metadata/Slic3r_PE_model.config
  const prusaObjectsXml = placed
    .map(
      (obj) => `  <object id="${obj.objectId}" instances_count="1">
    <metadata type="object" key="name" value="${escapeXml(obj.name)}" />
    <metadata type="object" key="extruder" value="${obj.extruderIndex}" />
    <metadata type="object" key="perimeters" value="${obj.walls}" />
    <metadata type="object" key="fill_density" value="${obj.infill}%" />${
      obj.infill >= 100 ? `\n    <metadata type="object" key="fill_pattern" value="rectilinear" />` : ""
    }
    <metadata type="object" key="layer_height" value="${obj.layerHeightMm}" />
    <metadata type="object" key="support_material" value="${obj.supports ? "1" : "0"}" />
    <metadata type="object" key="support_material_auto" value="${obj.supports ? "1" : "0"}" />
    <volume firstid="0" lastid="${Math.max(0, obj.triangles.length / 3 - 1)}">
      <metadata type="volume" key="extruder" value="${obj.extruderIndex}" />
    </volume>
  </object>`,
    )
    .join("\n");

  const prusaSettingsConfig = `<?xml version="1.0" encoding="UTF-8"?>
<config>
${prusaObjectsXml}
</config>`;

  const layerConfigRangesXml = `<?xml version="1.0" encoding="UTF-8"?>
<objects>
${placed
  .map(
    (obj) => `  <object id="${obj.objectId}">
    <range min_z="0.0" max_z="0.4">
      <option opt_key="layer_height">${obj.layerHeightMm}</option>
    </range>
  </object>`,
  )
  .join("\n")}
</objects>`;

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml" />
  <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml" />
  <Default Extension="config" ContentType="text/xml" />
  <Default Extension="xml" ContentType="text/xml" />
</Types>`;

  const relsXml = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel" />
</Relationships>`;

  return zipSync(
    {
      "[Content_Types].xml": strToU8(contentTypesXml),
      "_rels/.rels": strToU8(relsXml),
      "3D/3dmodel.model": strToU8(modelXml),
      "Metadata/model_settings.config": strToU8(bambuSettingsConfig),
      "Metadata/Slic3r_PE_model.config": strToU8(prusaSettingsConfig),
      "Metadata/layer_config_ranges.xml": strToU8(layerConfigRangesXml),
    },
    { level: 6 },
  );
}
