import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BuyerSkillLibrary } from "./buyer-skill-library";

test("Library renders a payment-free attachment link for each immutable release", () => {
  const html = renderToStaticMarkup(createElement(BuyerSkillLibrary, { data: { results: [{
    skillId: "exp_root", skill: { title: "Fixture skill" }, versions: [
      { listingId: "exp_second", version: "1.1.0", digest: "new" },
      { listingId: "exp_root", version: "1.0.0", digest: "old" }
    ]
  }] } }));
  assert.match(html, /Permanent access/);
  assert.match(html, /href="\/api\/dashboard\/skills\/library\/exp_second\/download"/);
  assert.match(html, /href="\/api\/dashboard\/skills\/library\/exp_root\/download"/);
  assert.doesNotMatch(html, /checkout|\/skills\/buy|\/skills\/clone/);
});
