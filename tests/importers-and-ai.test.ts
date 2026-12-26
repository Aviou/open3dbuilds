import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { importSvg, importDxf } from "@/lib/importers/import-vector";
import { computeFeatureDigest } from "@/lib/importers/feature-digest";
import { buildFacesMetaFromMesh } from "@/lib/kernel/topo-naming";
import { computeBBox, processNormalsAndCrispEdges } from "@/lib/kernel/normals-and-edges";
import { toAiImagePart } from "@/lib/ai/image-part";
import { sanitizeAiError } from "@/lib/ai/error-sanitize";
import {
  buildProviderProbe,
  classifyPrivateIpAddress,
  probeProviderEndpoint,
  supportsCustomTemperature,
  usesMaxCompletionTokens,
  validateProviderBaseUrl,
} from "@/lib/ai/provider-probe";
import { CustomPrimitiveSchema } from "@/lib/ai/schemas";
import { useWorkbenchStore } from "@/stores/useWorkbenchStore";
import {
  classifyPromptIntent,
  computeOverhangWarnings,
  formatConciseDefectSummary,
  scoreRefinementRound,
} from "@/lib/vision/refinement-loop";
import {
  extractCompletePrimitivesFromText,
  filterCompletePrimitives,
} from "@/lib/ai/stream-primitives";
import {
  evaluateDimensionCompliance,
  extractPromptDimensions,
  formatMultiViewPromptContext,
  inferReferenceViewTag,
  mergeDimensionConstraints,
  selectCritiqueViews,
} from "@/lib/vision/view-constraints";
import { buildCustomBuildPlan, formatPrintedFilamentName } from "@/lib/kernel/custom-metadata";
import type { PackedPartMesh } from "@/workers/protocol";

function finalizeRaw(raw: { name: string; positions: Float32Array; indices: Uint32Array }): PackedPartMesh {
  const { faceOf, facesMeta } = buildFacesMetaFromMesh(raw.name, raw.positions, raw.indices);
  const processed = processNormalsAndCrispEdges(raw.positions, raw.indices, { creaseAngleDeg: 30, faceOf });
  const bbox = computeBBox(processed.positions);
  return {
    partId: raw.name,
    name: raw.name,
    contentHash: "test",
    positions: processed.positions,
    normals: processed.normals,
    indices: processed.indices,
    faceOf: processed.faceOf,
    edgeLines: processed.edgeLines,
    facesMeta,
    bbox,
    volumeMm3: processed.volumeMm3,
    massGrams: 10,
    isWatertight: processed.isWatertight,
    isMeshOnly: true,
    engineUsed: "manifold",
    features: [],
    printSettings: { walls: 3, infill: 20, layerHeightMm: 0.2, supports: false },
    process: "print",
  };
}

