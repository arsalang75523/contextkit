import assert from "node:assert/strict";
import test from "node:test";
import { app } from "@/app-api";
import { POST as postMcp } from "@/app/mcp/route";
import { ApiKeyService } from "@/services/api-key-service";
import { AppKV } from "@/storage/app-kv";
import { mcpUpstreamFailure } from "./mcp-upstream-error";

const requestId = "req_000000000000000000000001";

test("MCP reports known failures without provider text, unverified refunds or automatic retries", () => {
  const privateText = "private-fixture-do-not-echo";
  for (const [status, code, reason] of [
    [502, "llm_invalid_response", "model_refused"], [504, "llm_timeout", "inference_deadline"],
    [503, "llm_credits_unavailable", undefined], [503, "llm_gateway_unavailable", undefined]
  ] as const) {
    const failure = mcpUpstreamFailure(requestId, new Response(null, { status }),
      { error: { code, reason, requestId: privateText, message: privateText, details: [privateText] } });
    assert.equal(failure.code, code);
    assert.equal(failure.reason, reason);
    assert.equal(failure.httpStatus, status);
    assert.equal(failure.requestId, requestId);
    assert.equal(failure.creditChargedUsd, undefined);
    assert.equal(failure.automaticRetry, false);
    assert.doesNotMatch(JSON.stringify(failure), /private-fixture|retry shortly/i);
  }
  const response = new Response(null, { status: 502, headers: { "X-ContextKit-Credit-Charged": "0" } });
  for (const error of [null, privateText, { code: privateText }, { code: "llm_timeout", reason: privateText }]) {
    const failure = mcpUpstreamFailure(requestId, response, { error });
    assert.equal(failure.code, "request_failed");
    assert.equal(failure.creditChargedUsd, undefined);
    assert.doesNotMatch(JSON.stringify(failure), /private-fixture/);
  }
  const invalidReason = mcpUpstreamFailure(requestId, response, { error: { code: "llm_invalid_response", reason: privateText } });
  assert.equal(invalidReason.reason, undefined);
  assert.equal(mcpUpstreamFailure(requestId).code, "response_unavailable");
});

test("the MCP HTTP response header and tool error identify the actual API request", async (t) => {
  t.mock.method(ApiKeyService.prototype, "authenticate", async () => ({ id: "fixture", scopes: ["context:write"] }));
  t.mock.method(AppKV.prototype, "increment", async () => 1);
  const ids: string[] = [];
  t.mock.method(app, "fetch", async (req: Request) => {
    ids.push(req.headers.get("x-request-id")!);
    return new Response("private-fixture-not-json", { status: 502 });
  });
  const response = await postMcp(new Request("https://contextkit.pro/mcp", {
    method: "POST", headers: { Host: "contextkit.pro", Accept: "application/json, text/event-stream",
      "Content-Type": "application/json", Authorization: "Bearer fixture", "X-Request-Id": "caller-chosen" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: {
      name: "contextkit_skill_compile", arguments: { llmModel: "Fixture Model", messages: [
        { role: "user", content: "Plan a CSV import." }, { role: "assistant", content: "No work has started." }
      ] }
    } })
  }));
  assert.equal(response.status, 200); // JSON-RPC transport succeeded; the tool did not.
  const transportId = response.headers.get("x-request-id");
  assert.match(transportId ?? "", /^req_[a-f0-9]{24}$/);
  assert.deepEqual(ids, [transportId]);
  const { result } = await response.json() as { result: { isError: boolean; content: Array<{ text: string }> } };
  assert.equal(result.isError, true);
  const detail = JSON.parse(result.content[0].text);
  assert.equal(detail.requestId, transportId);
  assert.equal(detail.httpStatus, 502);
  assert.equal(detail.automaticRetry, false);
  assert.doesNotMatch(result.content[0].text, /private-fixture|caller-chosen/);
});
