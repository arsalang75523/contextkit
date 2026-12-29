import { skillPublishingFilePath } from "@/content/skill-publishing";
import { kitLink, marketplaceLink } from "@/lib/site";

export const homeNavigation = {
  header: [
    { href: "/playground", label: "Playground" },
    { href: "/pricing", label: "Pricing" },
    { href: "/docs", label: "Docs" },
    marketplaceLink,
    kitLink
  ],
  tree: [
    { href: "/benchmarks", label: "Benchmarks" },
    { href: "/mcp-guide", label: "MCP" },
    { href: "/demo", label: "Demo" },
    { href: "/api-reference", label: "API reference" },
    { href: "/x402", label: "x402" },
    { href: "/roadmap", label: "Roadmap" }
  ],
  publishing: { href: skillPublishingFilePath, label: "Get the agent publishing guide" },
  examples: { href: "/examples", label: "See compile examples" },
  integrations: { href: "/integrations", label: "View integrations" },
  agents: { href: "/ai-agents", label: "Explore AI agent setups" }
} as const;
