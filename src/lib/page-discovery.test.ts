import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";
import { metadata as agents } from "../app/ai-agents/page";
import { metadata as demo } from "../app/demo/layout";
import { generateMetadata as marketplace } from "../app/marketplace/page";
import { metadata as playground } from "../app/playground/layout";
import { agentDiscoveryPath } from "./agent-discovery";
import { site } from "./site";
import { socialCardImage } from "./social-card";

test("public route cards share the artwork, not the title or description", async () => {
  const pages = {
    "/ai-agents": agents,
    "/demo": demo,
    "/marketplace": await marketplace({ searchParams: Promise.resolve({}) }),
    "/playground": playground
  };
  const image = new URL(socialCardImage.url);
  assert.equal(image.origin, site.url);
  assert.ok(existsSync(`public${image.pathname}`), image.pathname);
  assert.equal(agents.alternates?.types?.["application/json"], agentDiscoveryPath);

  const titles = new Set<string>();
  const descriptions = new Set<string>();
  for (const [path, page] of Object.entries(pages)) {
    assert.equal(page.alternates?.canonical, path);
    const card = page.openGraph;
    assert.equal(card?.url, path);
    assert.deepEqual(card.images, [socialCardImage]);
    assert.ok(typeof card.title === "string" && card.title.trim(), path);
    assert.ok(typeof card.description === "string" && card.description.trim(), path);
    titles.add(card.title);
    descriptions.add(card.description);
  }
  assert.equal(titles.size, Object.keys(pages).length);
  assert.equal(descriptions.size, Object.keys(pages).length);
});

test("marketplace filters keep the same canonical card without becoming indexable", async () => {
  for (const params of [{}, { sort: "trending" }]) {
    const page = await marketplace({ searchParams: Promise.resolve(params) });
    assert.deepEqual(page.robots, { index: true, follow: true });
  }
  for (const params of [{ q: "example" }, { category: "example" }, { sort: "latest" }, { featured: "true" }]) {
    const page = await marketplace({ searchParams: Promise.resolve(params) });
    assert.deepEqual(page.robots, { index: false, follow: true });
    assert.equal(page.alternates?.canonical, "/marketplace");
    assert.equal(page.openGraph?.url, "/marketplace");
    assert.deepEqual(page.openGraph?.images, [socialCardImage]);
  }
});
