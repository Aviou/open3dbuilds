# Contributing to open3dbuilds

Thank you for your interest in contributing to **open3dbuilds**! Whether you want to add a 3D printer profile, improve a CAD kernel builder, tune physics or rendering, or report a bug, contributions are welcome.

## Development Setup

```bash
git clone https://github.com/open3dbuilds/open3dbuilds.git
cd open3dbuilds
pnpm install
pnpm dev
```

Open [http://localhost:3000](http://localhost:3000). All 4 curated examples, sliders, physics, print checks, importers, and exporters work immediately without an API key.

## Good First Contributions

### 1. Add a 3D Printer Profile
Printer definitions live in `src/lib/printers/catalog.ts`. Each entry specifies:
- `id`, `brand`, `model`
- `bed: [x, y, z]` (official usable build volume in mm)
- `exclude?: [x0, y0, x1, y1][]` (optional slicer keep-out rectangles, such as cutter zones)
- `nozzleDefault: 0.4`

Please link the manufacturer's official spec page in your PR description.

### 2. Add a Curated Multi-Part Example
1. Author the procedural parametric solid builder in `src/lib/kernel/dsl-runtime.ts` (watertight meshes, explicit clearances, zero unintended interference).
2. Register full assembly metadata in `src/lib/kernel/showcase-assemblies.ts` and lightweight card metadata in `src/lib/kernel/showcase-cards.ts`.
3. Add motion-sweep pose math in `src/lib/kernel/assembly-motion.ts` and a 720×540 WebP preview in `public/examples/`.

### 3. Importers, Exporters & Agent Skill
- Importers (`src/lib/importers/`) and exporters (`src/lib/kernel/exporters/`) must stay **dynamically imported** so the `/` landing route remains fast (`< 135 KB` First Load JS).
- Companion coding-agent tools live in `packages/agent-skill/` and stay zero-dependency (Node 18+).

## Architecture Rules

- **Zero server-side state**: Never persist user API keys or project data on server disk so single-click serverless deployments work out of the box.
- **No main-thread stalls**: Keep geometry tessellation, Limit Guard fuzzing, and overlap sweeps inside Web Workers (`src/workers/`).
- **Verify before PR**:

```bash
pnpm typecheck
pnpm build
```

## License

By contributing, you agree that your contributions will be licensed under the [MIT License](LICENSE).
