import assert from "node:assert/strict";
import test from "node:test";
import { homeNavigation } from "./home-navigation";
import { dashboardLink, marketplaceLink, navigationGroups, navigationState, site } from "./site";

test("mobile groups expose each desktop route once, excluding the standalone dashboard shortcut", () => {
  const grouped = navigationGroups.flatMap(({ links }) => links.map(({ href }) => href));
  const desktop = site.nav.map(({ href }) => href);

  assert.equal(new Set(desktop).size, desktop.length);
  assert.deepEqual([...grouped, dashboardLink.href].sort(), [
    "/api-reference", "/dashboard", "/demo", "/docs",
    "/marketplace", "/mcp-guide", "/playground", "/pricing", "/roadmap"
  ]);
  assert.deepEqual([...desktop].sort(), [...grouped, dashboardLink.href].sort());
  assert.equal(desktop.filter(href => href === marketplaceLink.href).length, 1);
  assert.equal(grouped.filter(href => href === marketplaceLink.href).length, 1);
});

test("navigation distinguishes the exact page, an active parent, and a shared prefix", () => {
  assert.equal(navigationState("/docs", "/docs")["aria-current"], "page");

  const nested = navigationState("/docs/api", "/docs");
  assert.equal(nested["aria-current"], undefined);
  assert.equal(nested["data-active-section"], true);
  assert.equal(navigationState("/dashboard/keys", dashboardLink.href)["data-active-section"], true);
  assert.equal(navigationState("/docs-preview", "/docs")["data-active-section"], undefined);
});

test("the homepage header, tree, and content do not repeat destinations", () => {
  const { header, tree, publishing, examples, integrations, agents } = homeNavigation;
  const paths = [dashboardLink, ...header, ...tree, publishing, examples, integrations, agents]
    .map(({ href }) => new URL(href, site.url).pathname);

  assert.equal(new Set(paths).size, paths.length);
  assert.deepEqual(paths.sort(), [
    "/ai-agents", "/api-reference", "/benchmarks", "/dashboard", "/demo",
    "/docs", "/examples", "/integrations", "/marketplace", "/mcp-guide", "/playground",
    "/pricing", "/roadmap", "/skill-publishing.md", "/x402"
  ]);
  assert.deepEqual(header.at(-1), { href: "/marketplace", label: "Marketplace" });
  assert.deepEqual(tree[0], { href: "/benchmarks", label: "Benchmarks" });
});
