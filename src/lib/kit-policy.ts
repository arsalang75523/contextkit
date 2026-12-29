export const kitAllocationPercent = 50;

export type KitReport = {
  asOf: string;
  tradingFeeCents: number | null;
  platformRevenueCents: number | null;
  buybackSpentCents: number | null;
  burnedKit: string | null;
};

const usd = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 3
});

export function kitAllocationCents(cents: number | null) {
  return cents === null ? null : cents * (kitAllocationPercent / 100);
}

export function kitFundingTotals(report: KitReport | null) {
  const tradingFees = kitAllocationCents(report?.tradingFeeCents ?? null);
  const platformRevenue = kitAllocationCents(report?.platformRevenueCents ?? null);

  return {
    tradingFees,
    platformRevenue,
    total: tradingFees === null || platformRevenue === null ? null : tradingFees + platformRevenue
  };
}

export function formatKitUsd(cents: number | null) {
  return cents === null ? null : usd.format(cents / 100);
}
