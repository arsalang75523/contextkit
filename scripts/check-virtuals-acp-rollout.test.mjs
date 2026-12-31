import assert from "node:assert/strict";
import test from "node:test";
import { acpRolloutReport } from "./check-virtuals-acp-rollout.mjs";

const provider = "0x" + "a1".repeat(20);
const buyer = "0x" + "b2".repeat(20);
const interim = "0x" + "c3".repeat(20);
const token = "d4".repeat(32);
const env = {
  CONTEXTKIT_ACP_MAINNET_ENABLED: "true",
  CONTEXTKIT_ACP_WORKER_TOKEN: token,
  CONTEXTKIT_ACP_MAINNET_PROVIDER: provider,
  CONTEXTKIT_ACP_ROBINHOOD_SEARCH_PILOT_ENABLED: "true",
  CONTEXTKIT_NATIVE_BASE_PAYOUT_FROM: interim,
  CONTEXTKIT_NATIVE_ROBINHOOD_PAYOUT_FROM: interim
};
const bridge = {
  provider, buyer, buyers: [buyer], pendingJobs: [{ chainId: 4663, jobId: "123" }], scope: "one-live-canary-order",
  expectedOfferings: ["contextkit_core", "contextkit_search", "contextkit_compile", "contextkit_write", "contextkit_buy"].map(name => ({ name }))
};

test("reports the temporary treasury mismatch without exposing credentials or making writes", async () => {
  const calls = [];
  const report = await acpRolloutReport(env, async (url, options) => {
    calls.push(url);
    assert.equal(options.method, undefined);
    assert.equal(options.redirect, "error");
    if (url.endsWith("/api/ready")) {
      assert.equal(options.headers, undefined);
      return Response.json({ status: "ready" });
    }
    assert.equal(url, "http://127.0.0.1:3000/api/virtuals-acp/worker");
    assert.equal(options.headers.Authorization, "Bearer " + token);
    return Response.json(bridge);
  });
  assert.equal(calls.length, 2);
  assert.deepEqual(report.bridge, { status: "verified", scope: "one-live-canary-order", buyerCount: 1, pendingCount: 1, catalogMatches: true });
  assert.deepEqual(report.buyCloneTreasury, { base: "treasury-mismatch", robinhood: "treasury-mismatch" });
  assert.equal(report.routing.globalRequired, false);
  assert.equal(report.routing.privateRobinhoodSearchPilot, true);
  assert.equal(report.creditFundedAcp, "not-enabled");
  assert.equal(report.sellerClaims, "disabled");
  assert.equal(report.liveSignerAndSettlementVerified, false);
  assert.ok(!JSON.stringify(report).includes(token));
});

test("a wrong agent or a failed response cannot be reported as a verified bridge", async () => {
  for (const response of [Response.json({ ...bridge, provider: interim }), Response.json({}, { status: 404 })]) {
    const report = await acpRolloutReport(env, async url =>
      url.endsWith("/api/ready") ? Response.json({ status: "ready" }) : response);
    assert.equal(report.bridge.status, "unavailable");
    assert.equal(report.bridge.catalogMatches, false);
    assert.equal(report.bridge.pendingCount, null);
  }
});

test("does not try to read the worker without a valid token", async () => {
  const report = await acpRolloutReport({ ...env, CONTEXTKIT_ACP_WORKER_TOKEN: "invalid" }, async url => {
    assert.equal(url, "http://127.0.0.1:3000/api/ready");
    return Response.json({ status: "ready" });
  });
  assert.equal(report.bridge.status, "token-not-configured");
});
