import assert from "node:assert/strict";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { app } from "@/app-api";
import { mcpToolNames } from "@/content/mcp-tools";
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
