// Shared FAQ copy.
//
// Lives outside `app/layout.tsx` because Next.js only allows a route file to export the
// handful of names it knows about — any other export fails the generated route type check.
// Both the site-wide FAQPage JSON-LD and the comparison page read it from here.

export const FAQ_ITEMS = [
  {
    q: "What is open3dbuilds?",
    a: "open3dbuilds is a free, MIT open-source AI text-to-CAD workbench and browser-based alternative to Claude 3D Builds. Describe a part in plain English or upload a reference photo, get a real parametric solid built in WebAssembly (Replicad/OpenCASCADE + Manifold-3D), test it in MuJoCo physics and across 28 FDM printers, and export STL, 3MF, STEP AP242, 1:1 SVG templates, or an offline kit.zip.",
  },
  {
    q: "How is open3dbuilds different from Claude 3D Builds?",
    a: "open3dbuilds is MIT open source, requires no account, and runs its CAD kernel, physics engine, importers, and exporters locally in your browser via WebAssembly. You can bring your own API key from 18+ providers (Anthropic, OpenAI, Gemini, DeepSeek, OpenRouter, Ollama, and more) or drive it from Claude Code, Codex, and Cursor via MCP. It also supports importing existing STL, OBJ, 3MF, STEP, SVG, and DXF files. open3dbuilds is an independent project not affiliated with or endorsed by Anthropic.",
  },
  {
    q: "Which AI models and coding agents work with open3dbuilds?",
    a: "You can bring your own key from 18+ AI providers (Anthropic Claude, OpenAI, Google Gemini, DeepSeek, xAI Grok, Qwen, Kimi, GLM, Groq, Together, OpenRouter, Ollama, LM Studio, vLLM, or any custom OpenAI/Anthropic-compatible endpoint) with per-role model overrides. Coding agents such as Claude Code, Codex, and Cursor can also drive the workbench over the localhost MCP server and CLI.",
  },
  {
    q: "Does open3dbuilds require an account or upload my designs?",
    a: "No. There is no account, no database, and no cloud upload. Projects, version history, and folders are stored locally in your browser's IndexedDB (with portable .o3d.json backup/restore), API keys stay in your browser's localStorage and are forwarded on a single ephemeral request header, and all examples, sliders, physics, print checks, importers, and exports work with zero API key.",
  },
  {
    q: "What CAD and 3D printing formats can I import and export?",
    a: "Import binary/ASCII STL, OBJ, 3MF, STEP/STP (via OpenCASCADE WASM), SVG, and DXF directly in the browser. Export multi-slicer 3MF (Bambu Studio, OrcaSlicer, PrusaSlicer, Cura with SpoolmanDB filament materials and lay-flat orientation), binary STL, Shop STL ZIP, analytic OpenCASCADE B-Rep STEP AP242, 1:1 true-scale SVG templates, WebCodecs MP4 clips, and offline kit.zip bundles.",
  },
  {
    q: "Is open3dbuilds free for commercial use?",
    a: "Yes. Both open3dbuilds (MIT License) and every 3D model, STL, 3MF, STEP file, or physical product you design with it are completely free to use, modify, print, and sell commercially.",
  },
] as const;
