import React from "react";

const fields = [
  { key: "purchases", label: "Purchases" },
  { key: "pendingSales", label: "Pending" },
  { key: "sales", label: "Settled" }
] as const;

export function SellerPurchaseCounts({ counts, inline = false }: {
  counts: Partial<Record<typeof fields[number]["key"], unknown>>;
  inline?: boolean;
}) {
  return (
    <dl aria-label="Purchase activity" className={inline ? "flex flex-wrap gap-x-3 gap-y-1" : "grid min-w-0 grid-cols-3 gap-2 sm:gap-3"}>
      {fields.map(({ key, label }) => {
        const value = counts[key];
        return (
          <div key={key} className={inline ? "flex items-baseline gap-1" : "ck-console ck-metric flex min-w-0 flex-col justify-between px-2 py-3 [overflow-wrap:anywhere] sm:px-4"}>
            <dt className={inline ? "text-muted-ink" : "ck-kicker text-muted-ink"}>{label}</dt>
            <dd className={inline ? "font-mono tabular-nums text-white" : "mt-2 font-display text-lg font-bold leading-tight tabular-nums text-white sm:text-2xl"}>
              {typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : "N/A"}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}