describe("Vector Importers & Feature Digest", () => {
  it("preserves physical mm units and subdivides A-arc circular holes in SVG", () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="60mm" height="40mm" viewBox="0 0 60 40">
      <path d="M 0 0 H 60 V 40 H 0 Z M 25 20 A 5 5 0 1 0 35 20 A 5 5 0 1 0 25 20 Z" />
    </svg>`;
    const { meshes } = importSvg(svg, "plate-60x40.svg", { widthMm: 80, extrudeThicknessMm: 4 });
    const part = finalizeRaw(meshes[0]);
    const digest = computeFeatureDigest(part, "plate-60x40.svg", "svg", meshes[0].unitsNote);

    assert.equal(part.isWatertight, true);
    assert.ok(Math.abs(digest.boundingBoxMm[0] - 60) < 0.1);
    assert.ok(Math.abs(digest.boundingBoxMm[1] - 40) < 0.1);
    assert.ok(Math.abs(part.volumeMm3 - (60 * 40 - Math.PI * 25) * 4) < 25);
    assert.deepEqual(digest.boreDiametersMm, [10]);
  });

  it("fits circle center accurately for an off-center DXF bore without bogus origin radii", () => {
    const dxf = [
      "0", "SECTION", "2", "ENTITIES",
      "0", "LWPOLYLINE", "70", "1",
      "10", "0", "20", "0",
      "10", "50", "20", "0",
      "10", "50", "20", "30",
      "10", "0", "20", "30",
      "0", "CIRCLE", "10", "15", "20", "10", "40", "4",
      "0", "ENDSEC", "0", "EOF",
    ].join("\n");
    const { meshes } = importDxf(dxf, "plate-50x30.dxf", 5);
    const part = finalizeRaw(meshes[0]);
    const digest = computeFeatureDigest(part, "plate-50x30.dxf", "dxf", meshes[0].unitsNote);

    assert.equal(part.isWatertight, true);
    assert.deepEqual(digest.boundingBoxMm, [50, 30, 5]);
    assert.equal(digest.boreDiametersMm.length, 1);
    assert.ok(Math.abs(digest.boreDiametersMm[0] - 8) < 0.1);
  });
});

describe("AI Image Payloads, Error Sanitization & Custom Metadata", () => {
  it("strips data URL prefixes so AI SDK v5 never triggers undici URL downloads", () => {
    const part = toAiImagePart("data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/");
    assert.equal(part.mediaType, "image/jpeg");
    assert.ok(!part.image.startsWith("data:"));
    assert.throws(() => new URL(part.image));
  });

  it("redacts base64 blobs and server filesystem paths from errors", () => {
    const msg = sanitizeAiError(
      new Error(`Upstream error data:image/png;base64,${"A".repeat(300)} at /var/task/src/app.js:99`),
    );
    assert.ok(!msg.includes("AAAA"));
    assert.ok(!msg.includes("/var/task"));
    assert.ok(msg.includes("[image omitted]"));
  });

  it("derives honest custom BOM and build steps without phone-stand leaks", () => {
    const fakePart = finalizeRaw({
      name: "Custom Cup",
      positions: new Float32Array([0, 0, 0, 10, 0, 0, 0, 10, 0, 0, 0, 10]),
      indices: new Uint32Array([0, 2, 1, 0, 1, 3, 1, 2, 3, 2, 0, 3]),
    });
    const plan = buildCustomBuildPlan(
      "Pen Cup",
      [fakePart],
      [
        {
          bodyId: fakePart.partId,
          partId: fakePart.partId,
          name: "Custom Cup",
          matrix16: new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]),
          colorHex: "#c4694b",
          material: "pla",
          materialLabel: "PLA",
          explodeDir: [0, 0, 20],
        },
      ],
    );
    const json = JSON.stringify(plan).toLowerCase();
    assert.ok(!json.includes("rubber") && !json.includes("usb-c") && !json.includes("hinge"));
    assert.equal(plan.bom.length, 1);
  });

  it("probes new OpenAI GPT/reasoning models with max_completion_tokens, retries 400 dialect mismatches, and falls back to /responses", async () => {
    assert.equal(usesMaxCompletionTokens("gpt-5"), true);
    assert.equal(usesMaxCompletionTokens("gpt-5.2"), true);
    assert.equal(usesMaxCompletionTokens("o3"), true);
    assert.equal(usesMaxCompletionTokens("o4-mini"), true);
    assert.equal(usesMaxCompletionTokens("gpt-4o"), false);
    assert.equal(supportsCustomTemperature("gpt-5"), false);
    assert.equal(supportsCustomTemperature("o3"), false);
    assert.equal(supportsCustomTemperature("gpt-4o"), true);

    // 1. Direct GPT-5 probe immediately uses max_completion_tokens (not max_tokens)
    const gpt5Probe = buildProviderProbe("openai-compatible", "https://api.openai.com/v1", "sk-test", "gpt-5");
    const gpt5Body = JSON.parse(String(gpt5Probe.init.body));
    assert.equal(gpt5Body.max_completion_tokens, 16);
    assert.equal(gpt5Body.max_tokens, undefined);

    // 2. Unfamiliar future GPT model rejects max_tokens -> automatic retry with max_completion_tokens succeeds
    const seenPayloads: Array<Record<string, unknown>> = [];
    const mockFetchRetry = (async (_url: string | URL | Request, init?: RequestInit) => {
      const payload = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      seenPayloads.push(payload);
      if ("max_tokens" in payload) {
        return new Response(
          JSON.stringify({
            error: {
              message: "Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead.",
            },
          }),
          { status: 400 },
        );
      }
      return new Response(JSON.stringify({ id: "ok" }), { status: 200 });
    }) as typeof fetch;

    const retryRes = await probeProviderEndpoint(
      {
        protocol: "openai-compatible",
        baseUrl: "https://api.openai.com/v1",
        apiKey: "sk-test",
        modelId: "gpt-7-preview",
      },
      mockFetchRetry,
    );
    assert.equal(retryRes.ok, true);
    assert.equal(seenPayloads.length, 2);
    assert.equal(seenPayloads[1].max_completion_tokens, 16);

    // 3. Responses-only model rejected by /chat/completions -> automatic /responses retry succeeds
    const seenUrls: string[] = [];
    const mockFetchResponses = (async (url: string | URL | Request) => {
      const u = String(url);
      seenUrls.push(u);
      if (u.endsWith("/chat/completions")) {
        return new Response(
          JSON.stringify({
            error: { message: "This is not a chat model and thus not supported in the v1/chat/completions endpoint. Did you mean to use v1/responses?" },
          }),
          { status: 404 },
        );
      }
      return new Response(JSON.stringify({ id: "resp_ok" }), { status: 200 });
    }) as typeof fetch;

    const respRes = await probeProviderEndpoint(
      {
        protocol: "openai-compatible",
        baseUrl: "https://proxy.example.com/v1",
        apiKey: "sk-test",
        modelId: "gpt-5-pro",
      },
      mockFetchResponses,
    );
    assert.equal(respRes.ok, true);
    assert.ok(seenUrls[seenUrls.length - 1].endsWith("/responses"));
  });

  it("blocks SSRF private/metadata URLs and keeps follow-up critiques in edit mode", () => {
    assert.ok(validateProviderBaseUrl("http://169.254.169.254/latest/meta-data", false));
    assert.ok(validateProviderBaseUrl("https://10.0.0.5/v1", true));
    assert.ok(validateProviderBaseUrl("https://127.0.0.1:8000/v1", true));
    assert.ok(validateProviderBaseUrl("http://api.openai.com/v1", true));
    assert.equal(validateProviderBaseUrl("https://api.openai.com/v1", true), null);
    assert.equal(validateProviderBaseUrl("http://localhost:11434/v1", false), null);

    // Natural user feedback on an open model MUST edit rather than wipe the model
    assert.equal(classifyPromptIntent("The lid is too loose", true), "edit");
    assert.equal(classifyPromptIntent("The hook should hold two headphones", true), "edit");
    assert.equal(classifyPromptIntent("Add 4 mounting holes to the bracket", true), "edit");
    assert.equal(classifyPromptIntent("Start over and create a new desk lamp", true), "new");
    assert.equal(classifyPromptIntent("Build a pen cup", false), "new");
  });

  it("extracts complete streaming primitives incrementally while ignoring incomplete trailing chunks", () => {
    const partialStream = [
      "```json",
      '{"summary":"Working...","customAssembly":{"title":"Mounting \\"Pro\\" Bracket","primitives":[',
      '{"id":"base","name":"Base Plate","kind":"box","operation":"add","size":[60,40,5],"position":[0,0,2.5],"colorHex":"#c4694b"},',
      '{"id":"hole1","name":"Mount Hole","kind":"cylinder","operation":"subtract","size":[5,5,10],"position":[20,10,2.5],"colorHex":"#222222"},',
      '{"id":"rib","name":"Side Rib","kind":"box","size":[4,30', // truncated mid-stream!
    ].join("\n");

    const extracted = extractCompletePrimitivesFromText(partialStream);
    assert.equal(extracted.title, 'Mounting "Pro" Bracket');
    assert.equal(extracted.primitives.length, 2);
    assert.equal(extracted.primitives[0].id, "base");
    assert.equal(extracted.primitives[1].operation, "subtract");

    const filtered = filterCompletePrimitives([
      { id: "ok1", name: "Hub", kind: "cylinder", size: [20, 20, 20], position: [0, 0, 10], colorHex: "#cccccc" },
      { id: "partial", name: "Incomplete" }, // missing kind/position/size/colorHex -> filtered out
    ]);
    assert.equal(filtered.length, 1);
    assert.equal(filtered[0].id, "ok1");
  });

  it("infers multi-view tags, selects matching orthographic critique angles, and enforces 3-view dimension compliance", () => {
    assert.equal(inferReferenceViewTag("bracket_front.png"), "front");
    assert.equal(inferReferenceViewTag("enclosure_top_view.jpg"), "top");
    assert.equal(inferReferenceViewTag("part_side_profile.webp"), "right");
    assert.equal(inferReferenceViewTag("motor_3view_drawing.png"), "three_view");
    assert.equal(inferReferenceViewTag("IMG_4821.jpg"), "auto");

    // 3-view / multi-view references switch contact sheet from default iso/under/front/top to true orthographic iso/front/right/top
    assert.deepEqual(selectCritiqueViews([]), ["iso", "under", "front", "top"]);
    assert.deepEqual(
      selectCritiqueViews([{ view: "front" }, { view: "right" }, { view: "top" }]),
      ["iso", "front", "right", "top"],
    );
    assert.deepEqual(selectCritiqueViews([{ view: "left" }]), ["iso", "front", "left", "top"]);
    assert.deepEqual(selectCritiqueViews([{ view: "three_view" }]), ["iso", "front", "right", "top"]);

    // Prompt dimension parsing + user-lock precedence
    const parsed = extractPromptDimensions("Build an enclosure 85 x 56 x 28 mm matching the 3-view drawing");
    assert.deepEqual(parsed, { xMm: 85, yMm: 56, zMm: 28 });

    const merged = mergeDimensionConstraints({ xMm: 90 }, "85 x 56 x 28 mm");
    assert.ok(merged);
    assert.equal(merged.source, "user_lock");
    assert.equal(merged.xMm, 90);
    assert.equal(merged.yMm, 56);
    assert.equal(merged.zMm, 28);

    // Deterministic 3-view compliance: catches out-of-tolerance drift and passes within tolerance
    const passReport = evaluateDimensionCompliance([90.8, 55.2, 28.4], merged);
    assert.equal(passReport.passed, true);
    assert.equal(passReport.feedbackLines.length, 0);

    const failReport = evaluateDimensionCompliance([112.0, 56.0, 28.0], merged);
    assert.equal(failReport.passed, false);
    assert.equal(failReport.feedbackLines.length, 1);
    assert.ok(failReport.feedbackLines[0].includes("Width (X)"));

    const ctx = formatMultiViewPromptContext(
      [
        { name: "front.png", view: "front" },
        { name: "top.png", view: "top" },
      ],
      merged,
    );
    assert.ok(ctx.includes("Orthographic Reconciliation Rule"));
    assert.ok(ctx.includes("Width X = 90 mm"));
  });

  it("maps printed material appearances to honest FDM filaments, excludes reference placeholders, and scores refinement rollback cleanly", () => {
    assert.equal(formatPrintedFilamentName("aluminum"), "Silver Silk PLA Filament");
    assert.equal(formatPrintedFilamentName("acrylic"), "Translucent PETG Filament");
    assert.equal(formatPrintedFilamentName("pla"), "PLA Filament");

    const printed = finalizeRaw({
      name: "Drill Bit",
      positions: new Float32Array([0, 0, 0, 10, 0, 0, 0, 10, 0, 0, 0, 10]),
      indices: new Uint32Array([0, 2, 1, 0, 1, 3, 1, 2, 3, 2, 0, 3]),
    });
    const refPart = {
      ...finalizeRaw({
        name: "Solder Spool (Reference)",
        positions: new Float32Array([0, 0, 0, 30, 0, 0, 0, 30, 0, 0, 0, 30]),
        indices: new Uint32Array([0, 2, 1, 0, 1, 3, 1, 2, 3, 2, 0, 3]),
      }),
      process: "reference" as const,
    };
    const plan = buildCustomBuildPlan(
      "Solder Stand",
      [printed, refPart],
      [
        {
          bodyId: "drill",
          partId: printed.partId,
          name: "Drill Bit",
          matrix16: new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]),
          colorHex: "#b0b8c0",
          material: "aluminum",
          materialLabel: "Silver Silk PLA",
          explodeDir: [0, 0, 20],
        },
        {
          bodyId: "spool",
          partId: refPart.partId,
          name: "Solder Spool (Reference)",
          matrix16: new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]),
          colorHex: "#888888",
          material: "aluminum",
          materialLabel: "Reference context",
          explodeDir: [0, 0, 20],
        },
      ],
    );
    assert.equal(plan.bom.length, 1);
    assert.equal(plan.bom[0].name, "Silver Silk PLA Filament");
    assert.ok(!JSON.stringify(plan).includes("ALUMINUM Filament"));
    assert.ok(plan.buildSteps[0].title.includes("1 Piece"));

    const goodScore = scoreRefinementRound({
      verdict: "PASS",
      scores: { proportionAndSilhouette: 4, structuralIntegrity: 5, manufacturability: 5, industrialCraft: 4 },
      defects: [],
    });
    const regressedScore = scoreRefinementRound(
      {
        verdict: "REVISE",
        scores: { proportionAndSilhouette: 2, structuralIntegrity: 3, manufacturability: 4, industrialCraft: 2 },
        defects: [
          {
            severity: "critical",
            category: "missing_feature",
            viewObservedIn: "front",
            description: "Windmill vanes collapsed into a solid block at [12.5, -40.0, 45.2] mm",
            actionableFix: "Restore 4 perforated vanes",
          },
        ],
      },
      { kernelErrorCount: 1 },
    );
    assert.ok(goodScore > regressedScore);

    const concise = formatConciseDefectSummary([
      {
        severity: "critical",
        category: "missing_feature",
        viewObservedIn: "front",
        description: "Windmill vanes collapsed at [12.5, -40.0, 45.2] mm (x=12.5, y=-40)",
        actionableFix: "Restore vanes",
      },
    ]);
    assert.ok(!concise.includes("[12.5"));
    assert.ok(concise.includes("Windmill vanes collapsed"));
  });

  it("handles formula-only primitives, IPv6 SSRF bypasses, AI param updates vs user slider preservation, and real overhang detection", () => {
    // 1. Formula-only primitive without numeric position/size/colorHex must parse cleanly
    const formulaOnly = CustomPrimitiveSchema.parse({
      id: "wall",
      name: "Parametric Wall",
      kind: "box",
      positionExpr: ["0", "0", "height / 2"],
      sizeExpr: ["width", "wallT", "height"],
    });
    assert.deepEqual(formulaOnly.position, [0, 0, 0]);
    assert.deepEqual(formulaOnly.size, [20, 20, 20]);
    assert.ok(formulaOnly.colorHex.startsWith("#"));

    // 2. IPv6 mapped / loopback / ULA / link-local & numeric IPv4 bypasses must be blocked in production
    assert.ok(validateProviderBaseUrl("https://[::ffff:127.0.0.1]/v1", true));
    assert.ok(validateProviderBaseUrl("https://[::ffff:7f00:1]/v1", true));
    assert.ok(validateProviderBaseUrl("https://[::1]/v1", true));
    assert.ok(validateProviderBaseUrl("https://[fc00::1]/v1", true));
    assert.ok(validateProviderBaseUrl("https://[fe80::1]/v1", true));
    assert.ok(validateProviderBaseUrl("https://2130706433/v1", true));
    assert.ok(classifyPrivateIpAddress("::ffff:10.0.0.5"));
    assert.equal(classifyPrivateIpAddress("8.8.8.8"), null);

    // 3. AI updating a parameter default (100 -> 150) takes effect even with preserveVersions=true,
    //    while a DIFFERENT parameter explicitly dragged by the user via setParam is preserved!
    const store = useWorkbenchStore.getState();
    store.setCustomAssembly({
      id: "param-edit-test",
      title: "Bracket",
      description: "Test",
      params: [
        { key: "width", label: "Width", value: 100, min: 40, max: 200, step: 5, unit: "mm" },
        { key: "wall", label: "Wall", value: 3, min: 2, max: 10, step: 0.5, unit: "mm" },
      ],
      primitives: [{ id: "b", name: "Base", kind: "box", position: [0, 0, 5], size: [100, 40, 10], colorHex: "#cccccc" }],
    });
    // User drags ONLY `wall` slider to 5 (never touches `width`)
    useWorkbenchStore.getState().setParam("wall", 5);
    // AI edits `width` from 100 -> 150 (leaves `wall` default at 3)
    useWorkbenchStore.getState().setCustomAssembly(
      {
        id: "param-edit-test",
        title: "Bracket",
        description: "Test",
        params: [
          { key: "width", label: "Width", value: 150, min: 40, max: 200, step: 5, unit: "mm" },
          { key: "wall", label: "Wall", value: 3, min: 2, max: 10, step: 0.5, unit: "mm" },
        ],
        primitives: [{ id: "b", name: "Base", kind: "box", position: [0, 0, 5], size: [150, 40, 10], colorHex: "#cccccc" }],
      },
      { preserveVersions: true },
    );
    assert.equal(useWorkbenchStore.getState().params.width, 150);
    assert.equal(useWorkbenchStore.getState().params.wall, 5);

    // 4. Real overhang warnings detect downward-facing faces elevated above the print bed
    const elevatedShelf = finalizeRaw({
      name: "Overhang Shelf",
      positions: new Float32Array([
        0, 0, 20, 30, 0, 20, 30, 30, 20, 0, 30, 20,
        0, 0, 25, 30, 0, 25, 30, 30, 25, 0, 30, 25,
      ]),
      indices: new Uint32Array([
        0, 2, 1, 0, 3, 2, // bottom at z=20 (normal -Z) -> 900 mm² overhang!
        4, 5, 6, 4, 6, 7,
      ]),
    });
    const baseFoot = finalizeRaw({
      name: "Overhang Shelf",
      positions: new Float32Array([
        0, 0, 0, 10, 0, 0, 0, 10, 0, 0, 0, 20,
        0, 0, 20, 30, 0, 20, 30, 30, 20, 0, 30, 20,
      ]),
      indices: new Uint32Array([
        0, 2, 1,
        4, 6, 5, 4, 7, 6, // 900 mm² horizontal overhang at z=20 above bed z=0
      ]),
    });
    const warnings = computeOverhangWarnings(
      [baseFoot],
      [
        {
          bodyId: "shelf",
          partId: baseFoot.partId,
          name: "Overhang Shelf",
          matrix16: new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]),
          colorHex: "#cccccc",
          material: "pla",
          materialLabel: "PLA",
          explodeDir: [0, 0, 10],
        },
      ],
    );
    assert.ok(elevatedShelf.partId.length > 0);
    assert.equal(warnings.length, 1);
    assert.ok(warnings[0].includes("900 mm²"));
  });
});
