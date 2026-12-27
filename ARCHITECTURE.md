# open3dbuilds — Technical Architecture & Engineering Specification

> Open-source, BYOK (Bring Your Own Key) parametric 3D CAD & manufacturing workbench built with **Next.js (App Router)**, **React**, **TypeScript**, **Three.js / React Three Fiber**, **Replicad (OpenCASCADE.js) + Manifold-3D**, **MuJoCo WASM**, and **Vercel AI SDK v5**.

---

## 1. Product Vision & Core Capabilities

`open3dbuilds` turns natural-language prompts and optional reference images into **watertight, 3D-printable, mechanically verified multi-part assemblies** directly in the browser:

1. **Multi-Model BYOK AI Studio (Vercel AI SDK v5 + Event-Driven Orchestrator)**
   - Supports **Anthropic, OpenAI, Google Gemini, OpenRouter, and custom OpenAI-compatible endpoints (DeepSeek, Ollama, vLLM)** via zero-storage BYOK headers (`localStorage` client-side only; never logged or persisted on the server).
   - Heterogeneous role routing: Fast model (`Sketcher`, `<2.5s` coarse silhouette) + Strong coding/reasoning model (`CAD Author`) + Frontier vision model (`Vision Critic`, structured 4-view + hatched section-cut visual self-critique, max 3 rounds) + `Physics / Build Planner`.
   - **Non-blocking engineering questionnaire**: starts building immediately with sensible Best-Guess defaults while presenting optional clarifying questions in parallel; answers hot-inject into the next refinement pass.
   - **Direct image passthrough & visual refinement loop**: reference photos / orthographic sketches / fit-target photos are analyzed into a structured `DesignBlueprint` (flat logos route through SVG vectorization, never hand-guessed coordinates) and passed directly to both Author and Vision Critic.
   - **Spatial 3D Annotations ("Change" tool)** & **Live Agent Viewport Cursor ("Following Agent")** with instant user-drag handoff.

2. **Hybrid Dual-Kernel Parametric CAD Engine (Web Worker)**
   - **Analytic B-Rep Track (`replicad` + `replicad-opencascadejs`)**: sketches, extrude, revolve, loft, sweep, fillets/chamfers, shell, exact analytic surface normals, explicit topology edges, and native **STEP** export.
   - **Implicit SDF & Robust Mesh Track (`manifold-3d`)**: `Manifold.levelSet` organic sculpting & TPMS lattices (gyroid), guaranteed watertight booleans, and automatic fallback when analytic B-Rep booleans fail.
   - **8 Core Kernel Optimizations**:
     1. Analytic normals + **25° crease-angle vertex splitting** + angle-weighted vertex normals + explicit topological edge polylines (`normals-and-edges.ts`).
     2. Persistent topological naming (feature lineage + geometric fingerprint fallback) + **4-level content-addressed DAG/LRU cache** (256 MB LRU + face-level hash reuse).
     3. Lazy-loaded WASM modules from `public/wasm/*.wasm` (`WebAssembly.compileStreaming`) + adaptive Worker pool.
     4. Hard-timeout Worker supervisor (`worker.terminate()` hot restart on WASM trap/OOM) + actionable LLM error translator with exact `[x, y, z] mm` coordinates.
     5. Dual-tier LOD mesh compression (`preview.mesh` `<150 KB` delta+gzip; `design.mesh` via `meshoptimizer`) + zero-copy `Transferable` `ArrayBuffer` worker protocol.
     6. Native FDM printability analyzer (`print-check.worker.ts`): 2D ray-column watertightness check, 60° overhang & 2 mm ledge detection, 24-direction 50 mm bridge exemption, optimal flat print-bed orientation scoring, and 2D multi-plate shelf-row nesting.
     7. Skewed `120×120` ray-grid static & 14-pose kinematic sweep interference detection (`overlap.worker.ts`).
     8. Zero-GPU pure CPU **2×SSAA multi-view rasterizer** (`cpu-rasterizer.ts`): `1280×960` 4-view contact sheet (`iso`, `under`, `front`, `top`), odd-even stencil hatched `±45°` section cuts, dark-material anti-crush lift, adaptive inverted CAD edges, native `fflate` PNG output (`150–400 ms`, works in both browser and Node CI).

