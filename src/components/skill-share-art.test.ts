import assert from "node:assert/strict";
import test from "node:test";
import { ImageResponse } from "next/og";
import { SkillShareArt, type SkillShareArtData } from "./skill-share-art";

const sample: SkillShareArtData = {
  name: "Trace Replay",
  description: "Compare the recorded calls with the expected sequence.",
  category: "Developer tools",
  version: "1.4.0",
  testCount: 0,
  validationScore: 96,
  priceUsd: 0.000125,
};

async function render(skill: SkillShareArtData) {
  const response = new ImageResponse(SkillShareArt({ skill }), { width: 1200, height: 630 });
  return Buffer.from(await response.arrayBuffer());
}

test("renders deterministic 1200x630 PNGs without fetching fonts, emoji or brand assets", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () => { throw Error("offline"); });
  const first = await render(sample);
  assert.equal(first.subarray(1, 4).toString(), "PNG");
  assert.equal(first.readUInt32BE(16), 1200);
  assert.equal(first.readUInt32BE(20), 630);
  assert.deepEqual(await render(sample), first);
  const stress = await render({
    ...sample, name: "داده 東京 🐦 " + "W".repeat(200), description: "界".repeat(300),
    category: "", version: "W".repeat(100), testCount: NaN, validationScore: 0, priceUsd: 0,
  });
  assert.notDeepEqual(stress, first);
  assert.equal(fetch.mock.callCount(), 0);
});
