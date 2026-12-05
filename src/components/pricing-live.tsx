import React from "react";
import type { PricingUsage } from "@/lib/pricing-usage";

export function PricingEndpointStats({ usage }: { usage?: PricingUsage }) {
  if (!usage) return <p className="mt-4 text-xs text-muted-ink">No recorded usage available.</p>;

  const counts = new Intl.NumberFormat("en-US");
  return (
    <dl className="mt-5 grid min-w-0 grid-cols-2 gap-3 rounded-lg border border-line bg-ink/55 p-3 text-xs sm:p-4">
      <div>
        <dt className="text-muted-ink">Recorded requests</dt>
        <dd className="mt-1 font-mono tabular-nums text-mint">{counts.format(usage.requests)}</dd>
      </div>
      <div>
        <dt className="text-muted-ink">Average latency</dt>
        <dd className="mt-1 font-mono tabular-nums text-mint">{counts.format(usage.averageLatencyMs)} ms</dd>
      </div>
    </dl>
  );
}
