// Localhost-gated Agent Bridge Inspection & Export Endpoint.
// Gives local coding agents (MCP / CLI) a full closed-loop "push -> look -> check -> export"
// workflow without requiring a browser screenshot hack:
//   - action: "look"   -> 4-view contact sheet + hatched section cut PNGs (base64)
//   - action: "check"  -> watertightness, Z-aware overhang, floating islands, clearance, thin walls, overlap & tipping
//   - action: "export" -> verified binary STL, multi-slicer 3MF, or AP242 STEP (base64 + verification metrics)

import { getSession } from "@/lib/bridge/store";
import { buildCustomAssembly, computeOverallBBox, type ManifoldApi } from "@/lib/kernel/dsl-runtime";
import { analyzePrintCheck } from "@/lib/kernel/print-check";
import { computeLiveOverlapWarnings } from "@/lib/vision/refinement-loop";
import { analyzeStaticTipping } from "@/lib/physics/tip-analysis";
import { render4ViewContactSheetPng, renderHatchedSectionCutPng } from "@/lib/vision/cpu-rasterizer";
import { buildBinaryStl } from "@/lib/kernel/exporters/export-stl";
import { buildMultiSlicer3mf } from "@/lib/kernel/exporters/export-3mf";
import { buildStepAp242 } from "@/lib/kernel/exporters/export-step";
import type { CustomAssemblySpec } from "@/workers/protocol";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1", "0.0.0.0"]);

function isBridgeAllowed(req: Request): boolean {
  if (process.env.OPEN3DBUILDS_ALLOW_PUBLIC_BRIDGE === "1") return true;
  const host = (req.headers.get("host") ?? "").split(":")[0].toLowerCase();
  return LOCAL_HOSTS.has(host) || host.endsWith(".localhost");
}

let cachedManifold: ManifoldApi | null = null;
async function ensureManifold(): Promise<ManifoldApi | null> {
  if (cachedManifold) return cachedManifold;
  try {
    const mod = await import("manifold-3d");
    const wasm = await (mod as unknown as { default: () => Promise<ManifoldApi & { setup?: () => void }> }).default();
    if (typeof wasm.setup === "function") wasm.setup();
    cachedManifold = wasm;
    return cachedManifold;
  } catch {
    return null;
  }
}

