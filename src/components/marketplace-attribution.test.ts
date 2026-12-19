import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MarketplaceAttribution } from "./marketplace-attribution";

test("shows the generating LLM model and publisher separately", () => {
  const html = renderToStaticMarkup(createElement(MarketplaceAttribution, {
    llmModel: "Fixture Model",
    seller: { name: "Example Studio", publicEmail: "fixture.publisher@gmail.com" },
    version: "1.2.0"
  }));
  assert.match(html, /LLM model:.*Fixture Model.*agent-reported/);
  assert.match(html, /Published by.*Example Studio.*fixture\.publisher@gmail\.com.*v1\.2\.0/);
});

test("does not invent a model or display an email that was not shared", () => {
  const html = renderToStaticMarkup(createElement(MarketplaceAttribution, { seller: { name: "Example Studio" } }));
  assert.match(html, /LLM model not recorded/);
  assert.match(html, /Published by.*Example Studio/);
  assert.doesNotMatch(html, /LLM model:|@gmail\.com/);
});
