import bankr from "../../bankr.x402.json";
import { mcpToolNames } from "@/content/mcp-tools";
import { skillPublishingFileUrl, skillPublishingGuideUrl } from "@/content/skill-publishing";
import { bankrHostedBaseUrl, bankrHostedUrl } from "@/lib/bankr-x402";
import { site } from "@/lib/site";

export const agentDiscoveryPath = "/.well-known/contextkit.json";
const marketplaceSearchPath = "/api/public/marketplace";
export const marketplaceSearchExamplePath = `${marketplaceSearchPath}?q=handoff&limit=5`;

function canonical(path: string) {
  return new URL(path, site.url).href;
}

// A local/proxy Bankr override is not a public service address.
const publicBankrBase = /^https:\/\/x402\.bankr\.bot\/0x[0-9a-f]{40}\/?$/i.test(bankrHostedBaseUrl);

export const agentDiscoveryManifest = {
  format: "contextkit-agent-discovery",
  version: 1,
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
      bankrMcpConnector: canonical("/mcp-guide#bankr"),
      x402Guide: canonical("/x402"),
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
  bankrX402: {
    paymentRequired: true,
    network: bankr.network,
    currency: bankr.currency,
    services: Object.entries(bankr.services).map(([name, { description, methods, price }]) => ({
      name, description, methods, price,
      ...(publicBankrBase ? { url: bankrHostedUrl(name) } : {})
    }))
  }
} as const;
