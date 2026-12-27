import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, Check, Github, Minus } from "lucide-react";
import { GITHUB_REPO_URL, SITE_URL } from "@/lib/links";
import { FAQ_ITEMS } from "@/app/layout";
import { IsoLogoMark } from "@/components/studio/IsoLogoMark";

const PAGE_TITLE = "open3dbuilds vs Claude 3D Builds & Open Maker — Free MIT Text-to-CAD";
const PAGE_DESC =
  "Honest side-by-side comparison of open3dbuilds, Claude 3D Builds, and Open Maker: MIT license, zero-install browser WebAssembly CAD (Replicad + Manifold-3D), 18+ BYOK AI providers, 28 FDM printers, MuJoCo physics, and CAD/SVG import.";

export const metadata: Metadata = {
  title: PAGE_TITLE,
  description: PAGE_DESC,
  alternates: { canonical: "/claude-3d-builds-alternative" },
  openGraph: {
    url: `${SITE_URL}/claude-3d-builds-alternative`,
    title: PAGE_TITLE,
    description: PAGE_DESC,
    images: [{ url: "/og-image.png", width: 1200, height: 630, alt: PAGE_TITLE }],
  },
};

const FAQ_JSON_LD = {
  "@context": "https://schema.org",
  "@type": "FAQPage",
  mainEntity: FAQ_ITEMS.map((item) => ({
    "@type": "Question",
    name: item.q,
    acceptedAnswer: {
      "@type": "Answer",
      text: item.a,
    },
  })),
};

const COMPARISON_ROWS: Array<{
  feature: string;
  open3dbuilds: string;
  claude3d: string;
  openMaker: string;
}> = [
  {
    feature: "Open-source license",
    open3dbuilds: "MIT (permissive, commercial-friendly)",
    claude3d: "Closed source",
    openMaker: "AGPL-3.0-only (copyleft)",
  },
  {
    feature: "Install & account required",
    open3dbuilds: "Zero install, zero account (100% browser WASM)",
    claude3d: "Web (paid Claude account required)",
    openMaker: "~2 GB local Python/OCCT app or hosted account",
  },
  {
    feature: "AI models & coding agents",
    open3dbuilds: "18+ BYOK providers, Ollama, plus MCP for Claude Code/Codex/Cursor",
    claude3d: "Claude only",
    openMaker: "Claude Code, Codex, Cursor, OpenCode, Anthropic API",
  },
  {
    feature: "Parametric CAD kernel",
    open3dbuilds: "Sandboxed Replicad (OpenCASCADE) JS B-Rep + Manifold-3D WASM",
    claude3d: "Server-side parametric CAD",
    openMaker: "Local build123d (OpenCASCADE Python)",
  },
  {
    feature: "Point & click 3D surface edits",
    open3dbuilds: "3D Pin-to-Edit with semantic face/bore detection + face normal",
    claude3d: "Point & talk edits",
    openMaker: "Mesh-to-BRep click-to-point",
  },
  {
    feature: "Import & edit existing CAD / vectors",
    open3dbuilds: "STL, OBJ, 3MF, STEP, SVG & DXF in-browser + feature digest",
    claude3d: "Supported",
    openMaker: "Working on it",
  },
  {
    feature: "Real physics & stability testing",
    open3dbuilds: "MuJoCo WASM rigid-body + convex-hull static tipping analysis",
    claude3d: "Push & physics checks",
    openMaker: "Custom TS tipping & push test",
  },
  {
    feature: "FDM printer beds & printability",
    open3dbuilds: "28 printers + keep-out zones, Z-aware overhang, thin wall & clearance",
    claude3d: "Basic print checks",
    openMaker: "Single default bed + overhang/clearance/hinge check",
  },
  {
    feature: "Manufacturing & media exports",
    open3dbuilds: "3MF (SpoolmanDB), STL, Shop ZIP, STEP AP242, 1:1 SVG, offline kit.zip, MP4",
    claude3d: "STL, 3MF, STEP",
    openMaker: "STL, 3MF (SpoolmanDB), STEP, WebCodecs MP4",
  },
  {
    feature: "Local project persistence & undo",
    open3dbuilds: "IndexedDB multi-project library, .o3d.json backup, two-layer Cmd+Z",
    claude3d: "Cloud chats",
    openMaker: "Local OS folders + two-layer Cmd+Z",
  },
];

