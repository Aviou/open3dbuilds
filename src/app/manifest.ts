import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "open3dbuilds — Open-Source AI Parametric 3D CAD Workbench",
    short_name: "open3dbuilds",
    description:
      "Design 3D-printable parametric CAD assemblies in your browser. Bring your own AI API key, test real physics & 28 FDM printers, and export 3MF, STL, STEP & offline kits.",
    start_url: "/",
    display: "standalone",
    background_color: "#faf9f5",
    theme_color: "#16191d",
    categories: ["productivity", "utilities", "graphics"],
    icons: [
      { src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
      { src: "/og-image.png", sizes: "1200x630", type: "image/png" },
    ],
  };
}
