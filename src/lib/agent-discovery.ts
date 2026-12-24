import { mcpToolNames } from "@/content/mcp-tools";
import { skillPublishingFileUrl, skillPublishingGuideUrl } from "@/content/skill-publishing";
import { site } from "@/lib/site";

export const agentDiscoveryPath = "/.well-known/contextkit.json";
const marketplaceSearchPath = "/api/public/marketplace";
export const marketplaceSearchExamplePath = `${marketplaceSearchPath}?q=handoff&limit=5`;

function canonical(path: string) {
  return new URL(path, site.url).href;
}

export const agentDiscoveryManifest = {
  format: "contextkit-agent-discovery",
  version: 2,
  name: site.name,
  description: site.description,
  discovery: {
    authentication: "none",
    paymentRequired: false,
    manifest: canonical(agentDiscoveryPath),
    documentation: {
      home: canonical("/"),
      agents: canonical("/ai-agents"),
      docs: canonical("/docs"),
      markdown: canonical("/docs.md"),
      apiReference: canonical("/api-reference"),
      openapi: canonical("/openapi.json"),
      mcpGuide: canonical("/mcp-guide"),
      skillPublishingGuide: skillPublishingGuideUrl,
      skillPublishingMarkdown: skillPublishingFileUrl,

      x402Guide: canonical("/x402"),
      nativeX402Catalog: canonical("/api/public/native-x402"),
      nativeX402Guide: canonical("/native-x402.md"),
      pricing: canonical("/pricing"),
      llms: canonical("/llms.txt"),
      llmsFull: canonical("/llms-full.txt")
    },
    marketplace: {
      page: canonical("/marketplace"),
      description: "Search public, verified skill previews. No paid bundle contents are returned.",
      search: {
        method: "GET",
        url: canonical(marketplaceSearchPath),
        exampleUrl: canonical(marketplaceSearchExamplePath),
        parameters: {
          q: { type: "string", description: "Search text." },
          category: { type: "string", description: "Filter by a category name from the search response." },
          sort: { type: "string", enum: ["trending", "latest", "rating", "installs"], default: "trending" },
          featured: { type: "boolean", default: false, description: "Set to true to return only featured listings." },
          limit: { type: "integer", minimum: 1, maximum: 100, default: 24 }
        }
      },
      preview: {
        method: "GET",
        skillId: "Use results[].id from public search.",
        urlTemplate: `${canonical("/api/public/skills/")}{skillId}`,
        pageUrlTemplate: `${canonical("/marketplace/")}{skillId}`
      }
    }
  },
  mcp: {
    url: canonical("/mcp"),
    transport: "streamable-http",
    authentication: {
      scheme: "Bearer",
      credentials: ["api_key", "oauth_access_token"],
      requiredScope: "context:write",
      protectedResourceMetadata: canonical("/.well-known/oauth-protected-resource/mcp"),
      authorizationServerMetadata: canonical("/.well-known/oauth-authorization-server")
    },
    billing: "Connecting requires authentication, even for free tools. Billable calls use account credits.",
    tools: mcpToolNames
  },
  x402: {
    protocolVersion: 2,
    catalog: canonical("/api/public/native-x402"),
    guide: canonical("/native-x402.md"),
    networks: ["eip155:8453", "eip155:4663"],
    availability: "Read the catalog before paying. Wallet-only Core/Search; account key required for Marketplace."
  }
} as const;
