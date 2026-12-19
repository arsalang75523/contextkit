import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { skillPublishingFilePath, skillPublishingPrompt, skillPublishingSteps } from "@/content/skill-publishing";
import { SellerPublishingGuide } from "./seller-publishing-guide";

test("Seller shows the checklist and a copyable prompt before a skill exists", () => {
  const html = renderToStaticMarkup(createElement(SellerPublishingGuide));
  assert.match(html, /href="\/mcp-guide#publish-a-skill"/);
  assert.ok(html.includes(`href="${skillPublishingFilePath}"`));
  assert.equal((html.match(/<li\b/g) ?? []).length, skillPublishingSteps.length);
  assert.match(html, /aria-label="Copy prompt"/);
  assert.ok(html.includes(skillPublishingPrompt));
  assert.doesNotMatch(html, /Do not call Compile before the real source files|tests\/skill\.test\.mjs|experience\.skill\.skillMarkdown/);
  assert.ok(html.indexOf("Create the real files") < html.indexOf("Run tests and capture proof"));
  assert.ok(html.indexOf("Run tests and capture proof") < html.indexOf("Save a private draft"));
});
