import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { inflateSync } from "node:zlib";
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

function decodePngRgba(bytes: Buffer) {
  const [width, height] = pngSize(bytes);
  assert.equal(bytes[24], 8);
  assert.equal(bytes[25], 6);
  const chunks: Buffer[] = [];
  for (let offset = 8; offset < bytes.length; ) {
    const length = bytes.readUInt32BE(offset);
    const type = bytes.subarray(offset + 4, offset + 8).toString();
    if (type === "IDAT") chunks.push(bytes.subarray(offset + 8, offset + 8 + length));
    offset += 12 + length;
  }
  const inflated = inflateSync(Buffer.concat(chunks));
  const stride = width * 4;
  const pixels = Buffer.alloc(height * stride);
  let source = 0;
  for (let y = 0; y < height; y += 1) {
    const filter = inflated[source];
    source += 1;
    const row = inflated.subarray(source, source + stride);
    source += stride;
    const dest = y * stride;
    const prior = (y - 1) * stride;
    for (let x = 0; x < stride; x += 1) {
      const left = x >= 4 ? pixels[dest + x - 4] : 0;
      const up = y > 0 ? pixels[prior + x] : 0;
      const upLeft = y > 0 && x >= 4 ? pixels[prior + x - 4] : 0;
      const value = row[x];
      if (filter === 0) pixels[dest + x] = value;
      else if (filter === 1) pixels[dest + x] = (value + left) & 255;
      else if (filter === 2) pixels[dest + x] = (value + up) & 255;
      else if (filter === 3) pixels[dest + x] = (value + Math.floor((left + up) / 2)) & 255;
      else if (filter === 4) {
        const estimate = left + up - upLeft;
        const leftDistance = Math.abs(estimate - left);
        const upDistance = Math.abs(estimate - up);
        const upLeftDistance = Math.abs(estimate - upLeft);
        const predictor = leftDistance <= upDistance && leftDistance <= upLeftDistance ? left : upDistance <= upLeftDistance ? up : upLeft;
        pixels[dest + x] = (value + predictor) & 255;
      } else {
        throw new Error(`Unsupported PNG filter ${filter}`);
      }
    }
  }
  return { width, height, pixels };
}

function countLogoPixels(bytes: Buffer) {
  const { width, height, pixels } = decodePngRgba(bytes);
  let opaqueBlack = 0;
  let transparent = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    const [r, g, b, a] = [pixels[i], pixels[i + 1], pixels[i + 2], pixels[i + 3]];
    if (a === 0) transparent += 1;
    else if (a === 255 && r < 8 && g < 8 && b < 8) opaqueBlack += 1;
  }
  const cornerAlpha = pixels[3];
  const center = ((Math.floor(height / 2) * width) + Math.floor(width / 2)) * 4;
  return { opaqueBlack, transparent, cornerAlpha, center: [pixels[center], pixels[center + 1], pixels[center + 2], pixels[center + 3]] };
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

test("logo body is opaque black while the outer margin stays transparent", () => {
  for (const path of [brandLogo, brandMark, tabIcon, "/brand/contextkit-raven-180.png", "/brand/contextkit-raven-32.png"]) {
    const counts = countLogoPixels(publicAsset(path));
    assert.equal(counts.cornerAlpha, 0, path);
    assert.ok(counts.transparent > 0, path);
    assert.ok(counts.opaqueBlack > 50, path);
    assert.deepEqual(counts.center, [0, 0, 0, 255], path);
  }
  assert.match(readFileSync("src/components/site-header.tsx", "utf8"), /<Star className="h-3.5 w-3.5 shrink-0"/);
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