export async function POST(req: Request): Promise<Response> {
  if (!isBridgeAllowed(req)) {
    return Response.json(
      { ok: false, error: "The agent bridge only runs on localhost." },
      { status: 403 },
    );
  }

  const body = (await req.json().catch(() => ({}))) as {
    id?: string;
    spec?: CustomAssemblySpec;
    action?: "look" | "check" | "export";
    format?: "stl" | "3mf" | "step";
    sectionAxis?: "x" | "y" | "z";
    sectionMm?: number;
    bedMm?: [number, number];
  };

  let spec: CustomAssemblySpec | null = body.spec ?? null;
  if (!spec && body.id) {
    const session = getSession(body.id);
    if (!session) {
      return Response.json({ ok: false, error: "No such bridge session." }, { status: 404 });
    }
    if (!session.payload) {
      return Response.json({ ok: false, error: "Session has no pushed model yet." }, { status: 400 });
    }
    try {
      spec = JSON.parse(session.payload) as CustomAssemblySpec;
    } catch {
      return Response.json({ ok: false, error: "Session payload is not valid CAD DSL JSON." }, { status: 400 });
    }
  }

  if (!spec || !Array.isArray(spec.primitives)) {
    return Response.json({ ok: false, error: "Provide a session id or valid CAD DSL spec." }, { status: 400 });
  }

  const params: Record<string, number> = { scale: 1 };
  for (const p of spec.params ?? []) {
    params[p.key] = p.value;
  }

  const mApi = await ensureManifold();
  const built = buildCustomAssembly(spec, params, {}, "standard", mApi);
  const overallBbox = computeOverallBBox(built.parts, built.instances);
  const action = body.action ?? "check";

  if (action === "look") {
    const axis = body.sectionAxis ?? "x";
    const midMm =
      axis === "x"
        ? (overallBbox[0] + overallBbox[3]) * 0.5
        : axis === "y"
          ? (overallBbox[1] + overallBbox[4]) * 0.5
          : (overallBbox[2] + overallBbox[5]) * 0.5;
    const sheet = render4ViewContactSheetPng(
      built.parts,
      built.instances,
      overallBbox,
      ["iso", "under", "front", "top"],
      1,
    );
    const section = renderHatchedSectionCutPng(
      built.parts,
      built.instances,
      overallBbox,
      axis,
      typeof body.sectionMm === "number" ? body.sectionMm : Number(midMm.toFixed(1)),
    );
    return Response.json({
      ok: true,
      width: sheet.width,
      height: sheet.height,
      overallBboxMm: [
        Number((overallBbox[3] - overallBbox[0]).toFixed(1)),
        Number((overallBbox[4] - overallBbox[1]).toFixed(1)),
        Number((overallBbox[5] - overallBbox[2]).toFixed(1)),
      ],
      partCount: built.instances.length,
      contactSheetBase64: Buffer.from(sheet.png).toString("base64"),
      sectionCutBase64: Buffer.from(section.png).toString("base64"),
    });
  }

  if (action === "export") {
    const fmt = body.format ?? "3mf";
    const bedMm = body.bedMm ?? [256, 256];
    let bytes: Uint8Array;
    let mime: string;
    if (fmt === "stl") {
      bytes = buildBinaryStl(built.parts, built.instances, { units: "metric" });
      mime = "model/stl";
    } else if (fmt === "step") {
      bytes = buildStepAp242(spec.title || "Agent Build", built.parts, built.instances);
      mime = "application/step";
    } else {
      const printCheck = analyzePrintCheck({
        type: "analyze",
        requestId: "export-check",
        bedMm,
        bedHeightMm: 250,
        platesByColor: false,
        parts: built.parts.map((p) => ({
          bodyId: p.partId,
          partId: p.partId,
          name: p.name,
          colorHex: built.instances.find((i) => i.partId === p.partId)?.colorHex ?? "#c4694b",
          positions: p.positions,
          indices: p.indices,
          bbox: p.bbox,
          process: p.process,
        })),
      });
      bytes = buildMultiSlicer3mf(spec.title || "Agent Build", built.parts, built.instances, {
        bedSizeMm: bedMm,
        placements: printCheck.placements,
      });
      mime = "application/vnd.ms-package.3dmanufacturing-3dmodel+xml";
    }
    return Response.json({
      ok: true,
      format: fmt,
      mime,
      byteLength: bytes.byteLength,
      dataBase64: Buffer.from(bytes).toString("base64"),
    });
  }

  // Default: comprehensive printability, overlap & static stability check
  const printCheck = analyzePrintCheck({
    type: "analyze",
    requestId: "bridge-check",
    bedMm: body.bedMm ?? [256, 256],
    bedHeightMm: 250,
    platesByColor: false,
    parts: built.parts.map((p) => ({
      bodyId: p.partId,
      partId: p.partId,
      name: p.name,
      colorHex: built.instances.find((i) => i.partId === p.partId)?.colorHex ?? "#c4694b",
      positions: p.positions,
      indices: p.indices,
      bbox: p.bbox,
      process: p.process,
    })),
  });
  const overlaps = computeLiveOverlapWarnings(built.parts, built.instances);
  const tipping = analyzeStaticTipping(built.parts, built.instances);

  return Response.json({
    ok: true,
    overallWatertight: printCheck.overallWatertight,
    plateCount: printCheck.plateCount,
    overallBboxMm: [
      Number((overallBbox[3] - overallBbox[0]).toFixed(1)),
      Number((overallBbox[4] - overallBbox[1]).toFixed(1)),
      Number((overallBbox[5] - overallBbox[2]).toFixed(1)),
    ],
    diagnostics: built.diagnostics.map((d) => `[${d.severity}] ${d.message}`),
    printWarnings: printCheck.warnings,
    overlaps,
    stability: tipping,
  });
}
