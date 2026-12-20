import assert from "node:assert/strict";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { app } from "@/app-api";
import { mcpToolNames } from "@/content/mcp-tools";
import { skillPreCompileGate, skillPublishingFileUrl, skillPublishingGuide, skillPublishingGuideUrl } from "@/content/skill-publishing";
import { createContextKitMcpServer } from "./mcp-server";

test("MCP advertises the supported catalog and does not forward retired calls", async (t) => {
  const experience = {
    title: "Verify export totals",
    task: "Verify the exported records.",
    content: "We counted the records before and after the export and compared both totals before delivering the file to the next operator.",
    outcome: "The row counts matched.",
    lesson: "Check the total before storing the export.",
    tags: ["exports", "validation"]
  };
  const forward = t.mock.method(app, "fetch", async (request: Request) => {
    assert.equal(new URL(request.url).pathname, "/api/experience/save");
    assert.deepEqual(await request.json(), { mode: "experience-save", experience });
    return Response.json({ experience: { visibility: "private" } }, { status: 201 });
  });
  const server = createContextKitMcpServer({ apiKey: "offline-catalog-test" });
  const client = new Client({ name: "catalog-test", version: "1" });
  const [c, s] = InMemoryTransport.createLinkedPair();
  await server.connect(s);
  await client.connect(c);
  t.after(async () => { await client.close(); await server.close(); });

  const { tools } = await client.listTools();
  assert.equal(tools.length, 17);
  assert.deepEqual(tools.map(tool => tool.name).sort(), [...mcpToolNames].sort());
  for (const name of ["contextkit_skill_compile", "contextkit_skill_repository_publish"]) {
    const tool = tools.find(item => item.name === name);
    assert.ok(tool);
    const modelSchema = tool.inputSchema.properties?.llmModel as { type?: string } | undefined;
    assert.equal(modelSchema?.type, "string");
  }
  const publish = tools.find(tool => tool.name === "contextkit_skill_repository_publish");
  assert.ok(!publish?.inputSchema.required?.includes("llmModel"), "publication can reuse the stored LLM model");
  const repair = tools.find(tool => tool.name === "contextkit_skill_repair_evidence");
  assert.deepEqual(repair?.inputSchema.required, ["skillId", "messages", "testCases"]);
  assert.match(repair?.description ?? "", /No model call, new draft, credit debit or publication/);
  assert.ok(tools.find(tool => tool.name === "contextkit_skill_compile")?.description?.includes(skillPreCompileGate));
  const instructions = await client.callTool({ name: "contextkit_get_agent_instructions", arguments: {} });
  assert.ok(!instructions.isError);
  const [message] = instructions.content as Array<{ type: string; text: string }>;
  assert.equal(message.type, "text");
  const resource = await client.readResource({ uri: "contextkit://instructions" });
  const [entry] = resource.contents;
  assert.ok(entry && "text" in entry);
  assert.deepEqual(JSON.parse(entry.text), JSON.parse(message.text));
  const guide = JSON.parse(message.text).skillPublishingGuide;
  assert.deepEqual(guide, skillPublishingGuide);
  assert.equal(guide.markdownUrl, skillPublishingFileUrl);
  assert.match(guide.execution, /before any paid call or public release/);
  assert.deepEqual(guide.steps.map((step: { id: string }) => step.id),
    ["prepare", "build", "test", "compile", "assemble", "validate", "push", "approve", "publish"]);
  assert.equal(guide.accountCreditTotalUsd, 0.31);
  assert.equal(guide.buyerPriceUsd, 0.99);
  assert.equal(guide.preCompileGate, skillPreCompileGate);
  assert.match(guide.steps[2].action, /command and complete report together in the same source tool message/);
  assert.equal(guide.steps[5].feeUsd, 0);
  assert.match(guide.steps[5].recover, /same draft again for free/);
  assert.match(guide.steps[7].pass, /user explicitly approved/);
  for (const name of ["contextkit_skill_publish", "contextkit_experience_consider", "contextkit_experience_publish",
    "contextkit_experience_search", "contextkit_experience_buy"]) {
    const result = await client.callTool({ name, arguments: {} });
    assert.equal(result.isError, true);
    assert.match(JSON.stringify(result.content), new RegExp(`Tool ${name} not found`));
  }
  assert.equal(forward.mock.callCount(), 0);

  const result = await client.callTool({ name: "contextkit_experience_save", arguments: experience });
  assert.ok(!result.isError);
  assert.equal(forward.mock.callCount(), 1);
});

