const routesByLane = {
  "contextkit-core": ["summarize", "compress-context", "handoff", "extract-profile", "memory-enrichment"],
  "contextkit-skill-compile": ["experience/consider", "skills/compile"],
  "contextkit-experience-write": ["experience/save", "experience/publish", "skills/push", "skills/publish"],
  "contextkit-experience-search": ["experience/search", "skills/search", "skills/inspect"],
  "contextkit-experience-buy": ["experience/buy", "skills/buy", "skills/clone"]
} as const;

export type PricingUsage = { requests: number; averageLatencyMs: number };
type EndpointUsage = PricingUsage & { endpoint: string };

export function pricingUsageSnapshot(metrics: EndpointUsage[]) {
  const results: Partial<Record<string, PricingUsage>> = {};
  const byRoute = new Map(metrics.map((metric) => [metric.endpoint, metric]));
  for (const [lane, routes] of Object.entries(routesByLane)) {
    let requests = 0;
    let weightedLatency = 0;
    for (const route of routes) {
      const metric = byRoute.get(route);
      if (!metric || metric.requests <= 0) continue;
      requests += metric.requests;
      weightedLatency += metric.averageLatencyMs * metric.requests;
    }
    if (requests > 0) results[lane] = { requests, averageLatencyMs: Math.round(weightedLatency / requests) };
  }
  return results;
}
