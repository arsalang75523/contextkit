import assert from "node:assert/strict";
import test from "node:test";
import { runSmokeTest } from "./smoke-test.mjs";

function fixture({ degraded = false, status = 200, invalidJson = false, tokenLaunch = "launched" } = {}) {
  const calls = [];
  const documents = {
    "/api/health": { name: "ContextKit", status: "ok" },
    "/api/ready": { status: degraded ? "degraded" : "ready", checks: { storage: { status: "ok" }, configuration: { bankrLlm: !degraded } } },
    "/openapi.json": { openapi: "3.0.0", paths: { "/api/summarize": { post: {} }, "/api/handoff": { post: {} } } },
    "/api/public/launch-readiness": { gates: [{ passed: false }], tokenLaunch },
    "/api/summarize": { mode: "compact", compact: "Deployment validation is complete.", state: { goal: "Verify deployment" } }
  };
  return {
    calls,
    fetchImplementation: async (url, options) => {
      calls.push({ url, options });
      return invalidJson ? new Response("<html>proxy error</html>") : Response.json(documents[url.pathname], { status });
    }
  };
}

test("default smoke checks readiness without making paid requests", async () => {
  const client = fixture();
  await runSmokeTest({ ...client, report() {} });
  assert.equal(client.calls.length, 4);
  assert.ok(client.calls.every(({ options }) => !options.method && !options.headers));
});

test("smoke fails on degraded readiness even when HTTP status is 200", async () => {
  await assert.rejects(runSmokeTest({ ...fixture({ degraded: true }), report() {} }), /response contract failed/);
});

test("smoke rejects a deployment that still reports the prelaunch token status", async () => {
  await assert.rejects(
    runSmokeTest({ ...fixture({ tokenLaunch: "not-started" }), report() {} }),
    /\/api\/public\/launch-readiness: response contract failed/
  );
});

test("smoke fails on HTTP errors and non-JSON proxy responses", async () => {
  await assert.rejects(runSmokeTest({ ...fixture({ status: 503 }), report() {} }), /HTTP 503/);
  await assert.rejects(runSmokeTest({ ...fixture({ invalidJson: true }), report() {} }), /expected a JSON response/);
});

test("paid smoke requires credentials before making any request", async () => {
  const client = fixture();
  await assert.rejects(runSmokeTest({ ...client, paid: true, report() {} }), /requires CONTEXTKIT_API_KEY/);
  assert.equal(client.calls.length, 0);
});

test("paid smoke uses account credits and never sends a legacy payment payload", async () => {
  const client = fixture();
  await runSmokeTest({ ...client, paid: true, apiKey: "ck_test_example", report() {} });
  const request = client.calls.at(-1);
  assert.equal(request.url.pathname, "/api/summarize");
  assert.equal(request.options.headers.Authorization, "Bearer ck_test_example");
  assert.equal(request.options.headers["X-Payment"], undefined);
  assert.equal(request.options.redirect, "error");
});
