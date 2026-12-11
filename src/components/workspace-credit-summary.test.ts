import test from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { creditActivity, creditAmount, CreditComparison, WorkspaceCreditHistory, WorkspaceCreditSummary } from "./workspace-credit-summary";
import type { DashboardSession } from "./dashboard-identity";

test("credit amounts and activity distinguish zero, missing data, debits and refunds", () => {
  assert.equal(creditAmount(0), "$0.00");
  assert.equal(creditAmount(1.7), "$1.70");
  assert.equal(creditAmount(0.000001), "$0.000001");
  for (const bad of [null, undefined, "", NaN]) assert.equal(creditAmount(bad), "Not available");
  assert.deepEqual(creditActivity([]), { added: 0, spent: 0, refunded: 0 });
  assert.deepEqual(creditActivity([{ type: "grant", amountUsd: 2 }, { type: "debit", amountUsd: -0.29 },
    { type: "debit", amountUsd: -0.01 }, { type: "refund", amountUsd: 0.29 }]), { added: 2, spent: 0.30, refunded: 0.29 });
  for (const bad of [null, [{ type: "debit", amountUsd: 1 }], [{ type: "grant", amountUsd: NaN }], [{ type: "unknown", amountUsd: 1 }]])
    assert.equal(creditActivity(bad), null);
});

test("the dashboard offers only the switch appropriate for the signed-in workspace", () => {
  const view = (session: DashboardSession) => renderToStaticMarkup(createElement(WorkspaceCreditSummary, { session, balance: 1.7, ownerId: "example", events: [] }));
  const account = { status: "account" as const, id: "example", account: {} };
  const main = view({ ...account, signInOptions: "both-with-original" });
  assert.match(main, /Main email workspace/);
  assert.match(main, /Compare both balances/);
  assert.match(main, /workspace=original/);
  const original = view({ ...account, signInOptions: "original-linked" });
  assert.match(original, /Original Google workspace/);
  assert.match(original, /Compare both balances/);
  assert.match(original, /workspace=connect/);
  for (const html of [main, original]) {
    assert.match(html, /Comparing balances does not switch accounts/);
    assert.doesNotMatch(html, /Show both balances|review=linked/);
  }
  for (const other of [view({ status: "api-key" }), view({ ...account, signInOptions: "email" }), view({ ...account, signInOptions: "both" })])
    assert.doesNotMatch(other, /workspace=original|workspace=connect|Compare both balances/);
  assert.match(view({ ...account, signInOptions: "both" }), /no second balance/);
  const separate = view({ ...account, signInOptions: "separate" });
  assert.match(separate, /href="\/dashboard\/profile"/); assert.doesNotMatch(separate, /Compare both balances/);
});

test("combined amounts are labeled separately from each spendable balance", () => {
  const asOf = "2026-01-01T10:00:00Z";
  const html = renderToStaticMarkup(createElement(CreditComparison, { data: { main: { amountUsd: 1.7, asOf },
    original: { amountUsd: 2, asOf }, combinedUsd: 3.7 } }));
  for (const label of ["$1.70", "$2.00", "$3.70", "Each balance can only be spent from its own workspace.", asOf]) assert.ok(html.includes(label));
});

test("the history distinguishes unavailable from empty, and offers older pages and request references", () => {
  const view = (events: unknown) => renderToStaticMarkup(createElement(WorkspaceCreditHistory, { events }));
  assert.match(view(undefined), /not available/); assert.match(view([]), /No credit events/);
  const rows = Array.from({ length: 11 }, (_, i) => ({ id: String(i), type: "debit", requestId: "example-" + i, amountUsd: -0.01, balanceAfterUsd: 1 }));
  const html = view(rows);
  assert.match(html, /Page 1 of 2/); assert.match(html, /Older/); assert.match(html, /Request: example-9/);
  assert.doesNotMatch(html, /Request: example-10/);
});