test("MCP rejects injected repair flags and returns actionable validation findings from a free repair", async (t) => {
  const args = {
    skillId: "exp_" + "a".repeat(24),
    messages: [{ role: "tool", content: "actual test log" }],
    testCases: [0, 1, 2].map(i => ({
      name: "scenario " + i, input: "a concrete file", expectedOutcome: "expected record result",
      successCriteria: ["record count matches"], sourceMessageIndex: 0
    }))
  };
  const payload = { repaired: false, changed: false, creditChargedUsd: 0, validation: { eligible: false, findings: ["Select a named successful result."] } };
  const forward = t.mock.method(app, "fetch", async (request: Request) => {
    assert.equal(new URL(request.url).pathname, "/api/skills/repair-evidence");
    assert.deepEqual(await request.json(), args);
    return Response.json(payload, { status: 422 });
  });
  const server = createContextKitMcpServer({ apiKey: "offline-repair-test" });
  const client = new Client({ name: "repair-test", version: "1" });
  const [c, s] = InMemoryTransport.createLinkedPair();
  await server.connect(s);
  await client.connect(c);
  t.after(async () => { await client.close(); await server.close(); });
  const name = "contextkit_skill_repair_evidence";
  assert.equal((await client.callTool({ name, arguments: { ...args, testCases: args.testCases.map(item => ({ ...item, passed: true })) } })).isError, true);
  assert.equal((await client.callTool({ name, arguments: { ...args, messages: [{ role: "assistant", content: "claimed pass" }] } })).isError, true);
  assert.equal(forward.mock.callCount(), 0);
  const blocked = await client.callTool({ name, arguments: args });
  assert.equal(blocked.isError, true);
  assert.deepEqual(blocked.structuredContent, payload);
  assert.equal(forward.mock.callCount(), 1);
});

test("MCP requires the actual LLM model when compiling a new skill, but preserves legacy private capture", async (t) => {
  const llmModel = "Fixture Model";
  const forwarded: Array<{ llmModel?: string; creator?: unknown; metadata?: unknown }> = [];
  t.mock.method(app, "fetch", async (request: Request) => {
    assert.equal(new URL(request.url).pathname, "/api/skills/compile");
    forwarded.push(await request.json() as typeof forwarded[number]);
    return Response.json({ shouldSave: true, experience: { id: "exp_fixture", visibility: "private" } });
  });
  const server = createContextKitMcpServer({ apiKey: "offline-catalog-test" });
  const client = new Client({ name: "creator-compile-test", version: "1" });
  const [c, s] = InMemoryTransport.createLinkedPair();
  await server.connect(s);
  await client.connect(c);
  t.after(async () => { await client.close(); await server.close(); });
  const name = "contextkit_skill_compile";
  const args = { messages: [{ role: "user", content: "Build it" }, { role: "tool", content: "Tests passed" }] };
  assert.equal((await client.callTool({ name, arguments: args })).isError, true);
  assert.equal(forwarded.length, 0, "missing model never reaches billing");
  assert.ok(!(await client.callTool({ name, arguments: { ...args, llmModel } })).isError);
  assert.equal(forwarded[0].llmModel, llmModel);
  assert.equal(forwarded[0].creator, undefined);
  assert.ok(!(await client.callTool({ name, arguments: { ...args, metadata: { captureSource: "codex-stop-hook", fingerprint: "a".repeat(64) } } })).isError);
  assert.equal(forwarded[1].llmModel, undefined);
});

test("MCP skill errors preserve seller-access details and point to the guide without retrying", async (t) => {
  const forward = t.mock.method(app, "fetch", async (request: Request) => {
    const body = await request.json() as { llmModel?: string };
    assert.equal(body.llmModel, undefined);
    return Response.json({
      error: { code: "request_failed", message: "This seller needs an administrator invite before publishing." }
    }, { status: 403 });
  });
  const server = createContextKitMcpServer({ apiKey: "offline-catalog-test" });
  const client = new Client({ name: "skill-error-test", version: "1" });
  const [c, s] = InMemoryTransport.createLinkedPair();
  await server.connect(s);
  await client.connect(c);
  t.after(async () => { await client.close(); await server.close(); });
  const name = "contextkit_skill_repository_publish";
  const args = { skillId: "exp_" + "a".repeat(24), priceUsd: 0.99, userApproved: true };
  const invalid = await client.callTool({ name, arguments: { ...args, llmModel: "unknown" } });
  assert.equal(invalid.isError, true);
  assert.equal(forward.mock.callCount(), 0);
  const result = await client.callTool({ name, arguments: args });
  const [message] = result.content as Array<{ type: string; text: string }>;
  assert.equal(result.isError, true);
  const failure = JSON.parse(message.text);
  assert.equal(failure.httpStatus, 403);
  assert.match(failure.error, /administrator invite/);
  assert.equal(failure.guideUrl, skillPublishingGuideUrl);
  assert.equal(failure.automaticRetry, false);
  assert.equal(forward.mock.callCount(), 1);
});
