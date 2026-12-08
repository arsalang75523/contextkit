import type { MetadataRoute } from "next";
import { site } from "@/lib/site";

export default function robots(): MetadataRoute.Robots {
  return {
    // One policy for all crawlers, including OAI-SearchBot, Claude-SearchBot and PerplexityBot.
    rules: [{
      userAgent: "*",
      allow: ["/", "/api/public/marketplace$", "/api/public/marketplace?", "/api/public/skills/"],
      disallow: [
        "/api$", "/api?", "/api/", "/dashboard$", "/dashboard?", "/dashboard/",
        "/oauth$", "/oauth?", "/oauth/", "/mcp$", "/mcp?", "/mcp/"
      ]
    }],
    sitemap: `${site.url}/sitemap.xml`
  };
}
