import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { billingLanes, endpoints } from "@/content/docs";
import { mcpToolNames } from "@/content/mcp-tools";
import { agentDiscoveryManifest } from "@/lib/agent-discovery";
import { site } from "@/lib/site";
import { marketplaceRoutes } from "@/routes/marketplace";
import { ExperienceService } from "@/services/experience-service";

const indexes = ["llms.txt", "llms-full.txt"];
const topics = ["docs", "api-reference", "x402", "examples", "benchmarks"];
const read = (file: string) => readFileSync(`public/${file}`, "utf8");
const links = (file: string) => Array.from(read(file).matchAll(/\[[^\]]+\]\((https:\/\/[^\s)]+)\)/g), m => new URL(m[1]));

test("agent indexes link public discovery resources and Markdown companions link canonical pages", () => {
  const discovery = ["/ai-agents", "/mcp-guide", "/sitemap.xml", "/openapi.json", "/.well-known/contextkit.json", "/api/public/marketplace"];
  for (const file of indexes) {
    const urls = links(file).filter(url => url.origin === site.url);
    for (const path of [...discovery, ...topics.map(topic => `/${topic}.md`)]) {
      assert.ok(urls.some(url => url.pathname === path && !url.search), `${file}: missing ${path}`);
    }
    for (const { pathname } of urls) {
      assert.doesNotMatch(pathname, /^\/(?:dashboard|oauth|api\/(?:admin|internal|auth|dashboard|health|ready|analytics|webhooks))(?:\/|$)/);
    }
  }
  for (const topic of topics) {
    assert.ok(links(`${topic}.md`).some(url => url.href === `${site.url}/${topic}`), `Missing canonical page for ${topic}`);
  }
});

test("documented native and direct context prices match the service catalogs", () => {
  const expected = Object.fromEntries(billingLanes.map(({slug,price}) => [slug, price]));
  for (const file of [...indexes, "x402.md"]) {
    const rows = read(file).matchAll(/^\| `(contextkit-[\w-]+)` \| (\$\d+\.\d{2}) \|/gm);
    assert.deepEqual(Object.fromEntries(Array.from(rows, ([, slug, price]) => [slug, price])), expected, file);
  }
  const rows = read("api-reference.md").split("\n").filter(line => line.startsWith("| `POST "));
  for (const { method, path, price } of endpoints) {
    const row = rows.find(line => line.split("|")[1].includes(`\`${method} ${path}\``));
    assert.equal(row?.split("|")[2].trim(), price, path);
  }
});

test("the full MCP catalog matches the supported tool names", () => {
  const names = new Set(read("llms-full.txt").match(/\bcontextkit_[a-z_]+\b/g));
  assert.deepEqual(names, new Set(mcpToolNames));
});

test("machine-readable onboarding points to the native checkout catalog and does not advertise retired hosts", () => {
  const catalog = agentDiscoveryManifest.x402.catalog;
  assert.equal(catalog, site.url + "/api/public/native-x402");
  for (const file of [...indexes, "docs.md", "api-reference.md", "x402.md"]) {
    assert.ok(links(file).some(url => url.href === catalog), `Missing payment catalog link in ${file}`);
    assert.doesNotMatch(read(file), /bankr\.bot|bankr x402 call/i);
  }
});

test("agent discovery points to the same skill publishing checklist", () => {
  const { skillPublishingGuide: guide, skillPublishingMarkdown: markdown } = agentDiscoveryManifest.discovery.documentation;
  assert.equal(guide, site.url + "/mcp-guide#publish-a-skill");
  assert.equal(markdown, site.url + "/skill-publishing.md");
  for (const file of [...indexes, "docs.md", "api-reference.md"]) {
    assert.ok(links(file).some(url => url.href === guide), "Missing skill publishing guide in " + file);
    assert.ok(links(file).some(url => url.href === markdown), "Missing skill publishing Markdown in " + file);
  }
});

test("public GET search examples reach the marketplace handler with the documented filters", async (t) => {
  // Exercise the HTTP query parser without reading listings or connecting to storage.
  const catalog = t.mock.method(ExperienceService.prototype, "marketplace", async () => ({ results: [] }));
  const examples = new Set<string>();
  for (const file of [...indexes, "docs.md", "api-reference.md", "examples.md", "x402.md"]) {
    const matches = read(file).match(/\/api\/public\/marketplace\?[^\s"'`)]+/g);
    assert.ok(matches && matches.length > 0, `Missing public search example: ${file}`);
    for (const match of matches) examples.add(match);
  }
  for (const path of examples) {
    const { pathname, search, searchParams } = new URL(path, site.url);
    assert.ok(searchParams.get("q"), path);
    for (const key of searchParams.keys()) assert.ok(["q", "category", "sort", "featured", "limit"].includes(key), key);
    const response = await marketplaceRoutes.request(pathname.slice("/api".length) + search);
    assert.equal(response.status, 200);
    assert.deepEqual(catalog.mock.calls.at(-1)?.arguments[0], {
      query: searchParams.get("q"),
      category: searchParams.get("category") ?? undefined,
      sort: searchParams.get("sort") ?? "trending",
      featured: searchParams.get("featured") === "true",
      limit: Number(searchParams.get("limit") ?? 24)
    });
  }
});
