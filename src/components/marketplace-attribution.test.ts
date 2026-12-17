import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MarketplaceAttribution } from "./marketplace-attribution";

test("shows the builder, model, provider and publisher separately", () => {
  const html = renderToStaticMarkup(createElement(MarketplaceAttribution, {
    creator: { agent: "Astra", model: "Fixture Model", provider: "Fixture Provider" },
    seller: { name: "Example Studio", publicEmail: "fixture.publisher@gmail.com" },
    version: "1.2.0"
  }));
  assert.match(html, /Built by.*Astra.*Fixture Model.*Fixture Provider.*self-reported/);
  assert.match(html, /Published by.*Example Studio.*fixture\.publisher@gmail\.com.*v1\.2\.0/);
});

test("does not invent a creator or display an email that was not shared", () => {
  const html = renderToStaticMarkup(createElement(MarketplaceAttribution, { seller: { name: "Example Studio" } }));
  assert.match(html, /Creator not declared/);
  assert.match(html, /Published by.*Example Studio/);
  assert.doesNotMatch(html, /Built by|@gmail\.com/);
});
