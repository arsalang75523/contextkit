import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { ContextMark } from "../components/context-mark";
import { brandLogo, brandMark, tabIcon } from "./brand-assets";
import { socialCardImage } from "./social-card";
import { skillCardEdition, skillShareLinks } from "./skill-sharing";
import { GET as shareCard } from "../app/share-card/route";
import { metadata as shareMetadata } from "../app/share/page";

function publicAsset(path: string) {
  return readFileSync(join("public", path.split("?")[0].replace(/^\//, "")));
}

function pngSize(bytes: Buffer) {
  assert.equal(bytes.subarray(1, 4).toString(), "PNG");
  return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
}

test("site, favicon and legacy URLs use the new canonical logo", () => {
  const original = publicAsset(brandLogo);
  const mark = publicAsset(brandMark);
  const tab = publicAsset(tabIcon);
  assert.deepEqual(pngSize(original), [500, 500]);
  assert.deepEqual(pngSize(mark), [180, 180]);
  assert.deepEqual(pngSize(tab), [32, 32]);
  assert.deepEqual(publicAsset("/brand/contextkit-raven-180.png"), mark);
  assert.deepEqual(publicAsset("/brand/contextkit-raven-32.png"), tab);
  assert.ok(renderToStaticMarkup(ContextMark({})).includes(brandMark));
  assert.ok(publicAsset("/favicon.svg").toString().includes("data:image/png;base64," + original.toString("base64")));
  const ico = publicAsset("/favicon.ico");
  assert.equal(ico.readUInt16LE(2), 1);
  assert.equal(ico.readUInt16LE(4), 3);
  for (const [index, size] of [16, 32, 48].entries()) {
    const entry = 6 + 16 * index;
    const length = ico.readUInt32LE(entry + 8);
    const offset = ico.readUInt32LE(entry + 12);
    const frame = ico.subarray(offset, offset + length);
    assert.deepEqual(pngSize(frame), [size, size]);
    if (size === 32) assert.deepEqual(frame, tab);
  }
});

test("static and per-skill share artwork use the new brand and fresh cache keys", async () => {
  for (const path of ["public/social-card-v5-source.svg", "public/social-card-v6-source.svg",
    "public/social-card-v7-source.svg", ".github/contextkit-social-preview.svg"]) {
    const svg = readFileSync(path, "utf8");
    assert.match(svg, /brand\/contextkit-logo\.png/);
    assert.doesNotMatch(svg, /contextkit-raven/);
  }
  assert.deepEqual(shareMetadata.openGraph?.images, [socialCardImage]);
  assert.ok((await shareCard(new Request("https://contextkit.pro/share-card")).text()).includes(socialCardImage.url));
  assert.notEqual(new URL(socialCardImage.url).searchParams.get("card"), "verified-skills-v10");
  const skill = skillShareLinks({ id: "exp_" + "a".repeat(24), version: "1.0.0", updatedAt: "2026-12-20T00:00:00Z" });
  assert.equal(new URL(skill.imageUrl).searchParams.get("card"), skillCardEdition);
  assert.notEqual(skillCardEdition, "folio-1");
});
