import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { GET, HEAD } from "../app/marketplace/[skillId]/share.png/route";
import { generateMetadata } from "../app/marketplace/[skillId]/page";
import { SkillShareButton } from "@/components/skill-share-button";
import { ExperienceService } from "@/services/experience-service";
import { skillShareLinks } from "./skill-sharing";

const first = { id: "exp_" + "1".repeat(24), name: "trace-replay", version: "1.1.0", updatedAt: "2026-01-01T10:00:00Z" };
const second = { ...first, id: "exp_" + "2".repeat(24), name: "trace-reader" };
const art = { name: first.name, version: first.version, category: "diagnostics", description: "Compare two execution traces.",
  testCount: 3, validationScore: 85, priceUsd: 0.99 };
const params = (skillId: string) => ({ params: Promise.resolve({ skillId }) });

test("each share link targets the canonical skill; revisions change only its image URL", () => {
  const a = skillShareLinks(first), b = skillShareLinks(second), next = skillShareLinks({ ...first, version: "1.2.0" });
  assert.notEqual(a.url, b.url); assert.notEqual(a.imageUrl, b.imageUrl);
  assert.equal(a.url, next.url); assert.notEqual(a.imageUrl, next.imageUrl);
  assert.equal(new URL(a.imageUrl).pathname, new URL(a.url).pathname + "/share.png");
  const html = renderToStaticMarkup(createElement(SkillShareButton, first));
  assert.match(html, /aria-label="Share trace-replay"/);
  assert.doesNotMatch(html, /<img|<dialog|share\.png/);
});

test("metadata advertises the same absolute PNG in Open Graph, X and the inherited X image-src slot", async t => {
  t.mock.method(ExperienceService.prototype, "publicListing", async () => ({ ...first, ...art, tags: [], compatibility: [] }));
  const meta = await generateMetadata(params(first.id));
  const expected = skillShareLinks(first);
  assert.equal(meta.alternates?.canonical, expected.url);
  const og = meta.openGraph?.images as { url: string; type: string }[];
  const x = meta.twitter?.images as { url: string }[];
  assert.equal(og[0]?.url, expected.imageUrl); assert.equal(og[0]?.type, "image/png");
  assert.equal(x[0]?.url, expected.imageUrl); assert.equal(meta.other?.["twitter:image:src"], expected.imageUrl);
});

test("PNG, HEAD and conditional GET all consult current publication status and do not trust query text", async t => {
  let listed = true;
  t.mock.method(ExperienceService.prototype, "publicShareCard", async (id: string) =>
    !listed ? null : id === first.id ? art : id === second.id ? { ...art, name: second.name } : null);
  const url = skillShareLinks(first).imageUrl;
  const get = (id: string, request = new Request(url)) => GET(request, params(id));
  const res = await get(first.id), etag = res.headers.get("etag")!;
  assert.equal(res.status, 200); assert.equal(res.headers.get("content-type"), "image/png");
  assert.match(res.headers.get("cache-control")!, /must-revalidate/);
  const firstPng = Buffer.from(await res.arrayBuffer());
  assert.equal(firstPng.readUInt32BE(16), 1200); assert.equal(firstPng.readUInt32BE(20), 630);
  const other = await get(second.id);
  assert.notEqual(other.headers.get("etag"), etag); assert.notDeepEqual(Buffer.from(await other.arrayBuffer()), firstPng);
  const conditional = new Request(url + "&name=other", { headers: { "If-None-Match": etag } });
  assert.equal((await get(first.id, conditional)).status, 304);
  const head = await HEAD(new Request(url, { method: "HEAD" }), params(first.id));
  assert.equal(head.headers.get("etag"), etag); assert.equal(head.body, null);
  listed = false;
  for (const response of [await get(first.id, conditional), await HEAD(new Request(url), params(first.id)), await get("invalid")]) {
    assert.equal(response.status, 404); assert.equal(response.headers.get("cache-control"), "no-store");
  }
});
