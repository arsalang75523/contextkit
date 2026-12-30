import assert from "node:assert/strict";
import test from "node:test";
import { formatKitUsd, kitAllocationCents, kitFundingTotals, type KitReport } from "./kit-policy";

const report: KitReport = {
  asOf: "2026-12-29",
  tradingFeeCents: 10_000,
  platformRevenueCents: 40_000,
  buybackSpentCents: null,
  burnedKit: null
};

test("allocates half of each independent source and keeps half-cent precision", () => {
  assert.deepEqual(kitFundingTotals(report), { tradingFees: 5_000, platformRevenue: 20_000, total: 25_000 });
  assert.equal(formatKitUsd(kitAllocationCents(100)), "$0.50");
  assert.equal(formatKitUsd(kitAllocationCents(1)), "$0.005");
});

test("unreported values never become a reported zero or partial total", () => {
  assert.deepEqual(kitFundingTotals(null), { tradingFees: null, platformRevenue: null, total: null });
  assert.deepEqual(kitFundingTotals({ ...report, tradingFeeCents: 0, platformRevenueCents: null }), {
    tradingFees: 0,
    platformRevenue: null,
    total: null
  });
  assert.equal(formatKitUsd(null), null);
  assert.equal(formatKitUsd(0), "$0.00");
});
