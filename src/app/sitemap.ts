import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/links";

/** One public route: the prompt-first workbench itself. */
export default function sitemap(): MetadataRoute.Sitemap {
  return [
    {
      url: SITE_URL,
      lastModified: new Date(),
      changeFrequency: "weekly",
      priority: 1,
    },
  ];
}
