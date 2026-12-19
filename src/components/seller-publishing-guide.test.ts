import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { skillPublishingSteps } from "@/content/skill-publishing";
import { SellerPublishingGuide } from "./seller-publishing-guide";

test("Seller shows the checklist and a copyable prompt before a skill exists", () => {
  const html = renderToStaticMarkup(createElement(SellerPublishingGuide));
  assert.match(html, /href="\/mcp-guide#publish-a-skill"/);
  assert.equal((html.match(/<li\b/g) ?? []).length, skillPublishingSteps.length);
  assert.match(html, /aria-label="Copy prompt"/);
  assert.match(html, /contextkit_get_agent_instructions/);
  assert.match(html, /Do not call Compile before the real source files/);
  assert.match(html, /src\/index\.mjs/);
  assert.match(html, /tests\/skill\.test\.mjs/);
  assert.match(html, /experience\.skill\.skillMarkdown/);
  assert.ok(html.indexOf("Create the real files") < html.indexOf("Run tests and capture proof"));
  assert.ok(html.indexOf("Run tests and capture proof") < html.indexOf("Save a private draft"));
  assert.match(html, /Never automatically repeat a paid call/);
  assert.match(html, /Publish only if I explicitly approve/);
});