3. **Photo-Real Visual Craft & Swappable CC0 Asset Pipeline**
   - **Studio Softbox IBL (`512×256 HalfFloat`, 6 mips)**: 5 color-temperature softboxes + **3 negative-fill black flags** (absorbing 80–86% light) for crisp studio reflections on plastics, metals, and ceramics.
   - **Toksvig normal-derivative chamfer AA** + **0.2 mm FDM layer-line procedural GLSL** (`fwidth`-antialiased ridges + 3D cell noise) + **hue-preserving S-curve ACES-like tone mapping**.
   - **3-Pass self-clearing stencil section cap** (`Back IncrementWrap → Front DecrementWrap → Cap NotEqual/Zero`) with `centroid varying` clipping and alternating `±45°` cross-hatch shader per solid.
   - **`Try it` Interactive Physics Sandbox (`mujoco-js`, Apache-2.0)**: real-time rigid-body / joint simulation (PLA density `0.00124 g/mm³`), mouse-ray soft weld dragging, procedural contact audio (`AudioWorklet`), desk-room stage with **CC0 1.0 ambientCG PBR surfaces** (`Wood049`, `Wood062`, `WoodFloor034`, `Plaster001`), **Poly Haven CC0 HDRI skies**, window-gobo dappled sunlight, analytical room-corner AO, and **zero-code drop-in `PropAssetResolver`** (`public/assets/props/manifest.json` + gitignored `public/assets/local-overrides/`) with high-craft multi-material procedural fallbacks.
   - **`Build it` Manufacturing & Assembly Studio**:
     - Procedural finger-jointed wood frame + SDF self-healing dark-green cutting mat (`fwidth` dual-frequency markings).
     - Dynamically scaled procedural CoreXY FDM 3D printer (2020 extrusions with camera-facing post fade, textured PEI spring-steel bed + purge line, brass nozzle + 5-fin heatsink + spinning 9-blade fan, rotating 6-spoke spool + cubic Bezier PTFE tube).
     - 4-stage FDM printing animation (perimeter → infill → slice-guided head motion with 3D parallax infill cross-section & growing support pillars → collision-free parabolic delivery onto cutting mat).
     - Automated glue-bottle choreography (24-direction 4-cone unoccluded approach search + 70 instanced glue beads) & 7-DOF cascaded exponential-damping camera with user-drag yield.
     - 4 client-side manufacturing exports: **3MF** (multi-slicer compatible: Bambu/Orca, PrusaSlicer, Cura), **STL**, **STL Shop ZIP** (deduplicated & flattened), and **STEP**.

4. **Industrial Workbench UI & Ergonomics**
   - Warm minimalist light palette (`#faf9f5` canvas, `#ffffff` floating capsules, `1px` hairline borders, `#2563eb` CAD accent, `#dde9f6` blueprint manual-edit tint, `#d97757` Following Agent highlight, `tabular-nums` engineering dimensions).
   - 4 top workspace modes: **Editor**, **Try it**, **Build it**, **Stress Test (FDM FEA)**.
   - Full toolbar & drawers: `Parts` feature tree (visibility, isolate, suppression, live parameter sliders), `Explode`, `Section` (`X/Y/Z` + flip), `X-Ray`, `Measure` (priority snap: `center > cut > corner > edge`), `Edit by hand`, `Change` spatial sketch/pin, `Versions` history + semantic parameter diff ("only reprint changed parts"), `Settings` (5 CAD navigation presets: Default, Onshape, SolidWorks, NX, CATIA + 30 keyboard shortcuts + BYOK model router config).

---

## 2. Repository Structure (Next.js App Router + pnpm)

