import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/links";

/**
 * Crawl policy for traditional search engines and AI answer engines (GEO).
 * Every public page is open; only stateless BYOK / localhost bridge API routes are excluded.
 */
export default function robots(): MetadataRoute.Robots {
  const agents = [
    "*",
    "Googlebot",
    "Google-Extended",
    "Bingbot",
    "Applebot-Extended",
    "GPTBot",
    "OAI-SearchBot",
    "ChatGPT-User",
    "ClaudeBot",
    "Claude-SearchBot",
    "Claude-User",
    "anthropic-ai",
    "PerplexityBot",
    "Perplexity-User",
  ];

  return {
    rules: agents.map((userAgent) => ({
      userAgent,
      allow: "/",
      disallow: "/api/",
    })),
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  };
}
