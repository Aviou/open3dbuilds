# Changelog

All notable changes to **open3dbuilds** are documented in this file.

## [1.0.0] - 2026-12-25

### Added
- **Prompt-First Browser CAD Workbench**: Zero-signup, zero-WebGL-on-home landing page (`125 kB` First Load JS) launching straight into an interactive parametric studio.
- **4 Engineered Multi-Part Examples** (0 interference, watertight, ready to print):
  - Adjustable Phone Stand (6 parts, ratcheted detents + USB-C routing)
  - Sculpted Lion Figurine (9 parts, organic SDF + articulated arms)
  - Under-Desk Headphone Hook (5 parts, true helical M14 thumbscrew + through-bore clamp + 3-slot cable comb)
  - Planetary Gear Fidget Bearing (7 parts, true 18/18/54 involute flanks + counter-rotating Willis kinematics)
- **3D Pin-to-Edit**: Click any surface face to attach numbered instructions carrying exact `[x, y, z]` mm coordinates and surface normals directly to the AI agent.
- **28 Real FDM Printer Profiles + Slicer Keep-Out Zones**: Brand-grouped searchable selector (Bambu Lab, Prusa, Creality, Elegoo, Anycubic, Flashforge, Sovol, Qidi) with visual PEI cutter exclusion decals and multi-plate nesting.
- **Limit Guard**: Idle Web Worker parameter boundary fuzzer that validates every slider's `min` and `max` geometry bounds automatically.
- **Part Process Roles (`print` / `buy` / `reference`) + Kinematic Interference Sweep**: Translucent reference bodies, hardware BOM separation, engineering checks, and red overlap volume highlighting across motion poses.
- **Watch-it-Grow Feature Timeline**: Non-jumping step-by-step build scrubber.
- **Try it — MuJoCo WASM Physics Sandbox**: Photorealistic sunlit oak desk studio with multi-body 6-DOF grab/throw physics, hang-load cantilever test, and live gear meshing.
- **Build it & Stress Test**: Layer-by-layer CoreXY print animation, step-by-step assembly choreography, and per-assembly anisotropic FDM stress estimates.
- **Direct CAD & Vector Import**: Lazy-loaded browser parsers for `STL`, `OBJ`, `3MF`, `STEP`, `SVG`, and `DXF` with automatic Geometry Feature Digest injection into chat.
- **Export Suite & Offline `kit.zip`**: Export `3MF`, `STL`, `STEP AP242`, true-scale `1:1` printable SVG/PDF templates (with 50 mm check square), and a self-contained offline `kit.zip` with a zero-network `file://` 3D viewer (`index.html`).
- **Companion Agent Skill & MCP Bridge (`packages/agent-skill/`)**: Zero-dependency `SKILL.md`, Node CLI, and stdio MCP server for Claude Code, Codex, and MCP clients.
- **100% Stateless BYOK**: Support for 18 AI providers + custom OpenAI/Anthropic endpoints stored purely in browser `localStorage`, verified via stateless `/api/providers/test`, plus optional first-party Umami proxy and jsDelivr WASM CDN with local fallback.
