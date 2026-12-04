"use client";

import { useEffect, useState } from "react";

type Metrics = {
  totalRequests: number;
  averageTokenReduction: number;
  webhookDeliveries: number;
  compressionSavings: number;
  paymentTotal: number;
  totalRevenue: number;
};

export function LiveMetrics() {
  const [metrics, setMetrics] = useState<Metrics | null>(null);

  useEffect(() => {
    fetch("/api/public/metrics")
      .then((response) => response.json() as Promise<Metrics>)
      .then((value) => setMetrics(value))
      .catch(() => setMetrics(null));
  }, []);

  const items = [
    ["Requests processed", metrics?.totalRequests ?? 0],
    ["Paid endpoints", 4],
    ["Starting price", "$0.03"],
    ["Total revenue", `$${(metrics?.totalRevenue ?? 0).toFixed(3)}`]
  ] as const;

  return (
    <dl className="grid grid-cols-2 gap-2 sm:gap-3 md:grid-cols-4">
      {items.map(([label, value]) => (
        <div key={label} className="flex min-w-0 flex-col justify-between gap-2 rounded-md border border-line bg-white/[0.035] p-3 sm:p-5">
          <dt className="text-sm text-muted-ink">{label}</dt>
          <dd className="text-2xl font-semibold leading-tight tabular-nums text-white [overflow-wrap:anywhere] sm:text-3xl">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
