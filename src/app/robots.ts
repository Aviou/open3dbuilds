import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/links";

/**
 * Crawl policy.
 *
 * The whole app is one public client-rendered route, so everything is open except the API
 * routes — those only ever act on credentials a browser supplies per request and have
 * nothing to index. The AI answer-engine crawlers are named explicitly alongside the search
 * engines because an open-source tool is only useful if it can be found and described.
 */
export default function robots(): MetadataRoute.Robots {
  const agents = [
    "*",
    "Googlebot",
    "Bingbot",
    "OAI-SearchBot",
    "GPTBot",
    "Claude-SearchBot",
    "ClaudeBot",
    "PerplexityBot",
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
