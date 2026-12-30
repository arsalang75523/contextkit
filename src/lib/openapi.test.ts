import assert from "node:assert/strict";
import test from "node:test";
import { agentDiscoveryManifest, agentDiscoveryPath } from "@/lib/agent-discovery";
import { createOpenApiDocument } from "@/lib/openapi";
import { skillPreCompileGate, skillPublishingSteps } from "@/content/skill-publishing";

test("publishes the operations contracts and the launched token status", () => {
  const { paths } = createOpenApiDocument();

  const expected = [
    ["/api/health", "get"],
    ["/api/ready", "get"],
    ["/api/public/launch-readiness", "get"],
    ["/api/skills/access", "post"],
    ["/api/dashboard/skills/library", "get"],
    ["/api/dashboard/skills/{skillId}/lifecycle", "post"],
    ["/api/admin/skills/{skillId}/moderation", "post"],
    ["/api/dashboard/payout/wallet/challenge", "post"],
    ["/api/dashboard/payout/wallet/verify", "post"],
    ["/api/dashboard/payout/request", "post"],
    ["/api/admin/payouts", "get"],
    ["/api/admin/payouts/{payoutId}", "post"]
  ] as const;

  for (const [path, method] of expected) {
    assert.ok(paths?.[path]?.[method], `${method.toUpperCase()} ${path} must be documented`);
  }

  const response = paths?.["/api/public/launch-readiness"]?.get?.responses?.["200"];
  assert.ok(response && "content" in response);
  const schema = response.content?.["application/json"]?.schema;
  assert.ok(schema && "properties" in schema);
  assert.deepEqual(schema.properties?.tokenLaunch, { type: "string", enum: ["launched"] });
});

test("Marketplace purchases require an account API key", () => {
  const {paths} = createOpenApiDocument();
  for (const path of ["/api/skills/buy", "/api/skills/clone"]) {
    assert.deepEqual(paths?.[path]?.post?.security, [{ApiKeyAuth:[]}]);
  }
});

test("the claim API advertises USDC precision rather than a dollar threshold", () => {
  const op = createOpenApiDocument().paths?.["/api/dashboard/payout/request"]?.post;
  const body = op?.requestBody;
  assert.ok(body && "content" in body);
  const schema = body.content["application/json"]?.schema;
  assert.ok(schema && "properties" in schema);
  const amount = schema.properties?.amountUsd;
  assert.ok(amount && "minimum" in amount);
  assert.equal(amount.minimum, 0.000001);
  assert.equal(amount.multipleOf, 0.000001);
  assert.equal(amount.example, 0.8);
});

test("legacy invoice creation is retired while historical status remains owner-only", () => {
  const { paths } = createOpenApiDocument();
  const create = paths?.["/api/auth/credits/top-ups"]?.post;
  const status = paths?.["/api/auth/credits/top-ups/{id}"]?.get;
  assert.deepEqual(create?.security, [{ ApiKeyAuth: [] }]);
  assert.deepEqual(status?.security, [{ ApiKeyAuth: [] }]);
  assert.ok(create?.responses?.["410"]);
  assert.equal(create?.responses?.["201"], undefined);
  assert.match(JSON.stringify(status?.responses?.["200"]), /awaiting_payment.*pending.*credited.*expired/);
  assert.doesNotMatch(JSON.stringify(status?.responses?.["200"]), /paymentToken/);
  assert.equal(paths?.["/api/internal/credits/top-ups/bankr"], undefined);
});

