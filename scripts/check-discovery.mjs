import assert from "node:assert/strict";

// Anonymous, same-origin GETs only. Never follow a link to OAuth, MCP or a paid action.
async function checkDiscovery(base = "http://127.0.0.1:3000") {
  const origin = new URL(base);
  assert.ok(["http:", "https:"].includes(origin.protocol) && !origin.username && !origin.password, "Expected a public HTTP(S) origin");
  async function get(path, accept = "*/*", status = 200) {
    const response = await fetch(new URL(path, origin), {
      headers: { accept, "user-agent": "ContextKit-Discovery-Check" },
      redirect: "manual", signal: AbortSignal.timeout(15000)
    });
    assert.equal(response.status, status, `${path}: HTTP ${response.status}, expected ${status}`);
    return response;
  }

  const manifest = await (await get("/.well-known/contextkit.json")).json();
  assert.equal(manifest.format, "contextkit-agent-discovery");
  assert.equal(new Set(manifest.mcp.tools).size, 17);
  assert.ok(manifest.mcp.tools.includes("contextkit_skill_repair_evidence"), "Missing free evidence repair tool");
  assert.equal(manifest.version, 2);
  assert.equal(manifest.x402.protocolVersion, 2);
  assert.equal(manifest.x402.catalog, "https://contextkit.pro/api/public/native-x402");
  assert.equal(Object.hasOwn(manifest, "bankrX402"), false);
  const payments = await (await get("/api/public/native-x402")).json();
  assert.deepEqual(payments.networks.map(n => n.network), ["eip155:8453", "eip155:4663"]);
  assert.ok(payments.services.some(s => s.path === "/api/skills/compile" && s.accountRequired));
  if (!payments.acceptingPayments) assert.ok(payments.services.every(s => !s.url));
  assert.equal(manifest.discovery.marketplace.search.method, "GET");
  console.log("PASS anonymous manifest, MCP tools and native payment catalog");

  const mcpGuide = await (await get("/mcp-guide")).text();
  const publishing = new URL(manifest.discovery.documentation.skillPublishingGuide);
  assert.equal(publishing.href, "https://contextkit.pro/mcp-guide#publish-a-skill");
  const publishingFile = new URL(manifest.discovery.documentation.skillPublishingMarkdown);
  assert.equal(publishingFile.href, "https://contextkit.pro/skill-publishing.md");
  assert.ok(mcpGuide.includes('id="publish-a-skill"') && mcpGuide.includes('href="#publish-a-skill"'), "Missing skill publishing checklist or navigation");
  assert.ok(mcpGuide.includes('id="skill-agent-prompt"') && mcpGuide.includes('aria-label="Copy prompt"'), "Missing copyable skill publishing prompt");
  const prompt = mcpGuide.match(/<pre\b[^>]*aria-label="Copyable skill publishing prompt"[^>]*>\s*<code[^>]*>([\s\S]*?)<\/code>\s*<\/pre>/)?.[1];
  assert.ok(prompt?.startsWith("Call contextkit_get_agent_instructions") && prompt.includes(publishingFile.href) && prompt.length < 300, "Copy prompt must prefer MCP, with the public file as fallback");
  assert.ok(mcpGuide.includes("Do not call Compile before the real source files") && mcpGuide.includes("Example workspace structure"), "Missing local build and test gate");
  const buildStep = mcpGuide.indexOf("Create the real files");
  const testStep = mcpGuide.indexOf("Run tests and capture proof");
  const compileStep = mcpGuide.indexOf("Save a private draft");
  assert.ok(buildStep >= 0 && buildStep < testStep && testStep < compileStep, "Build and test must precede Compile");
  console.log("PASS skill publishing checklist and copyable prompt");
  const fileResponse = await get(publishingFile.pathname, "text/markdown");
  assert.match(fileResponse.headers.get("content-type") ?? "", /^text\/markdown\b/);
  assert.match(fileResponse.headers.get("cache-control") ?? "", /no-store/);
  const instructions = await fileResponse.text();
  assert.match(instructions, /^# ContextKit skill publishing instructions\b/);
  assert.deepEqual([...instructions.matchAll(/^### (\d+)\. /gm)].map(([, number]) => Number(number)), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.match(instructions, /Do not call Compile before the real source files/);
  assert.match(instructions, /tests\/skill\.test\.mjs/);
  assert.match(instructions, /Never automatically repeat a paid call/);
  assert.match(instructions, /Publish only if the user explicitly approves/);
  assert.match(instructions, /Free evidence repair for a saved draft/);
  assert.match(instructions, /contextkit_skill_repair_evidence/);
  console.log("PASS public skill publishing Markdown: all nine checkpoints, no login or payment");

  const policy = await (await get("/robots.txt")).text();
  assert.match(policy, /^Disallow: \/mcp\$$/m);
  assert.match(policy, /^Sitemap: https:\/\/contextkit\.pro\/sitemap\.xml$/m);
  const xml = await (await get("/sitemap.xml")).text();
  const urls = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => new URL(match[1]));
  assert.ok(urls.some(url => url.pathname === "/ai-agents") && urls.some(url => url.pathname === "/mcp-guide"), "Public guides missing");
  assert.ok(urls.every(url => url.origin === "https://contextkit.pro" && !url.search && !url.hash &&
    !/^\/(?:dashboard|api|oauth|mcp|share|share-card)(?:\/|$)/.test(url.pathname)), "Noncanonical or operational sitemap entry");
  console.log("PASS robots and canonical sitemap");

  const home = await get("/");
  assert.equal(home.headers.has("x-contextkit-preview-rewrite"), false);
  const homeHtml = await home.text();
  const head = homeHtml.match(/<head\b[^>]*>([\s\S]*?)<\/head>/i)?.[1] ?? "";
  assert.ok(head.match(/<meta\b[^>]*name="virtual-protocol-site-verification"[^>]*>/i)?.[0]
    ?.includes('content="5d0c5d204028377f524a167be1a43019"'), "Missing Virtuals verification in the homepage head");
  console.log("PASS Virtuals domain verification meta tag");
  assert.match(homeHtml, /href="\/ai-agents"/);
  assert.match(homeHtml, /\/brand\/contextkit-logo-180\.png/);
  assert.match(homeHtml, /\/brand\/contextkit-logo-32\.png/);
  const logoResponse = await get("/brand/contextkit-logo.png", "image/png");
  assert.match(logoResponse.headers.get("content-type") ?? "", /^image\/png\b/);
  const logo = Buffer.from(await logoResponse.arrayBuffer());
  assert.deepEqual([logo.readUInt32BE(16), logo.readUInt32BE(20)], [500, 500]);
  console.log("PASS new ContextKit brand logo and favicon");
  const html = await get("/docs", "text/html");
  assert.ok((html.headers.get("vary") ?? "").split(",").some(value => value.trim().toLowerCase() === "accept") ||
    /no-store/i.test(html.headers.get("cache-control") ?? ""), "HTML cache must vary on Accept or use no-store");
  const guide = await get("/docs", "text/markdown");
  assert.equal(guide.headers.get("content-location"), "/docs.md");
  assert.match(guide.headers.get("content-type") ?? "", /text\/markdown/);
  assert.match(guide.headers.get("cache-control") ?? "", /no-store/);
  const markdown = await get("/docs.md");
  assert.equal(await guide.text(), await markdown.text(), "Negotiated guide differs from the direct Markdown file");
  assert.match(markdown.headers.get("content-type") ?? "", /text\/markdown/);
  assert.match(markdown.headers.get("link") ?? "", /<\/docs>; rel="canonical"/);
  const login = await get("/dashboard/login", "text/html");
  assert.match(login.headers.get("x-robots-tag") ?? "", /noindex/);
  console.log("PASS home, Markdown alternate and login noindex");

  const spec = await (await get("/openapi.json")).json();
  assert.ok(spec.paths?.["/api/public/marketplace"]?.get);
  const evidenceRepair = spec.paths?.["/api/skills/repair-evidence"]?.post;
  assert.ok(evidenceRepair?.responses?.["200"] && !evidenceRepair.responses["402"], "Evidence repair must be documented as a free operation");
  const compileModel = spec.paths?.["/api/skills/compile"]?.post?.requestBody?.content?.["application/json"]?.schema?.properties?.llmModel;
  const publishSchema = spec.paths?.["/api/skills/publish"]?.post?.requestBody?.content?.["application/json"]?.schema;
  assert.ok(compileModel?.type === "string" && publishSchema?.properties?.llmModel && !publishSchema.required?.includes("llmModel"), "The LLM model is collected at compile and reused at publish");
  const results = await (await get("/api/public/marketplace?q=handoff&limit=1")).json();
  assert.ok(Array.isArray(results.results) && results.count === results.results.length);
  console.log("PASS anonymous marketplace search and OpenAPI contract");
}

checkDiscovery(process.argv[2]).catch(error => {
  console.error("Discovery check failed:", error.message);
  process.exitCode = 1;
});
