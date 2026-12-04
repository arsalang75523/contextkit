"use client";

import type { ReactNode } from "react";
import { useEffect, useState } from "react";

type EndpointMetric = {
  endpoint: string;
  requests: number;
  inputTokens: number;
  outputTokens: number;
  savedTokens: number;
  averageReductionPercent: number;
  averageLatencyMs: number;
  paymentTotal: number;
  lastRequestAt?: string;
};

type EndpointMetricsResponse = {
  endpoints: EndpointMetric[];
};

export function PricingEndpointStats({ endpoint }: { endpoint: string }) {
  const [metric, setMetric] = useState<EndpointMetric | null>(null);

  useEffect(() => {
    const metricKey = metricEndpoint(endpoint);
    fetch("/api/public/endpoint-metrics")
      .then((response) => response.ok ? response.json() as Promise<EndpointMetricsResponse> : { endpoints: [] })
      .then((payload) => {
        const endpoints = Array.isArray(payload.endpoints) ? payload.endpoints : [];
        setMetric(endpoints.find((item) => item.endpoint === metricKey) ?? null);
      })
      .catch(() => setMetric(null));
  }, [endpoint]);

  const stats = endpointStats(endpoint, metric);

  return (
    <div className="mt-5 min-w-0 rounded-lg border border-line bg-ink/55 p-3 [overflow-wrap:anywhere] sm:p-4">
      <p className="text-[11px] uppercase tracking-[0.15em] text-muted-ink">{stats.title}</p>
      <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-4 text-sm">
        {stats.items.map((item) => (
          <EndpointStat key={item.label} label={item.label} value={item.value} />
        ))}
      </dl>
      <p className="mt-3 text-xs leading-5 text-muted-ink">
        {stats.note}{metric?.lastRequestAt ? ` · Last request: ${new Date(metric.lastRequestAt).toLocaleDateString()}` : ""}
      </p>
    </div>
  );
}

function endpointStats(endpoint: string, metric: EndpointMetric | null) {
  const requests = metric?.requests ?? 0;
  const revenue = `$${(metric?.paymentTotal ?? 0).toFixed(3)}`;
  const inputTokens = metric?.inputTokens ?? 0;
  const outputTokens = metric?.outputTokens ?? 0;
  const savedTokens = metric?.savedTokens ?? 0;
  const latency = `${metric?.averageLatencyMs ?? 0}ms`;

  if (endpoint === "summarize") {
    return {
      title: "Live summarize usage",
      items: [
        { label: "Summaries", value: requests },
        { label: "Revenue", value: revenue },
        { label: "Saved tokens", value: savedTokens },
        { label: "Avg latency", value: latency }
      ],
      note: `Input ${inputTokens} -> output ${outputTokens} tokens.`
    };
  }

  if (endpoint === "contextkit-core") {
    return {
      title: "Live core usage",
      items: [
        { label: "Core calls", value: requests },
        { label: "Revenue", value: revenue },
        { label: "Saved tokens", value: savedTokens },
        { label: "Avg latency", value: latency }
      ],
      note: `Core lane includes summarize, compress, handoff, profile, and memory modes.`
    };
  }

  if (endpoint === "contextkit-experience-write") {
    return {
      title: "Skill repository write",
      items: [
        { label: "Compiles", value: requests },
        { label: "Revenue", value: revenue },
        { label: "Source tokens", value: inputTokens },
        { label: "Avg latency", value: latency }
      ],
      note: "The $0.01 lane compiles drafts, validates complete bundles, pushes immutable versions, and publishes only after approval."
    };
  }

  if (endpoint === "contextkit-experience-search") {
    return {
      title: "Repository search",
      items: [
        { label: "Searches", value: requests },
        { label: "Revenue", value: revenue },
        { label: "Result tokens", value: outputTokens },
        { label: "Avg latency", value: latency }
      ],
      note: "Searches previews or inspects immutable manifests without exposing paid source files."
    };
  }

  if (endpoint === "contextkit-experience-buy") {
    return {
      title: "Repository buy + clone",
      items: [
        { label: "Purchases", value: requests },
        { label: "Revenue", value: revenue },
        { label: "Payload tokens", value: outputTokens },
        { label: "Avg latency", value: latency }
      ],
      note: "Returns every repository file, generated checksums, manifest, validation report, and license."
    };
  }

  if (endpoint === "compress-context") {
    return {
      title: "Live compression usage",
      items: [
        { label: "Compression runs", value: requests },
        { label: "Revenue", value: revenue },
        { label: "Compressed tokens", value: outputTokens },
        { label: "Avg latency", value: latency }
      ],
      note: `Processed ${inputTokens} source tokens into ${outputTokens} compressed-state tokens.`
    };
  }

  if (endpoint === "handoff") {
    return {
      title: "Live handoff usage",
      items: [
        { label: "Handoffs", value: requests },
        { label: "Revenue", value: revenue },
        { label: "Source tokens", value: inputTokens },
        { label: "Avg latency", value: latency }
      ],
      note: `Generated ${outputTokens} agent-transfer payload tokens.`
    };
  }

  if (endpoint === "extract-profile") {
    return {
      title: "Live profile + memory usage",
      items: [
        { label: "Profile runs", value: requests },
        { label: "Revenue", value: revenue },
        { label: "Memory output", value: outputTokens },
        { label: "Avg latency", value: latency }
      ],
      note: `Extract-profile includes durable profile and hosted memory extraction from ${inputTokens} input tokens.`
    };
  }

  return {
    title: "Live memory usage",
    items: [
      { label: "Enrichments", value: requests },
      { label: "Direct revenue", value: revenue },
      { label: "Memory tokens", value: outputTokens },
      { label: "Avg latency", value: latency }
    ],
    note: `Direct API-key memory route processed ${inputTokens} input tokens.`
  };
}

function metricEndpoint(endpoint: string) {
  if (endpoint === "contextkit-core") return "summarize";
  if (endpoint === "contextkit-experience-write") return "compress-context";
  if (endpoint === "contextkit-experience-search") return "handoff";
  if (endpoint === "contextkit-experience-buy") return "extract-profile";
  return endpoint;
}

function EndpointStat({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="leading-5 text-muted-ink">{label}</dt>
      <dd className="mt-1 font-mono tabular-nums text-mint">{value}</dd>
    </div>
  );
}