```text
open3dbuilds/
├── package.json
├── next.config.ts                     # COOP/COEP headers + public/wasm static serving
├── scripts/
│   └── fetch-cc0-assets.mjs           # Downloads verified CC0 1.0 ambientCG / Poly Haven textures & optional props
├── public/
│   ├── wasm/                          # Lazy-loaded WASM binaries (replicad, manifold, meshopt, mujoco)
│   └── assets/
│       ├── surfaces/                  # CC0 1.0 PBR wood/floor/plaster textures
│       ├── hdri/                      # CC0 1.0 HDRI skies
│       ├── props/                     # Drop-in .glb desk props + manifest.json (hot-swappable)
│       └── local-overrides/           # Gitignored local custom asset override directory
├── docs/specs/                        # Detailed subsystem specifications (01..07)
└── src/
    ├── app/
    │   ├── layout.tsx
    │   ├── page.tsx                   # Split workbench: Left AI chat + Right 3D studio
    │   └── api/
    │       ├── chat/route.ts          # Orchestrator streaming endpoint (Vercel AI SDK v5)
    │       ├── sketch/route.ts        # Fast <2.5s coarse silhouette generator
    │       ├── cad-author/route.ts    # Parametric CAD coding & refinement loop
    │       ├── vision/
    │       │   ├── analyze-ref/route.ts   # Reference photo -> DesignBlueprint JSON
    │       │   └── critique/route.ts      # 4-view + section PNG -> VisionCritique JSON
    │       └── keys/validate/route.ts # Zero-storage BYOK connectivity check
    ├── components/
    │   ├── viewport/                  # CadCanvas, CrispEdgesLayer, SectionStencilCap, Explode, Measure, PrintBedView, AgentCursorOverlay
    │   ├── studio/                    # TopModeBar, PartsTreeDrawer, ChatSidebar, ByokSettingsModal, SettingsModal, ExportMenu, VersionHistoryDrawer
    │   ├── scenes/                    # StudioSoftboxIBL, CuttingMatBench, FdmPrinterStation, DeskRoomStage, GlueChoreographer
    │   └── simulation/                # TryItSandbox (MuJoCo), BuildItStudio, StressTestPanel
    ├── lib/
    │   ├── ai/                        # model-router.ts, orchestrator.ts, prompts/, schemas.ts
    │   ├── kernel/                    # dsl-runtime.ts, dag-cache.ts, topo-naming.ts, normals-and-edges.ts, mesh-codec.ts, error-translator.ts, exporters/, checks/, spec-examples/
    │   ├── vision/                    # cpu-rasterizer.ts, offscreen-capture.ts, refinement-loop.ts
    │   ├── assets/                    # PropAssetResolver.ts, procedural-props.ts, materials.ts (Toksvig AA + 0.2mm FDM GLSL)
    │   └── vfs/                       # project-store.ts (version snapshots + semantic AST param diff)
    ├── workers/
    │   ├── protocol.ts                # Zero-copy Transferable contract
    │   ├── cad-kernel.worker.ts       # Replicad + Manifold hybrid engine + crash supervisor
    │   ├── print-check.worker.ts      # Watertight / 60° overhang / 50mm bridge / optimal bed placement
    │   ├── overlap.worker.ts          # 120×120 skewed static + 14-pose kinematic interference check
    │   ├── mesh-pack.worker.ts        # meshoptimizer LOD & delta-gzip preview packing
    │   └── mujoco.worker.ts           # Fixed-timestep MuJoCo WASM physics simulation
    └── stores/
        └── useWorkbenchStore.ts       # Zustand global state
```

---

## 3. Phased Delivery Roadmap & Acceptance Criteria

### Phase 1 — Next.js Workbench Shell, Studio Visual Craft & Hybrid CAD Kernel (MVP Foundation)
- Scaffold Next.js App Router + React + TypeScript + Tailwind + Zustand + `@react-three/fiber` + `@react-three/drei` with `pnpm`.
- Implement **StudioSoftboxIBL** (5 softboxes + 3 negative-fill flags), **Toksvig chamfer AA**, **0.2 mm FDM layer-line GLSL**, **3-pass stencil `±45°` hatched section cap**, **X-Ray**, **Explode**, **Measure snapping**, and **Crisp CAD topological edges**.
- Implement `cad-kernel.worker.ts` (Replicad + Manifold-3D + `normals-and-edges.ts` 25° crease split + L1/L3 DAG cache + crash-restart supervisor + zero-copy `Transferable` transfer) with 2 built-in showcase parametric assemblies (e.g., Adjustable Phone Stand + Desk Figurine) runnable immediately without an API key.
- Implement full Editor UI (`TopModeBar`, `PartsTreeDrawer`, `Versions` diff, `Settings` with 5 CAD presets & shortcuts, `Download` menu exporting real **STL**, **STL ZIP**, **3MF**, and **STEP**).
- **Verify via Playwright headless Chromium (WebGL2 SwiftShader)**: zero console/page errors, crisp 3D canvas render, interactive mode switching, section hatch, explode, and valid binary STL/3MF export.

