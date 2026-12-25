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

const DESCRIPTION =
  "Design 3D-printable parametric CAD assemblies in your browser. Bring your own AI API key, test real physics & 28 FDM printers, and export 3MF, STL, STEP & offline kits.";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  alternates: { canonical: "/" },
  title: "open3dbuilds — Open-Source AI Parametric 3D CAD Workbench",
  description: DESCRIPTION,
  applicationName: "open3dbuilds",
  keywords: [
    "parametric CAD",
    "AI CAD",
    "3D printing",
    "browser CAD",
    "open source CAD",
    "STL",
    "3MF",
    "STEP AP242",
    "FDM",
    "replicad",
    "OpenCASCADE",
    "MuJoCo",
  ],
  authors: [{ name: "open3dbuilds", url: GITHUB_REPO_URL }],
  creator: "open3dbuilds",
  openGraph: {
    url: SITE_URL,
    siteName: "open3dbuilds",
    type: "website",
    title: "open3dbuilds — Open-Source AI Parametric 3D CAD Workbench",
    description: DESCRIPTION,
    images: [
      {
        url: "/og-image.png",
        width: 1200,
        height: 630,
        alt: "open3dbuilds open-source AI parametric 3D CAD workbench",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "open3dbuilds — Open-Source AI Parametric 3D CAD Workbench",
    description: DESCRIPTION,
    images: ["/og-image.png"],
  },
  robots: {
    index: true,
    follow: true,
    googleBot: { index: true, follow: true, "max-image-preview": "large" },
  },
};

/**
 * Machine-readable description of the app for search and AI answer engines.
 *
 * Every claim here is one the app actually makes good on: no sign-up, browser-side WASM
 * geometry, bring-your-own key, 28 printer profiles, MIT licensed.
 */
const SOFTWARE_APPLICATION_JSON_LD = {
  "@context": "https://schema.org",
  "@type": "SoftwareApplication",
  name: "open3dbuilds",
  url: SITE_URL,
  codeRepository: GITHUB_REPO_URL,
  applicationCategory: "DesignApplication",
  applicationSubCategory: "Computer-Aided Design",
  operatingSystem: "Web Browser",
  isAccessibleForFree: true,
  license: "https://opensource.org/licenses/MIT",
  description: DESCRIPTION,
  softwareRequirements: "A WebGL2 browser. Optional: your own AI provider API key.",
  offers: {
    "@type": "Offer",
    price: "0",
    priceCurrency: "USD",
  },
  featureList: [
    "Prompt-to-CAD parametric assembly generation with bring-your-own AI API key",
    "Replicad (OpenCASCADE) + Manifold-3D hybrid solid kernel running entirely in-browser via WebAssembly",
    "3D Pin-to-Edit: anchor an instruction to an exact surface point with its millimetre coordinate and face normal",
    "Live parameter sliders with a background Limit Guard that fuzzes every slider's build bounds",
    "MuJoCo WASM physics sandbox with multi-body grab, throw and joint motion",
    "28 consumer FDM printer profiles with true build volumes and slicer keep-out zones",
    "Layer-by-layer CoreXY build preview and multi-plate nesting",
    "Anisotropic FDM stress estimate with per-assembly load cases and safety factors",
    "Direct import of STL, OBJ, 3MF, STEP, SVG and DXF with a geometry feature digest",
    "Export 3MF, STL, STEP AP242, 1:1 printable SVG templates and a self-contained offline kit.zip",
    "No account, no server-side storage: API keys stay in the browser",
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
          dangerouslySetInnerHTML={{ __html: JSON.stringify(SOFTWARE_APPLICATION_JSON_LD) }}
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
