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
  const metric = { requests: 1, inputTokens: 60, outputTokens: 20, savedTokens: 40, averageLatencyMs: 75, paymentTotal: 0.99 };
  const lastRequestAt = "2026-12-05T13:30:00.000Z";
  const snapshot = pricingUsageSnapshot([
    { ...metric, endpoint: "summarize", requests: 2, inputTokens: 100, averageLatencyMs: 100, savedTokens: 80, paymentTotal: 0.002 },
    { ...metric, endpoint: "handoff", averageLatencyMs: 400, paymentTotal: 0.19, lastRequestAt },
    { ...metric, endpoint: "extract-profile", inputTokens: 20, outputTokens: 30, savedTokens: 0, averageLatencyMs: 200, paymentTotal: 0, lastRequestAt: "2026-12-01T09:15:00.000Z" },
    { ...metric, endpoint: "experience/buy" },
    { ...metric, endpoint: "experience/consider" },
    { ...metric, endpoint: "experience/publish", requests: 4 },
    { ...metric, endpoint: "skills/validate", requests: 2 },
    { ...metric, endpoint: "unrelated", requests: 999 }
  ]);
  assert.deepEqual(snapshot["contextkit-core"], {
    requests: 4, inputTokens: 180, outputTokens: 70, savedTokens: 120,
    averageReductionPercent: 61, averageLatencyMs: 200, paymentTotal: 0.192, lastRequestAt
  });
  assert.equal(snapshot["contextkit-experience-buy"]?.paymentTotal, 0.99);
  assert.equal(snapshot["contextkit-skill-compile"]?.requests, 1);
  assert.equal(snapshot["contextkit-experience-write"]?.requests, 6);
  assert.equal(snapshot["contextkit-experience-search"], undefined);
  const empty = renderToStaticMarkup(createElement(PricingEndpointStats, {}));
  const unavailable = renderToStaticMarkup(createElement(PricingEndpointStats, { usage: null }));
  assert.match(empty, /No requests recorded yet/);
  assert.match(unavailable, /Usage stats unavailable/);
  assert.doesNotMatch(empty + unavailable, />0|0 ms/);

  const html = renderToStaticMarkup(createElement(PricingEndpointStats, { usage: snapshot["contextkit-core"] }));
  for (const label of ["Recorded requests", "Recorded payments", "Input tokens", "Output tokens", "Saved tokens", "Token reduction", "Average latency", "Last request"]) {
    assert.ok(html.includes(label), `Missing first-render metric: ${label}`);
  }
  assert.match(html, />4</);
  assert.match(html, /200 ms/);
  assert.match(html, /\$0\.192/);
  assert.match(html, /61%/);
  assert.ok(html.includes(`dateTime="${lastRequestAt}"`));
});
