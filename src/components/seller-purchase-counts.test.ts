import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SellerPurchaseCounts } from "./seller-purchase-counts";

function renderCounts(props: Parameters<typeof SellerPurchaseCounts>[0]) {
  const html = renderToStaticMarkup(createElement(SellerPurchaseCounts, props));
  return Object.fromEntries(Array.from(html.matchAll(/<dt[^>]*>([^<]+)<\/dt><dd[^>]*>([^<]+)<\/dd>/g), m => [m[1], m[2]]));
}

test("the summary and listing label a recorded purchase separately from settlement", () => {
  for (const inline of [false, true]) {
    assert.deepEqual(renderCounts({ counts: { purchases: 1, pendingSales: 1, sales: 0 }, inline }), {
      Purchases: "1", Pending: "1", Settled: "0"
    });
  }
});

test("missing counts from an older response are not displayed as zeros", () => {
  assert.deepEqual(renderCounts({ counts: { sales: 2 } }), { Purchases: "N/A", Pending: "N/A", Settled: "2" });
  assert.deepEqual(renderCounts({ counts: { purchases: 0, pendingSales: 0, sales: 0 } }), {
    Purchases: "0", Pending: "0", Settled: "0"
  });
});