### Phase 2 — Multi-Model BYOK (Vercel AI SDK v5) & Multimodal Vision Self-Critique Loop
- Implement `ByokSettingsModal` (Anthropic, OpenAI, Gemini, OpenRouter, custom OpenAI-compatible; localStorage-only, header passthrough, zero server logging) and `model-router.ts`.
- Implement `/api/sketch`, `/api/chat`, `/api/cad-author`, `/api/vision/analyze-ref`, and `/api/vision/critique`.
- Implement pure-CPU 2×SSAA `cpu-rasterizer.ts` (`1280×960` 4-view contact sheet + hatched section cut + native PNG encoder) and the `refinement-loop.ts` state machine (deterministic checks → 4-view render → Vision Critic → targeted fix, max 3 rounds).
- Implement `ChatSidebar` with image upload, non-blocking engineering question cards, `Change` spatial 3D annotation pins, and `AgentCursorOverlay` with user-drag handoff.

### Phase 3 — Photo-Real `Build it` Studio & Printability Engine
- Implement `print-check.worker.ts` (watertight check, 60° overhang, 50 mm bridge exemption, optimal print-bed orientation, 2D multi-plate shelf-row nesting) and `overlap.worker.ts` (120×120 skewed ray-grid static + 14-pose kinematic sweep).
- Implement procedural **Wood-Framed Self-Healing Cutting Mat GLSL**, dynamically scaled **CoreXY FDM 3D Printer** (4-stage layer-by-layer printing + parallax infill cross-section + support growth + parabolic part drop), **GlueChoreographer** (24-direction approach + 70 instanced beads), and **7-DOF damped camera**.
- Complete `Build it` right-hand drawer (`Tools`, `What to buy`, `Download ▾`, `How to print`, `Put it together`) synchronized with the bottom timeline scrubber.

### Phase 4 — `Try it` Desk-Room Physics Sandbox & CC0 Swappable Assets
- Implement `DeskRoomStage` with `scripts/fetch-cc0-assets.mjs` (CC0 1.0 ambientCG PBR wood/floor/plaster + Poly Haven HDRI skies), analytical room-corner AO, window-gobo sunlight, optional seasonal lighting toggle, and `PropAssetResolver` (`public/assets/props/manifest.json` + gitignored `public/assets/local-overrides/`) with multi-material procedural fallbacks + contact shadow decals.
- Integrate `mujoco.worker.ts` (`mujoco-js`, Apache-2.0) for interactive rigid-body/joint testing, mouse-ray dragging, and procedural Web Audio `AudioWorklet` contact sound.
- Add `Stress Test` FDM anisotropic strength visualization (`256×1` stress colormap LUT + peak hotspot callouts).

---

## 4. Detailed Subsystem Specifications

See [`docs/specs/`](./docs/specs/) for the full engineering specifications:
- `01-agent-loop-and-prompts.md` — Multi-agent loop, 12 tool JSON schemas, system prompts, TypeScript orchestrator.
- `02-workbench-bridge-and-protocol.md` — Host-workbench bridge contracts, live cursor, hot mesh swap, spatial annotations.
- `03-cad-dsl-and-export.md` — Parametric DSL design, semantic parameter diff, 3MF/STL/ZIP/STEP exporters.
- `04-webgl-physics-fea-build.md` — Stencil hatch shaders, MuJoCo WASM integration, FDM FEA, print-bed nesting & assembly choreography.
- `05-ui-design-system-and-controls.md` — Design tokens, every button/modal/drawer spec, 5 CAD control presets & 30 shortcuts.
- `06-visual-fidelity-and-scene-assets.md` — Studio Softbox IBL, Toksvig AA, 0.2 mm FDM GLSL, procedural printer/cutting mat, CC0 PBR & `PropAssetResolver`.
- `07-kernel-optimizations-and-vision-loop.md` — 8 CAD kernel optimizations, pure-CPU 2×SSAA rasterizer, Vercel AI SDK v5 BYOK router & multimodal vision loop.
