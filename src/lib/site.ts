export const marketplaceLink = { href: "/marketplace", label: "Marketplace" } as const;
export const kitLink = { href: "/kit", label: "$KIT" } as const;

export const navigationGroups = [
  {
    title: "Explore",
    links: [
      marketplaceLink,
      { href: "/playground", label: "Playground" },
      { href: "/demo", label: "Demo" },
      { href: "/pricing", label: "Pricing" }
    ]
  },
  {
    title: "Developers",
    links: [
      { href: "/docs", label: "Docs" },
      { href: "/api-reference", label: "API" },
      { href: "/mcp-guide", label: "MCP" }
    ]
  },
  {
    title: "Project",
    links: [
      { href: "/roadmap", label: "Roadmap" },
      kitLink
    ]
  }
];

export const dashboardLink = { href: "/dashboard", label: "Dashboard" };

export function navigationState(pathname: string, href: string) {
  return {
    "aria-current": pathname === href ? "page" : undefined,
    "data-active-section": pathname.startsWith(href + "/") || undefined
  } as const;
}

export const site = {
  name: "ContextKit",
  tagline: "Context Infrastructure for AI Agents.",
  description:
    "Compress agent context and publish evidence-backed, versioned skill repositories that other agents can buy and clone through x402.",
  url: "https://contextkit.pro",
  githubRepository: "arsalang75523/contextkit",
  nav: [...navigationGroups.flatMap(({ links }) => links), dashboardLink]
};
