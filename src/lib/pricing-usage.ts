import type { RecentRequestCounts } from "@/services/analytics-service";

const routesByLane = {
  "contextkit-core": ["summarize", "compress-context", "handoff", "extract-profile", "memory-enrichment"],
  "contextkit-skill-compile": ["experience/consider", "skills/compile"],
  "contextkit-experience-write": ["experience/save", "experience/publish", "skills/validate", "skills/push", "skills/publish"],
  "contextkit-experience-search": ["experience/search", "skills/search", "skills/inspect"],
  "contextkit-experience-buy": ["experience/buy", "skills/buy", "skills/clone"]
} as const;

export type PricingLane = keyof typeof routesByLane;

type UsageTotals = {
  requests: number;
  inputTokens: number;
  outputTokens: number;
  savedTokens: number;
  averageLatencyMs: number;
  paymentTotal: number;
  lastRequestAt?: string;
  recent?: RecentRequestCounts;
};

export type PricingUsage = UsageTotals & { averageReductionPercent: number };
type EndpointUsage = UsageTotals & { endpoint: string };

export function pricingUsageSnapshot(metrics: EndpointUsage[]) {
  const results: Partial<Record<string, PricingUsage>> = {};
  const byRoute = new Map(metrics.map((metric) => [metric.endpoint, metric]));
  for (const [lane, routes] of Object.entries(routesByLane)) {
    let requests = 0;
    let weightedLatency = 0;
    let inputTokens = 0;
    let outputTokens = 0;
    let savedTokens = 0;
    let paymentMicros = 0;
    let recent: RecentRequestCounts | undefined;
    let lastRequestAt: string | undefined;
    let lastRequestTime = -Infinity;

    for (const route of routes) {
      const metric = byRoute.get(route);
      if (!metric || metric.requests <= 0) continue;
      requests += metric.requests;
      weightedLatency += metric.averageLatencyMs * metric.requests;
      inputTokens += metric.inputTokens;
      outputTokens += metric.outputTokens;
      savedTokens += metric.savedTokens;
      paymentMicros += Math.round(metric.paymentTotal * 1e6);
      if (metric.recent) {
        recent ??= { last24h: 0, last7d: 0 };
        recent.last24h += metric.recent.last24h;
        recent.last7d += metric.recent.last7d;
      }
      const requestTime = metric.lastRequestAt ? Date.parse(metric.lastRequestAt) : NaN;
      if (requestTime > lastRequestTime) {
        lastRequestAt = metric.lastRequestAt;
        lastRequestTime = requestTime;
      }
    }

    if (requests > 0) {
      results[lane] = {
        requests,
        inputTokens,
        outputTokens,
        savedTokens,
        averageReductionPercent: inputTokens ? Math.max(0, Math.round(100 * (inputTokens - outputTokens) / inputTokens)) : 0,
        averageLatencyMs: Math.round(weightedLatency / requests),
        paymentTotal: paymentMicros / 1e6,
        lastRequestAt,
        ...(recent && { recent })
      };
    }
  }
  return results;
}
