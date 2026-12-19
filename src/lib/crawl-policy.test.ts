import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import robots from "@/app/robots";
import sitemap from "@/app/sitemap";
import { skillPublishingFilePath } from "@/content/skill-publishing";
import { middleware } from "@/middleware";
import { ExperienceService } from "@/services/experience-service";
import { canonicalPagePaths, markdownAlternates, prefersMarkdown } from "./crawl-policy";
import { site } from "./site";

test("all search agents can read public guides and search, but not app operations", () => {
  const { rules } = robots();
  assert.ok(Array.isArray(rules) && rules.length === 1);
  const rule = rules[0]!;
  assert.equal(rule.userAgent, "*");
  assert.ok(Array.isArray(rule.allow) && Array.isArray(rule.disallow));
  const patterns = [...rule.allow.map(path => ({ path, allow: true })), ...rule.disallow.map(path => ({ path, allow: false }))]
    .sort((a, b) => b.path.length - a.path.length);
  function canCrawl(url: string) {
    return patterns.find(({ path }) => path.endsWith("$") ? url === path.slice(0, -1) : url.startsWith(path))?.allow ?? true;
  }
  for (const url of [...canonicalPagePaths, ...markdownAlternates.values(), skillPublishingFilePath, "/.well-known/contextkit.json",
    "/.well-known/oauth-protected-resource/mcp", "/api/public/marketplace?q=agent", "/api/public/skills/exp_example"]) {
    assert.equal(canCrawl(url), true, url);
  }
  for (const url of ["/dashboard", "/dashboard?tab=keys", "/dashboard/profile", "/mcp", "/mcp?session=x", "/mcp/",
    "/oauth/token", "/api/internal/summarize", "/api/public/marketplace-secret", "/api/dashboard/skills"]) {
    assert.equal(canCrawl(url), false, url);
  }
});

test("normal readers and search agents see the home page; only a social unfurl gets the card", () => {
  const request = (agent: string) => new NextRequest(site.url, { headers: { accept: "*/*", "user-agent": agent } });
  for (const ua of ["OAI-SearchBot", "Claude-SearchBot", "Googlebot", "PerplexityBot", "curl"]) {
    const response = middleware(request(ua));
    assert.equal(response.headers.get("x-middleware-rewrite"), null, ua);
    assert.match(response.headers.get("link") ?? "", /contextkit\.json/);
  }
  assert.equal(new URL(middleware(request("Twitterbot")).headers.get("x-middleware-rewrite")!).pathname, "/share-card");
});

test("explicitly preferred Markdown serves clean public alternates, not for HTML, prefetch or mutations", () => {
  for (const [path, doc] of markdownAlternates) {
    const req = new NextRequest(new URL(path + "?tracking=discard", site.url), { headers: { accept: "text/markdown, */*;q=0.1" } });
    const res = middleware(req);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("location"), null);
    assert.equal(res.headers.get("x-middleware-rewrite"), new URL(doc, site.url).href);
    assert.equal(res.headers.get("content-location"), doc);
    assert.match(res.headers.get("cache-control") ?? "", /no-store/);
  }
  for (const accept of ["*/*", "text/markdown;q=0", "text/html, text/markdown;q=0.5", "text/markdown;q=bad"]) {
    assert.equal(prefersMarkdown(accept), false, accept);
  }
  for (const init of [{ method: "POST" }, { headers: { rsc: "1" } }]) {
    const req = new NextRequest(site.url, { method: init.method, headers: { accept: "text/markdown", ...init.headers } });
    assert.equal(middleware(req).headers.get("x-middleware-rewrite"), null);
  }
});

test("sitemap includes canonical HTML once, with real timestamps only on eligible marketplace pages", async t => {
  const good = {
    id: "exp_" + "a".repeat(24), name: "handoff-validation", category: "general", version: "1.0.0",
    description: "Verify a portable agent handoff against its recorded acceptance criteria.",
    tags: ["context", "handoff"], compatibility: ["mcp"], license: "MIT", validationScore: 96, testCount: 3,
    installCount: 0, publishedAt: "2026-01-10T10:00:00Z", updatedAt: "2026-01-10T11:00:00Z",
    skill: { trigger: "Use when another agent must verify a complete handoff before continuing.", prerequisites: ["context"], inputs: ["handoff"], outputs: ["report"] }
  };
  t.mock.method(ExperienceService.prototype, "marketplaceSeoListings", async () => [
    good, good, { ...good, id: "../dashboard" }, { ...good, id: "exp_" + "b".repeat(24), name: "demo" },
    { ...good, id: "exp_" + "c".repeat(24), updatedAt: "invalid" }
  ]);
  const entries = await sitemap();
  assert.deepEqual(entries.map(e => new URL(e.url).pathname), [...canonicalPagePaths, "/marketplace/" + good.id, "/marketplace/exp_" + "c".repeat(24)]);
  assert.equal(entries.find(e => e.url.endsWith(good.id))?.lastModified?.valueOf(), Date.parse(good.updatedAt));
  assert.equal(entries.filter(e => e.lastModified).length, 1);
});
