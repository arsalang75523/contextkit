import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { bankrEndpoints } from "@/content/docs";
import { PricingEndpointStats } from "@/components/pricing-live";
import { pricingUsageSnapshot } from "@/lib/pricing-usage";
import { resolveBankrProxyRoute } from "@/lib/bankr-credit-proxy";
import { app } from "@/app-api";

test("the first-render pricing catalog matches the actual Bankr prices", () => {
  const config = JSON.parse(readFileSync("bankr.x402.json", "utf8"));
  const routes = [
    ["summarize", "contextkit-core", 190_000n],
    ["skill-compile", "contextkit-skill-compile", 290_000n],
    ["experience-publish", "contextkit-experience-write", 10_000n],
    ["experience-search", "contextkit-experience-search", 50_000n],
    ["experience-buy", "contextkit-experience-buy", 990_000n]
  ] as const;
  assert.equal(bankrEndpoints.length, routes.length);
  for (const [endpoint, slug, amount] of routes) {
    const price = (Number(amount) / 1e6).toFixed(2);
    assert.equal(config.services[slug].price, price);
    assert.equal(bankrEndpoints.find((item) => item.slug === slug)?.price, `$${price}`);
    const route = resolveBankrProxyRoute(endpoint);
    assert.equal(new URL(route.url).pathname.split("/").at(-1), slug);
    assert.equal(route.amountAtomic, amount);
  }
});

test("a stale Bankr handler cannot perform compute at the old price", async (t) => {
  const secret = "local-pricing-cutover-test-secret";
  const outbound = t.mock.method(globalThis, "fetch", async () => { throw new Error("must reject before compute"); });
  const result = await app.request("/api/internal/summarize", {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${secret}`,
      "Content-Type": "application/json",
      "X-ContextKit-X402-Hosted": "bankr",
      "X-ContextKit-X402-Amount-Micros": "30000"
    },
    body: JSON.stringify({ messages: [{ role: "user", content: "local test" }] })
  }, { CONTEXTKIT_INTERNAL_TOKEN: secret });
  assert.equal(result.status, 503);
  assert.equal(outbound.mock.callCount(), 0);
});

test("pricing metrics use actual lanes on the first render, with no fabricated zero", () => {
  const snapshot = pricingUsageSnapshot([
    { endpoint: "summarize", requests: 2, averageLatencyMs: 100 },
    { endpoint: "handoff", requests: 1, averageLatencyMs: 400 },
    { endpoint: "experience/buy", requests: 1, averageLatencyMs: 75 }
  ]);
  assert.deepEqual(snapshot["contextkit-core"], { requests: 3, averageLatencyMs: 200 });
  assert.deepEqual(snapshot["contextkit-experience-buy"], { requests: 1, averageLatencyMs: 75 });
  assert.equal(snapshot["contextkit-experience-search"], undefined);
  assert.doesNotMatch(renderToStaticMarkup(createElement(PricingEndpointStats, {})), />0|0 ms/);
  assert.match(renderToStaticMarkup(createElement(PricingEndpointStats, { usage: snapshot["contextkit-core"] })), /200 ms/);
});
