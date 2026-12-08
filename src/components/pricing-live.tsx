import React from "react";
import type { PricingLane, PricingUsage } from "@/lib/pricing-usage";

const counts = new Intl.NumberFormat("en-US");
const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 6 });
const lastSeen = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });

export function PricingEndpointStats({ lane, usage }: { lane: PricingLane; usage?: PricingUsage | null }) {
  if (!usage) {
    return <p className="mt-4 text-xs text-muted-ink">{usage === null ? "Usage stats unavailable." : "No requests recorded yet."}</p>;
  }

  const metrics = [
    { label: "Recorded requests", value: counts.format(usage.requests) },
    { label: "Recorded payments", value: usd.format(usage.paymentTotal) },
    { label: "Input tokens", value: counts.format(usage.inputTokens) },
    { label: "Output tokens", value: counts.format(usage.outputTokens) },
    ...(lane === "contextkit-core" ? [
      { label: "Saved tokens", value: counts.format(usage.savedTokens) },
      { label: "Token reduction", value: usage.inputTokens ? `${usage.averageReductionPercent}%` : "Not measured" }
    ] : [
      { label: "Requests (24h)", value: usage.recent ? counts.format(usage.recent.last24h) : "Not measured" },
      { label: "Requests (7d)", value: usage.recent ? counts.format(usage.recent.last7d) : "Not measured" }
    ]),
    { label: "Average latency", value: `${counts.format(usage.averageLatencyMs)} ms` },
    { label: "Last request", value: usage.lastRequestAt
      ? <time dateTime={usage.lastRequestAt}>{lastSeen.format(new Date(usage.lastRequestAt))} UTC</time>
      : "Not recorded" }
  ];

  return (
    <div className="mt-5 rounded-lg border border-line bg-ink/55 p-3 text-xs sm:p-4">
      <p className="ck-kicker mb-3 text-muted-ink">Recorded usage</p>
      <dl className="grid min-w-0 grid-cols-2 gap-x-4 gap-y-3">
        {metrics.map(({ label, value }) => (
          <div key={label} className="min-w-0">
            <dt className="text-muted-ink">{label}</dt>
            <dd className="mt-1 font-mono tabular-nums text-mint">{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