export default function Claude3DBuildsAlternativePage() {
  return (
    <main className="min-h-screen bg-[#faf9f5] text-[#16191d]">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(FAQ_JSON_LD) }}
      />

      <div className="mx-auto max-w-5xl px-4 py-10 sm:px-6 lg:px-8">
        <header className="flex items-center justify-between border-b border-black/10 pb-5">
          <Link href="/" className="flex items-center gap-2 font-semibold text-[#16191d]">
            <IsoLogoMark className="h-6 w-6" />
            <span>open3dbuilds</span>
          </Link>
          <div className="flex items-center gap-2">
            <a
              href={GITHUB_REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-black/12 bg-white px-3 text-[12.5px] font-medium text-[#16191d] hover:bg-black/5"
            >
              <Github className="h-3.5 w-3.5" />
              <span>GitHub</span>
            </a>
            <Link
              href="/"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#2563eb] px-3.5 text-[12.5px] font-semibold text-white hover:bg-[#1d4fd7]"
            >
              <span>Open Workbench</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </header>

        <section className="mt-10">
          <div className="inline-flex items-center gap-2 rounded-full border border-black/10 bg-white px-3 py-1 text-[11.5px] font-medium text-[#16191daa]">
            <span className="h-2 w-2 rounded-full bg-[#10a122]" />
            <span>MIT Open Source · Zero Install · Browser WebAssembly</span>
          </div>
          <h1 className="mt-4 max-w-3xl text-[32px] font-bold leading-[1.12] tracking-[-0.03em] sm:text-[42px]">
            A free, open-source alternative to Claude 3D Builds — right in your browser.
          </h1>
          <p className="mt-4 max-w-2xl text-[15.5px] leading-relaxed text-[#16191daa]">
            Describe what you want to make, or drop in a photo, STL, STEP, or SVG file.{" "}
            <strong className="font-semibold text-[#16191d]">open3dbuilds</strong> builds real
            parametric solids using Replicad (OpenCASCADE) and Manifold-3D in WebAssembly, tests
            them in MuJoCo physics and across 28 FDM printers, and exports 3MF, STL, STEP AP242,
            1:1 templates, and offline kits — with no account and any AI model you choose.
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            <Link
              href="/"
              className="inline-flex h-10 items-center gap-2 rounded-xl bg-[#2563eb] px-5 text-[14px] font-semibold text-white shadow-xs hover:bg-[#1d4fd7]"
            >
              <span>Start Designing Free</span>
              <ArrowRight className="h-4 w-4" />
            </Link>
            <a
              href={GITHUB_REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-10 items-center gap-2 rounded-xl border border-black/15 bg-white px-5 text-[14px] font-semibold text-[#16191d] hover:bg-black/5"
            >
              <Github className="h-4 w-4" />
              <span>Read the MIT Source Code</span>
            </a>
          </div>
        </section>

        <section className="mt-12" aria-labelledby="compare-heading">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="compare-heading" className="text-[22px] font-bold tracking-[-0.02em]">
              open3dbuilds vs Claude 3D Builds vs Open Maker
            </h2>
            <span className="font-mono-num text-[12px] text-[#16191d77]">
              Compared December 2026
            </span>
          </div>

          <div className="mt-4 overflow-x-auto rounded-2xl border border-black/10 bg-white">
            <table className="w-full min-w-[680px] border-collapse text-left text-[13px]">
              <thead>
                <tr className="border-b border-black/10 bg-[#f6f5f0] text-[12px] font-semibold text-[#16191dcc]">
                  <th className="px-4 py-3">Capability</th>
                  <th className="px-4 py-3 text-[#2563eb]">open3dbuilds</th>
                  <th className="px-4 py-3">Claude 3D Builds</th>
                  <th className="px-4 py-3">Open Maker</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/8">
                {COMPARISON_ROWS.map((row) => (
                  <tr key={row.feature} className="hover:bg-[#faf9f5]/70">
                    <td className="px-4 py-3 font-medium text-[#16191d]">{row.feature}</td>
                    <td className="px-4 py-3 font-medium text-[#16191de6]">
                      <span className="inline-flex items-start gap-1.5">
                        <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#10a122]" />
                        <span>{row.open3dbuilds}</span>
                      </span>
                    </td>
                    <td className="px-4 py-3 text-[#16191d99]">{row.claude3d}</td>
                    <td className="px-4 py-3 text-[#16191d99]">
                      <span className="inline-flex items-start gap-1.5">
                        {row.openMaker.startsWith("Working") ? (
                          <Minus className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#16191d55]" />
                        ) : null}
                        <span>{row.openMaker}</span>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-2.5 text-[11.5px] text-[#16191d77]">
            Independent open-source project. Not affiliated with or endorsed by Anthropic or
            Afterlight Engineering. All trademarks belong to their respective owners.
          </p>
        </section>

        <section className="mt-14" aria-labelledby="faq-heading">
          <h2 id="faq-heading" className="text-[22px] font-bold tracking-[-0.02em]">
            Frequently asked questions
          </h2>
          <div className="mt-4 divide-y divide-black/10 rounded-2xl border border-black/10 bg-white">
            {FAQ_ITEMS.map((item) => (
              <div key={item.q} className="p-5">
                <h3 className="text-[15px] font-semibold text-[#16191d]">{item.q}</h3>
                <p className="mt-2 text-[13.5px] leading-relaxed text-[#16191daa]">{item.a}</p>
              </div>
            ))}
          </div>
        </section>

        <footer className="mt-12 flex flex-wrap items-center justify-between gap-3 border-t border-black/10 pt-6 text-[12.5px] text-[#16191d88]">
          <span>open3dbuilds — MIT open-source AI text-to-CAD for 3D printing</span>
          <div className="flex items-center gap-4">
            <Link href="/" className="font-medium text-[#2563eb] hover:underline">
              Launch Workbench →
            </Link>
            <a href={GITHUB_REPO_URL} target="_blank" rel="noopener noreferrer" className="hover:text-[#16191d]">
              GitHub
            </a>
          </div>
        </footer>
      </div>
    </main>
  );
}
