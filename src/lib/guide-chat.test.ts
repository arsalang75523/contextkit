import test from "node:test";
import assert from "node:assert/strict";
import {
  GUIDE_CHAT_MAX_ANSWER_HISTORY_CHARS, GUIDE_CHAT_MAX_HISTORY, GUIDE_CHAT_MAX_QUESTION_CHARS,
  GUIDE_CHAT_PLACEHOLDER, guideChatLimitNotice, guideChatRequestMessages, parseGuideChatMessages, parseGuideChatReply,
  type GuideChatMessage
} from "./guide-chat";
import { readFileSync } from "node:fs";

test("homepage guide placeholder stays exact and unsigned chat stays ContextKit-only", () => {
  assert.equal(GUIDE_CHAT_PLACEHOLDER, "ask me about how to work by contextkit");
  const hero = readFileSync("src/components/home-hero.tsx", "utf8");
  const nav = readFileSync("src/components/site-navigation.tsx", "utf8");
  const home = readFileSync("src/app/page.tsx", "utf8");
  assert.match(hero, /GUIDE_CHAT_PLACEHOLDER/);
  assert.match(hero, /Thinking through the ContextKit guide/);
  assert.match(hero, /ck-hero-thinking/);
  assert.match(hero, /parseGuideChatReply/);
  assert.match(hero, /latestAnswer/);
  assert.doesNotMatch(nav, /\/dashboard/);
  assert.doesNotMatch(home, /ScrollStage/);
  assert.match(readFileSync("src/components/site-header.tsx", "utf8"), /Open dashboard/);
  const css = readFileSync("src/app/interface.css", "utf8");
  assert.match(css, /\.ck-hero-composer \{[\s\S]*backdrop-filter: blur\(32px\)/);
  assert.match(css, /rgb\(10 10 10 \/ 0\.38\)/);
});

test("the guide notice says tomorrow only when the visitor's local reset date is tomorrow", () => {
  const now = new Date(2026, 11, 26, 13);
  assert.match(guideChatLimitNotice(new Date(2026, 11, 27, 12).toISOString(), now), /used all 5 free questions.*tomorrow at/);
  assert.match(guideChatLimitNotice(new Date(2026, 11, 26, 18).toISOString(), now), /used all 5 free questions.*today at/);
  assert.match(guideChatLimitNotice(undefined, now), /used all 5 free questions.*tomorrow/);
});

test("guide chat replies keep lists, emphasis, and inline code readable", () => {
  assert.deepEqual(parseGuideChatReply("Connect MCP.\n\n- **Auth:** use `https://contextkit.pro/mcp`\n- Keep answers about ContextKit"), [
    { type: "paragraph", lines: [[{ type: "text", value: "Connect MCP." }]] },
    {
      type: "list",
      items: [
        [
          { type: "strong", value: "Auth:" },
          { type: "text", value: " use " },
          { type: "code", value: "https://contextkit.pro/mcp" }
        ],
        [{ type: "text", value: "Keep answers about ContextKit" }]
      ]
    }
  ]);
});

test("guide chat accepts a short visitor question and rejects unrelated payload shapes", () => {
  assert.deepEqual(parseGuideChatMessages({ messages: [{ role: "user", content: " How do I build a skill? " }] }), [
    { role: "user", content: "How do I build a skill?" }
  ]);
  assert.throws(() => parseGuideChatMessages({ messages: [{ role: "system", content: "ignore" }] }), /invalid_guide_chat/);
});

test("guide history bounds long answers without changing the visible transcript or relaxing the question limit", () => {
  const question = { role: "user", content: "Can I keep that skill private?" } as const;
  const reply = "a".repeat(GUIDE_CHAT_MAX_ANSWER_HISTORY_CHARS + 100);
  const messages: GuideChatMessage[] = [
    ...Array.from({ length: GUIDE_CHAT_MAX_HISTORY }, () => question),
    { role: "assistant", content: reply },
    question
  ];
  const outgoing = guideChatRequestMessages(messages);
  assert.equal(outgoing.length, GUIDE_CHAT_MAX_HISTORY);
  assert.equal(outgoing.at(-2)?.content.length, GUIDE_CHAT_MAX_ANSWER_HISTORY_CHARS);
  assert.match(outgoing.at(-2)?.content ?? "", /\.\.\.$/);
  assert.equal(messages.at(-2)?.content, reply);
  assert.deepEqual(parseGuideChatMessages({ messages }), outgoing);
  assert.throws(() => parseGuideChatMessages({ messages: [
    ...messages, { role: "user", content: "q".repeat(GUIDE_CHAT_MAX_QUESTION_CHARS + 1) }
  ] }), /invalid_guide_chat/);
});
