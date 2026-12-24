"use client";

import { useEffect, useState } from "react";
import { billingLanes } from "@/content/docs";

type Metrics = {
  totalRequests: number;
  totalRevenue: number;
};

const lowestLanePrice = Math.min(...billingLanes.map(({ price }) => Number(price.slice(1))));
const metricNumber = new Intl.NumberFormat("en-US");
const revenueNumber = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 3 });

export function LiveMetrics() {
  const [metrics, setMetrics] = useState<Metrics | "loading" | "unavailable">("loading");

  useEffect(() => {
    const request = new AbortController();
    fetch("/api/public/metrics", { signal: request.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("Metrics unavailable");
        const value = await response.json() as Partial<Metrics> | null;
        if (typeof value?.totalRequests !== "number" || typeof value.totalRevenue !== "number") {
          throw new Error("Invalid metrics response");
        }
        setMetrics({ totalRequests: value.totalRequests, totalRevenue: value.totalRevenue });
      })
      .catch(() => { if (!request.signal.aborted) setMetrics("unavailable"); });
    return () => request.abort();
  }, []);

  const metricPlaceholder = metrics === "loading" ? "Loading" : "Unavailable";
  const items = [
    ["Requests recorded", typeof metrics === "object" ? metricNumber.format(metrics.totalRequests) : null],
    ["Usage-based pricing groups", billingLanes.length],
    ["Starting lane price", `$${lowestLanePrice.toFixed(2)}`],
    ["Recorded API revenue", typeof metrics === "object" ? revenueNumber.format(metrics.totalRevenue) : null]
  ] as const;

  return (
    <dl className="grid grid-cols-2 gap-2 sm:gap-3 md:grid-cols-4">
      {items.map(([label, value]) => (
        <div key={label} className="ck-surface flex min-w-0 flex-col justify-between gap-2 p-3 sm:p-5">
          <dt className="text-sm text-muted-ink">{label}</dt>
          <dd className={value === null ? "text-sm font-medium text-muted-ink" : "text-2xl font-semibold leading-tight tabular-nums text-white [overflow-wrap:anywhere] sm:text-3xl"}>{value ?? metricPlaceholder}</dd>
        </div>
      ))}
    </dl>
  );
}
