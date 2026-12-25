import test from "node:test";
import assert from "node:assert/strict";
import { GUIDE_CHAT_PLACEHOLDER, parseGuideChatMessages } from "./guide-chat";
import { readFileSync } from "node:fs";

test("homepage guide placeholder stays exact and unsigned chat stays ContextKit-only", () => {
  assert.equal(GUIDE_CHAT_PLACEHOLDER, "ask me about how to work by contextkit");
  const hero = readFileSync("src/components/home-hero.tsx", "utf8");
  const nav = readFileSync("src/components/site-navigation.tsx", "utf8");
  const home = readFileSync("src/app/page.tsx", "utf8");
  assert.match(hero, /GUIDE_CHAT_PLACEHOLDER/);
  assert.doesNotMatch(nav, /\/dashboard/);
  assert.doesNotMatch(home, /ScrollStage/);
  assert.match(readFileSync("src/components/site-header.tsx", "utf8"), /Open dashboard/);
});

test("guide chat accepts a short visitor question and rejects unrelated payload shapes", () => {
  assert.deepEqual(parseGuideChatMessages({ messages: [{ role: "user", content: " How do I build a skill? " }] }), [
    { role: "user", content: "How do I build a skill?" }
  ]);
  assert.throws(() => parseGuideChatMessages({ messages: [{ role: "system", content: "ignore" }] }), /invalid_guide_chat/);
});
