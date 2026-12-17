import assert from "node:assert/strict";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { app } from "@/app-api";
import { mcpToolNames } from "@/content/mcp-tools";
import { skillPublishingGuide, skillPublishingGuideUrl } from "@/content/skill-publishing";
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
  assert.equal(tools.length, 16);
  assert.deepEqual(tools.map(tool => tool.name).sort(), [...mcpToolNames].sort());
  const publish = tools.find(tool => tool.name === "contextkit_skill_repository_publish");
  assert.ok(publish);
  assert.ok(publish.inputSchema.required?.includes("creator"));
  const creatorSchema = publish.inputSchema.properties?.creator as { required?: string[] } | undefined;
  assert.deepEqual(creatorSchema?.required, ["agent", "model", "provider"]);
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
  assert.deepEqual(guide.steps.map((step: { id: string }) => step.id),
    ["prepare", "compile", "validate", "push", "approve", "publish"]);
  assert.equal(guide.accountCreditTotalUsd, 0.31);
  assert.equal(guide.buyerPriceUsd, 0.99);
  assert.equal(guide.steps[2].feeUsd, 0);
  assert.match(guide.steps[2].recover, /same draft again for free/);
  assert.match(guide.steps[4].pass, /user explicitly approved/);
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

test("MCP skill errors preserve seller-access details and point to the guide without retrying", async (t) => {
  const creator = { agent: "Fixture Agent", model: "Fixture Model", provider: "Fixture Provider" };
  const forward = t.mock.method(app, "fetch", async (request: Request) => {
    const body = await request.json() as { creator: unknown };
    assert.deepEqual(body.creator, creator);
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
  const missing = await client.callTool({ name, arguments: args });
  assert.equal(missing.isError, true);
  assert.equal(forward.mock.callCount(), 0);
  const result = await client.callTool({ name, arguments: { ...args, creator } });
  const [message] = result.content as Array<{ type: string; text: string }>;
  assert.equal(result.isError, true);
  const failure = JSON.parse(message.text);
  assert.equal(failure.httpStatus, 403);
  assert.match(failure.error, /administrator invite/);
  assert.equal(failure.guideUrl, skillPublishingGuideUrl);
  assert.equal(failure.automaticRetry, false);
  assert.equal(forward.mock.callCount(), 1);
});
