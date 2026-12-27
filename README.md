<div align="center"><a name="readme-top"></a>

<a href="https://open3dbuilds.com"><img src="docs/media/logo.svg" width="104" height="104" alt="open3dbuilds"></a>

# open3dbuilds

### Design 3D-printable CAD from a prompt.

**Open-source, model-agnostic alternative to Claude 3D Builds — AI parametric CAD, 6-DOF physics sandbox, and FDM manufacturing studio in your browser.**<br/>
Real solid geometry from Replicad (OpenCASCADE) + Manifold-3D WebAssembly, tested in MuJoCo,<br/>
checked against 28 real printers, and exported as 3MF, STL, STEP AP242, 1:1 templates or an offline kit.

[![CI](https://github.com/open3dbuilds/open3dbuilds/actions/workflows/ci.yml/badge.svg)](https://github.com/open3dbuilds/open3dbuilds/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-16191d?style=flat)](LICENSE)
[![Next.js 15](https://img.shields.io/badge/Next.js-15-16191d?style=flat&logo=next.js&logoColor=white)](https://nextjs.org)
[![Three.js / R3F](https://img.shields.io/badge/Three.js-R3F-2563eb?style=flat&logo=threedotjs&logoColor=white)](https://threejs.org)
[![Replicad + Manifold-3D](https://img.shields.io/badge/CAD-Replicad_%2B_Manifold--3D-d97757?style=flat)](https://replicad.xyz)
[![MuJoCo WASM](https://img.shields.io/badge/Physics-MuJoCo_WASM-16191d?style=flat)](https://mujoco.org)
[![18 AI Providers](https://img.shields.io/badge/AI_Providers-18_BYOK-2563eb?style=flat)](#2-byok-ai-setup-18-providers)
[![No account](https://img.shields.io/badge/account-not_required-10a122?style=flat)](#1-quick-start)

**[Live demo](https://open3dbuilds.com)** &nbsp;·&nbsp; **[Quick start](#1-quick-start)** &nbsp;·&nbsp; **[BYOK setup](#2-byok-ai-setup-18-providers)** &nbsp;·&nbsp; **[Walkthrough](#3-illustrated-walkthrough)** &nbsp;·&nbsp; **[Architecture](#4-architecture--tech-stack)** &nbsp;·&nbsp; **English** · [简体中文](README.zh-CN.md)

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fopen3dbuilds%2Fopen3dbuilds&project-name=open3dbuilds&repository-name=open3dbuilds)

<br/>

<a href="https://open3dbuilds.com"><img src="docs/media/showcase.webp" width="880" alt="open3dbuilds — 60fps interactive walkthrough: prompt to 3D CAD, Pin-to-Edit, MuJoCo physics, 28 FDM printers, FEA & offline kit.zip"></a>

<sub>[▶ Watch full 60fps WebM with soundtrack (3.1 MB)](docs/media/showcase.webm?raw=true) &nbsp;·&nbsp; Independent open-source project, not affiliated with Anthropic.</sub>

</div>

---

## What this is

Describe a part in a sentence and get a **real parametric solid** — not an uneditable mesh blob, not a
render. Interactive previews and CSG booleans (`add`, `subtract`, `intersect`, 2D polygon extrusions, and
revolved profiles) are evaluated in your browser by **Manifold-3D WebAssembly**, while **Replicad
(OpenCASCADE WASM)** handles STEP import and analytic B-Rep STEP export for custom builds — so every body is
watertight, every dimension is a millimetre, and every export is manufacturable.

Three things make it different from the usual "AI 3D" demo:

**It is real parametric CAD.** Manifold-3D WASM executes live CSG booleans and Replicad (OpenCASCADE WASM)
handles STEP import and analytic B-Rep STEP export (`CYLINDRICAL_SURFACE`, `CONICAL_SURFACE`, `PLANE`).
Parts come out with named faces, crisp edges, a feature timeline, and parameters you can drag. A helical
thread is a real geometric thread, not a cosmetic texture.

**Your key never leaves your device.** There is no account and no server-side storage. You bring an API key
from any of 18 providers, it lives in your browser's local storage, and it is attached to each request as a
header that the server forwards and forgets. Everything that does not need a model — the examples, the
sliders, physics, print checks, every export, every importer — works with **no key at all**.

**It goes all the way to the workbench.** Print checks against 28 real printer beds with their slicer
keep-out zones, a layer-by-layer CoreXY build preview, a nominal FDM stress estimate with anisotropic
Z-interlayer yield, 1:1 printable templates, and a `kit.zip` someone with no internet and no CAD seat can
open and build from.

---

## How it compares

| Capability | **open3dbuilds** | Claude 3D Builds | Text-to-CAD | Sculta |
| --- | :---: | :---: | :---: | :---: |
| **Open source & self-hostable** | **MIT** | Closed | Open | Open |
| **Zero-install browser workbench** | **Yes** (`open3dbuilds.com`) | Yes (web) | CLI / API | Desktop / CLI |
| **Model-agnostic BYOK (18+ providers & Ollama)** | **Yes (browser-only)** | Single vendor | Single vendor | Local / API |
| **No account / no server-side key storage** | **Yes** | Account required | Account / key | Local |
| **Parametric solid & CSG kernel** | **Manifold-3D + OpenCASCADE WASM** | Yes | Yes | Mesh / B-Rep |
| **3D Pin-to-Edit (`[x,y,z]` + face normal)** | **Yes** | Chat only | No | No |
| **Live 6-DOF MuJoCo physics sandbox** | **Yes** | Yes | No | No |
| **28 FDM printers + slicer keep-out zones** | **Yes** | Basic | No | Basic |
| **Direct import (`STL / OBJ / 3MF / STEP / SVG / DXF`)** | **Yes** | Limited | No | Partial |
| **1:1 printable SVG templates & offline `kit.zip`** | **Yes** (`file://` viewer) | No | No | No |
| **Optional Claude Code / Codex Skill & MCP bridge** | **Yes** (`packages/agent-skill`) | No | Skill only | No |

---

## Contents

1. [Quick start](#1-quick-start)
2. [BYOK AI setup (18 providers)](#2-byok-ai-setup-18-providers)
3. [Illustrated walkthrough](#3-illustrated-walkthrough)
4. [Architecture & tech stack](#4-architecture--tech-stack)
5. [Import & export formats](#5-import--export-formats)
6. [Agent skill & MCP server](#6-agent-skill--mcp-server)
7. [Contributing](#7-contributing)
8. [License](#8-license)

---

## 1. Quick start

Node 20+ and pnpm. No database, no API key, no sign-up.

```bash
git clone https://github.com/open3dbuilds/open3dbuilds.git
cd open3dbuilds
pnpm install          # postinstall copies the CAD WASM kernels into public/wasm
pnpm dev              # http://localhost:3000
```

Open it and click any of the four examples. They build immediately — the kernel, the physics engine and
every exporter run entirely on your machine.

```bash
pnpm typecheck        # tsc --noEmit
pnpm build            # copies WASM, then a production Next.js build
pnpm start            # serve the production build
```

Deploying to Vercel works with zero configuration: the app writes nothing to disk, so it is safe on a
read-only serverless filesystem. The one-click button is at the top of this file.

<div align="right"><a href="#readme-top">↑ Back to top</a></div>

---

## 2. BYOK AI setup (18 providers)

<img src="docs/media/api-key-modal.webp" width="760" alt="The API key dialog, with a provider picker, key field, model id and a Test & Save button">

Click **API Key** in the top-right corner, or just type a prompt — anything that needs a model opens this
dialog first, holds your request, and runs it the moment the key tests green.

1. Pick a provider from the list.
2. Paste your API key, and adjust the model id if you want a different one.
3. Press **Test & Save**. open3dbuilds makes one minimal real call to that endpoint and shows you the
   round-trip latency: `Connected · 184 ms`. If the key, base URL or model id is wrong, you see the
   provider's own error instead of a silent failure later.

Nothing is saved until the test passes, and changing the key, base URL, protocol or model id clears the
verified flag so a stale credential can never be trusted.

| Provider | Protocol | Default model |
| :-- | :-- | :-- |
| Anthropic | Anthropic | `claude-sonnet-5-6` |
| OpenAI | OpenAI | `gpt-6.2-sol` |
| Google Gemini | Google | `gemini-4-neon` |
| DeepSeek | OpenAI-compatible | `deepseek-flash` |
| xAI Grok | OpenAI-compatible | `grok-3` |
| Qwen / Bailian | OpenAI-compatible | `qwen-max` |
| Kimi / Moonshot | OpenAI-compatible | `moonshot-v1-auto` |
| Zhipu GLM | OpenAI-compatible | `glm-4-plus` |
| SiliconFlow | OpenAI-compatible | `deepseek-ai/DeepSeek-V4.1-Flash` |
| Groq | OpenAI-compatible | `llama-3.3-70b-versatile` |
| Together AI | OpenAI-compatible | `Qwen/Qwen2.5-Coder-32B-Instruct` |
| OpenRouter | OpenAI-compatible | `anthropic/claude-sonnet-5.6` |
| Vercel AI Gateway | OpenAI-compatible | `anthropic/claude-sonnet-5.6` |
| Ollama | OpenAI-compatible | `qwen2.5-coder:32b`, local, no key |
| LM Studio | OpenAI-compatible | `local-model`, local, no key |
| vLLM / LiteLLM | OpenAI-compatible | `Qwen/Qwen2.5-Coder-32B-Instruct` |
| Custom OpenAI-compatible | OpenAI | `gpt-6.2-sol`, your own base URL |
| Custom Anthropic-compatible | Anthropic | `claude-sonnet-5-6`, your own base URL |

**What stays local.** The key is written to `localStorage` under `open3dbuilds:byok:v2` and sent as a request
header. The server holds it only for the duration of one upstream call. There is no database, no session
cookie, no account table — the auth system was deliberately deleted, not disabled.

**What works with no key at all:** all four examples, every parameter slider, the Limit Guard, pin notes,
measurement, section cuts, the physics sandbox, print checks across 28 printers, the build timeline, the
stress test, every importer, and every export including the offline kit.

<div align="right"><a href="#readme-top">↑ Back to top</a></div>

---

## 3. Illustrated walkthrough

### 3.1 Start from a prompt, a photo, or an example

The landing page is a prompt box and four engineered examples. Type what you want, attach a reference photo
(it is downscaled in your browser before it is ever sent), or open an example and start from working
geometry. Dropping an STL, STEP or SVG straight onto the prompt box opens the importer.

<img src="docs/media/home-screen.webp" width="880" alt="The prompt box with four example cards below it">

### 3.2 Point at the model and say what is wrong

<img src="docs/media/pin-to-edit.webp" width="880" alt="A pin note attached to a face of the phone stand, showing its exact coordinate and surface normal">

**Pin-to-Edit** is the feature worth the trip. Click any surface and type an instruction. The pin captures
the exact hit point in millimetres and the outward face normal — `[24.23, 22.24, 63.01] mm`,
`n [0.00, -0.87, 0.50]` — so "raise this lip 2 mm" refers to a specific face of a specific body, not to a
paragraph of description. Pins stay anchored to the geometry while you orbit, and the model's reply lands
back inside the pin's own popover.

### 3.3 Try it — real physics, not an animation

<img src="docs/media/try-it-desk.webp" width="880" alt="The phone stand in the MuJoCo physics sandbox on a desk">

**Try it** drops the assembly onto an oak desk inside a **MuJoCo WASM (`mj_step`)** rigid-body sandbox with
its real mass and tabletop friction (automatically falling back to a deterministic 6-DOF solver if WASM is
unavailable). Grab parts, lift and toss them, or run scenario checks before printing.

### 3.4 Build it — the bed you actually own

<img src="docs/media/build-it-printers.webp" width="880" alt="Build it mode showing the parts nested on a printer bed with keep-out zones">

Pick from **28 consumer FDM printers** with their true build volumes and slicer keep-out rectangles. Parts
are seated on their largest planar face, nested across plates, and previewed layer by layer with CoreXY
toolhead motion. The build timeline then walks through printing, prep, assembly and finishing.

### 3.5 Stress Test — an honest estimate, labelled as one

<img src="docs/media/stress-test-fea.webp" width="880" alt="Stress test mode with a colormapped part, safety factor and deflection">

Each example declares a real load case. The panel computes a **nominal cantilever** estimate from the
geometry actually built — the span from clamp to load, a section smeared from the body's real material
volume, and the solidity it will print at with those walls and that infill — against PLA's anisotropic
Z-interlayer yield of 33 MPa rather than its 65 MPa XY strength.

It says `Nominal cantilever` on the panel because that is what it is. It is the closed-form check an
engineer sketches first, it moves with every slider, and it is not a solved FEA. Have someone qualified
check any design before it carries a load.

### 3.6 Import anything, export everything

<img src="docs/media/import-export-kit.webp" width="880" alt="An imported STL in the workbench with the export menu open">

Bring in **STL, OBJ, 3MF, STEP, SVG or DXF**. Imported geometry is measured into a **Geometry Feature
Digest** — bounding box, volume, triangle count, watertight status, dominant planar faces and detected bore
diameters — and that digest is attached to the chat, so you can ask for a change to a part you did not
design.

<div align="right"><a href="#readme-top">↑ Back to top</a></div>

---

## 4. Architecture & tech stack

```
Browser main thread            Web Workers                     Edge / serverless
─────────────────────          ────────────────────            ─────────────────────
React 19 + R3F viewport  ◄──►  cad-kernel.worker               /api/chat
Zustand workbench store        ├─ Replicad (OpenCASCADE WASM)  /api/sketch
next/dynamic code-split        ├─ Manifold-3D WASM booleans    /api/cad-author
localStorage BYOK config       ├─ content-addressed DAG cache  /api/vision/*
                               ├─ STEP import                  /api/providers/test
                               └─ parameter Limit Guard fuzz   /api/keys/validate
                               overlap.worker  (interference)  /api/bridge/session
                               printcheck.worker (bed fit)     ── stateless, zero disk
                               mujoco.worker   (6-DOF physics)
```

| Layer | Choice | Why |
| :-- | :-- | :-- |
| Framework | Next.js 15 App Router, React 19, TypeScript 5.8 | Server components for a small landing page, client islands for the workbench |
| Geometry | Manifold-3D + Replicad (OpenCASCADE), both WASM | Fast Manifold WASM booleans for live parametric builds; OpenCASCADE WASM for STEP import and analytic B-Rep STEP export |
| Viewport | three.js + `@react-three/fiber` + `drei` | Studio-grade shading with an adaptive quality governor |
| Physics | MuJoCo WASM (`mj_step`) + fallback | Real 6-DOF rigid-body contact dynamics in WASM, with deterministic fallback |
| State | Zustand 5 | One store, no provider tree, trivially snapshot-able for version history |
| Styling | Tailwind CSS v4 | No runtime, no theme object |
| AI | Vercel AI SDK v5 | One interface over three wire protocols |

**Performance.** The landing page ships **125 kB of First Load JS** and starts zero WebGL contexts. The CAD
kernel, the physics engine, the printer catalog, the showcase geometry and every modal are code-split and
fetched only when something actually needs them.

<div align="right"><a href="#readme-top">↑ Back to top</a></div>

---

## 5. Import & export formats

### Import

| Format | Notes |
| :-- | :-- |
| **STL** (`.stl`) | Binary and ASCII, read as millimetres |
| **OBJ** (`.obj`) | `o` / `g` groups arrive as separate bodies |
| **3MF** (`.3mf`) | Core spec, with the file's own declared unit honoured |
| **STEP / STP** | Real B-Rep via OpenCASCADE in the kernel worker |
| **SVG** (`.svg`) | Closed outlines calibrated to a physical width and extruded, with hole winding |
| **DXF** (`.dxf`) | `LWPOLYLINE` / `POLYLINE` / `LINE` / `CIRCLE` / `ARC`, already in real units |

Every importer runs in your browser. Nothing is uploaded.

### Export

| Format | Target | Details |
| :-- | :-- | :-- |
| **3MF** (`.3mf`) | Bambu Studio · OrcaSlicer · PrusaSlicer · Cura | Multi-plate layout with per-part walls, infill and layer height baked in |
| **Binary STL** (`.stl`) | Any slicer | Watertight mesh in your chosen unit system |
| **Shop ZIP** (`.zip`) | Print farms & machine shops | Deduplicated flattened STL per unique part, plus a bill of materials |
| **STEP AP242** (`.step`) | SolidWorks · Fusion 360 · FreeCAD | Analytic OpenCASCADE B-Rep (`CYLINDRICAL_SURFACE`/`PLANE`) for custom specs; watertight shared-edge faceted AP242 solids for mesh/procedural builds |
| **1:1 template** (`.svg`) | Paper, for marking out | True-scale outlines, hole crosshairs with diameters, part labels, and a 50 mm calibration square |
| **Offline kit** (`-kit.zip`) | Anyone, anywhere | See below |

### The offline kit

`<project>-kit.zip` contains everything needed to make the thing, and needs nothing to open it:

```
index.html                 a self-contained 3D viewer — orbit, zoom, exploded
                           view, part list, assembly steps. Zero dependencies,
                           zero CDN requests, opens from file:// with no server.
files/parts/*.stl          one printable STL per part, flattened to the bed
files/plate-01.3mf         slicer-ready plate with print settings baked in
files/assembly.step        AP242 B-Rep for downstream CAD
files/template-1to1.svg    true-scale marking template
files/make.md              print table, bill of materials, assembly sequence
```

Send it to someone with no account, no CAD licence and no internet, and they can still see the model in 3D
and build it.

<div align="right"><a href="#readme-top">↑ Back to top</a></div>

---

## 6. Agent skill & MCP server

`packages/agent-skill/` lets a coding agent drive a locally running workbench — push geometry into the live
3D viewport, read the pin notes you placed on the model, and answer them. Zero dependencies, Node 18+.

```bash
# As an MCP server
claude mcp add open3dbuilds -- node packages/agent-skill/scripts/mcp-server.mjs

# Or straight from the CLI
node packages/agent-skill/scripts/open3dbuilds-cli.mjs status
SESSION=$(node packages/agent-skill/scripts/open3dbuilds-cli.mjs open --title "Bracket v1")
node packages/agent-skill/scripts/open3dbuilds-cli.mjs push --id "$SESSION" --file spec.json
node packages/agent-skill/scripts/open3dbuilds-cli.mjs notes --id "$SESSION" --open-only
```

The bridge is **localhost-only**: `/api/bridge/session` returns 403 on any non-loopback host unless the
operator explicitly sets `OPEN3DBUILDS_ALLOW_PUBLIC_BRIDGE=1`, sessions live in process memory, and nothing
is written to disk. See [`packages/agent-skill/README.md`](packages/agent-skill/README.md).

<div align="right"><a href="#readme-top">↑ Back to top</a></div>

---

## 7. Contributing

Contributions are warmly welcomed — CAD kernel improvements, new parametric assemblies, printer profiles,
importers, provider adapters.

1. Fork and branch: `git checkout -b feat/your-feature`
2. Develop: `pnpm install && pnpm dev`
3. Verify before opening a PR: `pnpm typecheck && pnpm build`
4. Open a focused pull request with before/after screenshots for anything that changes the viewport or UI.

Read [`ARCHITECTURE.md`](ARCHITECTURE.md) first to understand the module boundaries. Bug reports and feature requests belong in
[Issues](https://github.com/open3dbuilds/open3dbuilds/issues).

### A note on honesty

This project shows engineering numbers — masses, safety factors, deflections, clearances. Every one of them
must be derived from the geometry actually on screen, and anything approximate must say so in the interface
where it appears. A plausible-looking number that is secretly a constant is treated as a bug here, not a
placeholder.

<div align="right"><a href="#readme-top">↑ Back to top</a></div>

---

## 8. License

Released under the **[MIT License](LICENSE)**.

<div align="center">

**[open3dbuilds.com](https://open3dbuilds.com)** &nbsp;·&nbsp;
**[GitHub](https://github.com/open3dbuilds/open3dbuilds)** &nbsp;·&nbsp;
**[Issues](https://github.com/open3dbuilds/open3dbuilds/issues)**

<a href="https://www.star-history.com/?type=date&repos=open3dbuilds%2Fopen3dbuilds">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=open3dbuilds/open3dbuilds&type=date&theme=dark">
    <img src="https://api.star-history.com/svg?repos=open3dbuilds/open3dbuilds&type=date" width="620" alt="open3dbuilds star history">
  </picture>
</a>

</div>

<div align="right"><a href="#readme-top">↑ Back to top</a></div>
