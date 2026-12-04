import assert from "node:assert/strict";
import test from "node:test";
import { dashboardSummaryFacts, dashboardSummaryLabels } from "./dashboard-summary";

test("dashboard snapshots use reported counts and do not replace missing data with zeros", () => {
  for (const view of Object.keys(dashboardSummaryLabels) as Array<keyof typeof dashboardSummaryLabels>) {
    const facts = dashboardSummaryFacts(view, {}, "deliveries");
    assert.ok(facts.length >= 1 && facts.length <= 3);
    assert.ok(facts.every(({ value }) => value === "Not available"));
  }
  assert.deepEqual(dashboardSummaryFacts("payments", { summary: { paymentTotal: 0 }, payments: [] }, "deliveries").map(({ value }) => value), ["$0.000", "0"]);
  assert.deepEqual(dashboardSummaryFacts("overview", { totalRequests: 12, savedTokens: 1500, paymentTotal: 0.002 }, "deliveries").map(({ value }) => value), ["12", "1,500", "$0.002"]);
});

test("dashboard snapshots show credential counts without credential material", () => {
  const keys = [{ maskedKey: "ck_live_sample" }, { revokedAt: "2026-01-01" }];
  assert.deepEqual(dashboardSummaryFacts("keys", { keys }, "deliveries"), [
    { label: "Active keys", value: "1" },
    { label: "Revoked keys", value: "1" }
  ]);
  assert.deepEqual(dashboardSummaryFacts("webhooks", { deliveries: [{ id: "one" }], endpoints: [] }, "endpoints"), [
    { label: "Endpoints in report", value: "0" }
  ]);
});