test("the native x402 preview documents wallet-only core/search, account-owned Marketplace writes and resumable payments", () => {
  const { paths } = createOpenApiDocument();
  for (const path of ["/api/x402/summarize", "/api/x402/compress-context", "/api/x402/handoff", "/api/x402/extract-profile", "/api/x402/memory-enrichment", "/api/x402/skills/search", "/api/x402/skills/inspect"]) {
    const op = paths?.[path]?.post;
    assert.deepEqual(op?.security, [{}, { ApiKeyAuth: [] }]);
    assert.match(JSON.stringify(op?.responses?.["402"]), /"contextkit-operation"/);
    assert.match(JSON.stringify(op?.responses?.["202"]), /pending.*funded.*executing/);
  }
  for (const path of ["/api/skills/compile", "/api/skills/push", "/api/skills/publish", "/api/skills/buy", "/api/skills/clone"]) {
    const op = paths?.[path]?.post;
    assert.deepEqual(op?.security, [{ ApiKeyAuth: [] }]);
    assert.match(JSON.stringify(op?.parameters), /"name":"X-ContextKit-Operation-Token"/);
  }
  const status = paths?.["/api/x402/operations/{id}"]?.get;
  assert.match(JSON.stringify(status?.parameters), /"name":"X-ContextKit-Operation-Token"/);
  assert.doesNotMatch(JSON.stringify(status?.responses?.["200"]), /resumeToken/);
  const invoices = paths?.["/api/auth/credits/native-top-ups"]?.post;
  assert.deepEqual(invoices?.security, [{ ApiKeyAuth: [] }]);
  assert.match(invoices?.description ?? "", /staging-only/);
  assert.match(JSON.stringify(invoices?.parameters), /"name":"Idempotency-Key"/);
  const quote = paths?.["/api/auth/credits/native-top-ups/{id}/pay"]?.post;
  assert.match(JSON.stringify(quote?.responses?.["402"]), /"contextkit-invoice".*"authorizationNonce"/);
  assert.match(JSON.stringify(quote?.responses?.["402"]), /eip155:8453.*eip155:4663/);
  assert.ok(paths?.["/api/auth/credits/native-top-ups/{id}"]?.get);
});

