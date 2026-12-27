import type { Metadata } from "next";
import Script from "next/script";
import { Inter, JetBrains_Mono } from "next/font/google";
import { GITHUB_REPO_URL, SITE_URL } from "@/lib/links";
import "./globals.css";

// Self-hosted at build time by next/font — no render-blocking request to a font CDN, and
// `swap` means the first paint never waits on a webfont.
const inter = Inter({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-inter",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-mono",
});

const TITLE = "open3dbuilds — Free Open-Source Alternative to Claude 3D Builds | AI Text-to-CAD";
const DESCRIPTION =
  "Free, MIT open-source alternative to Claude 3D Builds: AI text-to-CAD for 3D printing right in your browser. Bring your own AI key (18+ providers or Ollama), build real OpenCASCADE/Replicad B-Rep solids, test MuJoCo physics & 28 FDM printers, and export STL, 3MF, STEP & offline kits.";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  alternates: { canonical: "/" },
  title: TITLE,
  description: DESCRIPTION,
  applicationName: "open3dbuilds",
  keywords: [
    "Claude 3D Builds alternative",
    "Claude's 3D Builds alternative",
    "open source text-to-CAD",
    "AI text-to-CAD",
    "free AI CAD",
    "parametric CAD",
    "3D printing CAD",
    "browser CAD",
    "open source CAD",
    "Open Maker alternative",
    "STL",
    "3MF",
    "STEP AP242",
    "FDM",
    "Replicad",
    "OpenCASCADE",
    "Manifold-3D",
    "MuJoCo",
    "BYOK AI CAD",
    "MCP 3D CAD",
  ],
  authors: [{ name: "open3dbuilds", url: GITHUB_REPO_URL }],
  creator: "open3dbuilds",
  openGraph: {
    url: SITE_URL,
    siteName: "open3dbuilds",
    type: "website",
    title: TITLE,
    description: DESCRIPTION,
    images: [
      {
        url: "/og-image.png",
        width: 1200,
        height: 630,
        alt: "open3dbuilds: Free, MIT open-source alternative to Claude 3D Builds — AI text-to-CAD in your browser",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: TITLE,
    description: DESCRIPTION,
    images: [
      {
        url: "/og-image.png",
        alt: "open3dbuilds: Free, MIT open-source alternative to Claude 3D Builds — AI text-to-CAD in your browser",
      },
    ],
  },
  robots: {
    index: true,
    follow: true,
    googleBot: { index: true, follow: true, "max-image-preview": "large" },
  },
};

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
    q: "How does open3dbuilds compare to Open Maker?",
    a: "open3dbuilds is licensed under the permissive MIT License (rather than AGPL-3.0) and runs zero-install directly in any WebGL2 browser with no local 2 GB Python installation required. It adds built-in direct CAD/SVG/DXF import, 28 FDM printer profiles with slicer keep-out zones, MuJoCo WASM rigid-body physics, 1:1 printable SVG templates, and a self-contained offline kit.zip viewer.",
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

const STRUCTURED_DATA_JSON_LD = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "WebSite",
      "@id": `${SITE_URL}/#site`,
      name: "open3dbuilds",
      alternateName: ["Open3DBuilds", "open3dbuilds.com"],
      url: SITE_URL,
      description: DESCRIPTION,
    },
    {
      "@type": "SoftwareApplication",
      "@id": `${SITE_URL}/#app`,
      name: "open3dbuilds",
      alternateName: ["Open3DBuilds"],
      url: SITE_URL,
      codeRepository: GITHUB_REPO_URL,
      sameAs: [GITHUB_REPO_URL, `${SITE_URL}/claude-3d-builds-alternative`],
      image: `${SITE_URL}/og-image.png`,
      applicationCategory: "DesignApplication",
      applicationSubCategory: "Text-to-CAD",
      operatingSystem: "Web Browser (macOS, Windows, Linux)",
      isAccessibleForFree: true,
      license: "https://opensource.org/licenses/MIT",
      description: DESCRIPTION,
      softwareRequirements: "A WebGL2 browser. Optional: your own AI provider API key or local Ollama.",
      offers: {
        "@type": "Offer",
        price: "0",
        priceCurrency: "USD",
      },
      featureList: [
        "Free, MIT open-source browser alternative to Claude 3D Builds (AI text-to-CAD)",
        "Sandboxed OpenCASCADE / Replicad JS B-Rep code kernel + Manifold-3D WASM CSG & TPMS gyroid lattices",
        "18+ BYOK AI providers (Anthropic, OpenAI, Gemini, DeepSeek, OpenRouter, Ollama) plus closed-loop MCP server for Claude Code, Codex & Cursor",
        "3D Pin-to-Edit with Mesh-to-BRep semantic feature recognition (flat faces, bore diameters, face normals)",
        "IndexedDB multi-project library with folders, portable .o3d.json backups, and two-layer Cmd+Z undo/redo",
        "MuJoCo WASM 6-DOF physics sandbox, convex-hull static tipping analysis, and WebCodecs MP4 clip export",
        "28 consumer FDM printer profiles with slicer keep-out zones, Z-aware overhang/thin-wall/floating/clearance checks, and SpoolmanDB filament swatches",
        "Direct browser import of STL, OBJ, 3MF, STEP, SVG and DXF with geometry feature digests",
        "Export multi-slicer 3MF, binary STL, analytic STEP AP242, 1:1 SVG templates, and offline kit.zip",
      ],
    },
    {
      "@type": "VideoObject",
      "@id": `${SITE_URL}/#walkthrough-video`,
      name: "open3dbuilds: prompt to 3D-printable parametric CAD, MuJoCo physics & offline kit",
      description:
        "Interactive walkthrough showing AI text-to-CAD modeling, 3D Pin-to-Edit, MuJoCo physics testing, 28 FDM printer bed checks, and exporting 3MF, STL, STEP AP242, and kit.zip in the browser.",
      thumbnailUrl: `${SITE_URL}/og-image.png`,
      contentUrl: `${GITHUB_REPO_URL}/raw/main/docs/media/showcase.webm`,
      uploadDate: "2026-12-26T00:00:00Z",
      about: { "@id": `${SITE_URL}/#app` },
    },
  ],
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${inter.variable} ${jetbrainsMono.variable}`}>
      <body className="antialiased selection:bg-[#257de0]/15 selection:text-[#1757ac]">
        {children}
        <script
          type="application/ld+json"
          // Static, author-controlled JSON with no interpolated input.
          dangerouslySetInnerHTML={{ __html: JSON.stringify(STRUCTURED_DATA_JSON_LD) }}
        />
        {process.env.UMAMI_UPSTREAM_URL?.trim() && process.env.UMAMI_WEBSITE_ID?.trim() ? (
          <Script
            src="/metrics/script.js"
            data-website-id={process.env.UMAMI_WEBSITE_ID.trim()}
            data-host-url="/metrics"
            strategy="afterInteractive"
          />
        ) : null}
      </body>
    </html>
  );
}