test("documents free validation and included review of the exact digest", () => {
  const { paths } = createOpenApiDocument();
  const compile = paths?.["/api/skills/compile"]?.post;
  assert.ok(compile?.description?.includes(skillPreCompileGate));
  assert.match(compile?.description ?? "", /free POST \/api\/skills\/repair-evidence/);
  const report = JSON.stringify(compile?.responses?.["200"]);
  assert.ok(report.includes(JSON.stringify(skillPublishingSteps.map(step => step.id))), "progress must use the same stages as the guide");
  const validation = paths?.["/api/skills/validate"]?.post;
  assert.deepEqual(validation?.security, [{ ApiKeyAuth: [] }]);
  assert.equal(validation?.responses?.["402"], undefined);
  for (const status of ["200", "422"]) {
    const report = JSON.stringify(validation?.responses?.[status]);
    assert.match(report, /"writeEligible"/);
    assert.match(report, /"findings"/);
    assert.match(report, /"publishingProgress"/);
  }
  assert.match(validation?.externalDocs?.url ?? "", /\/mcp-guide#publish-a-skill$/);
  const repair = paths?.["/api/skills/repair-evidence"]?.post;
  assert.deepEqual(repair?.security, [{ ApiKeyAuth: [] }, { HostedDraftToken: [] }]);
  assert.equal(repair?.responses?.["402"], undefined);
  const repairRequest = repair?.requestBody;
  assert.ok(repairRequest && "content" in repairRequest);
  const repairSchema = repairRequest.content["application/json"]?.schema;
  assert.ok(repairSchema && "required" in repairSchema);
  assert.deepEqual(repairSchema.required, ["skillId", "messages", "testCases"]);
  for (const status of ["200", "422"]) {
    assert.match(JSON.stringify(repair?.responses?.[status]), /"creditChargedUsd".*"validation"/);
  }
  const review = paths?.["/api/skills/review"]?.post;
  assert.match(JSON.stringify(review), /expectedDigest/);
  assert.match(JSON.stringify(review), /maxPriceUsd/);
  assert.match(review?.summary ?? "", /no additional charge/);
  assert.equal(review?.responses?.["402"], undefined);
  const request = review?.requestBody;
  assert.ok(request && "content" in request);
  const schema = request.content["application/json"]?.schema;
  assert.ok(schema && "required" in schema);
  assert.ok(schema.required?.includes("expectedDigest"));
  assert.ok(!schema.required?.includes("maxPriceUsd"));
  assert.ok(paths?.["/api/skills/review/quote"]?.post);
  assert.ok(paths?.["/api/skills/review/status"]?.post);
});

const { marketplace } = agentDiscoveryManifest.discovery;
const searchPath = new URL(marketplace.search.url).pathname;
const previewPath = decodeURIComponent(new URL(marketplace.preview.urlTemplate).pathname);
const reviewsPath = previewPath + "/reviews";

test("compilation records the generating LLM model, publication reuses it, and legacy previews may omit it", () => {
  const { paths } = createOpenApiDocument();
  for (const path of ["/api/skills/compile", "/api/skills/publish"]) {
    const op = paths?.[path]?.post;
    const request = op?.requestBody;
    assert.ok(request && "content" in request);
    const schema = request.content["application/json"]?.schema;
    assert.ok(schema && "properties" in schema);
    const model = schema.properties?.llmModel;
    assert.ok(model && "type" in model && model.type === "string");
    assert.match(op?.description ?? "", /newly compiled saved skill must include llmModel/);
    if (path.endsWith("publish")) assert.ok(!schema.required?.includes("llmModel"));
  }

  const response = paths?.[previewPath]?.get?.responses?.["200"];
  assert.ok(response && "content" in response);
  const body = response.content?.["application/json"]?.schema;
  assert.ok(body && "properties" in body);
  const listing = body.properties?.listing;
  assert.ok(listing && "properties" in listing);
  assert.ok(listing.properties?.llmModel);
  assert.ok(!listing.required?.includes("llmModel"));
  assert.doesNotMatch(JSON.stringify(listing), /publicEmail/);
});

test("anonymous discovery operations describe public JSON results and only visible skill reads have a 404", () => {
  const { paths } = createOpenApiDocument();
  const cases = [
    [agentDiscoveryPath, "getAgentDiscoveryManifest", ["200"], ["format", "discovery", "mcp", "x402"]],
    [searchPath, "searchPublicMarketplace", ["200"], ["results", "count", "categories", "filters"]],
    [previewPath, "getPublicSkillPreview", ["200", "404"], ["listing"]],
    [reviewsPath, "listPublicSkillReviews", ["200", "404"], ["reviews", "count"]]
  ] as const;
  for (const [path, operationId, statuses, fields] of cases) {
    const item = paths?.[path];
    assert.ok(item?.get, path);
    assert.deepEqual(Object.keys(item), ["get"]);
    assert.equal(item.get.operationId, operationId);
    assert.deepEqual(item.get.security, []);
    assert.equal(item.get.requestBody, undefined);
    assert.deepEqual(Object.keys(item.get.responses ?? {}), statuses);
    const ok = item.get.responses?.["200"];
    assert.ok(ok && "content" in ok);
    const schema = ok.content?.["application/json"]?.schema;
    assert.ok(schema && "properties" in schema);
    for (const field of fields) assert.ok(schema.properties?.[field], `${path}: ${field}`);

    const serialized = JSON.stringify(item.get.responses);
    assert.doesNotMatch(serialized, /"additionalProperties":false|"(?:ownerId|reviewerId|publishToken|skillMarkdown|installBundle)":/);
    const notFound = item.get.responses?.["404"];
    if (notFound) {
      assert.ok("description" in notFound);
      assert.match(notFound.description, /public listing/);
      assert.match(JSON.stringify(notFound.content), /"skill_not_found"/);
    }
  }
  assert.ok(paths?.["/api/skills/search"]?.post?.responses?.["402"], "authenticated paid search is separate");
});

test("anonymous search uses the manifest query contract, and preview/reviews use the returned skill ID", () => {
  const { paths } = createOpenApiDocument();
  const withoutDescription = (schema: object) =>
    Object.fromEntries(Object.entries(schema).filter(([key]) => key !== "description"));
  const parameters = (path: string) => {
    const operation = paths?.[path]?.get;
    assert.ok(operation, path);
    return Object.fromEntries((operation.parameters ?? []).map((param) => {
      assert.ok("name" in param && param.schema);
      return [param.name, { in: param.in, required: param.required, ...withoutDescription(param.schema) }];
    }));
  };
  assert.deepEqual(parameters(agentDiscoveryPath), {});
  assert.deepEqual(parameters(searchPath), Object.fromEntries(Object.entries(marketplace.search.parameters).map(
    ([name, schema]) => [name, { in: "query", required: false, ...withoutDescription(schema) }]
  )));
  const skillId = { in: "path", required: true, type: "string", pattern: "^exp_[a-f0-9]{24}$" };
  assert.deepEqual(parameters(previewPath), { skillId });
  assert.deepEqual(parameters(reviewsPath), {
    skillId, limit: { in: "query", required: false, type: "integer", minimum: 1, maximum: 100, default: 20 }
  });
});
