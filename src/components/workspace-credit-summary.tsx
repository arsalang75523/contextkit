import React, { useEffect, useState } from "react";
import type { DashboardSession } from "./dashboard-identity";
import type { LinkedCreditReview } from "@/services/linked-credit-review";

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 6 });
export const creditAmount = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) ? usd.format(value) : "Not available";

export function creditActivity(events: unknown) {
  if (!Array.isArray(events)) return null;
  const units = { grant: 0, debit: 0, refund: 0 };
  for (const event of events) {
    if (!event || (event.type !== "grant" && event.type !== "debit" && event.type !== "refund")) return null;
    const type: keyof typeof units = event.type;
    if (typeof event.amountUsd !== "number" || (type === "debit" ? event.amountUsd > 0 : event.amountUsd < 0)) return null;
    units[type] += Math.round(Math.abs(event.amountUsd) * 1e6);
    if (!Number.isSafeInteger(units[type])) return null;
  }
  return { added: units.grant / 1e6, spent: units.debit / 1e6, refunded: units.refund / 1e6 };
}

export function WorkspaceCreditHistory({ events }: { events: unknown }) {
  const [page, setPage] = useState(0);
  if (!Array.isArray(events) || !events.every(e => isRecord(e) && typeof e.id === "string" && typeof e.type === "string"))
    return <p role="status">Credit history is not available.</p>;
  if (!events.length) return <p className="text-sm text-muted-ink">No credit events recorded in this workspace.</p>;
  const size = 10, pages = Math.ceil(events.length / size), current = Math.min(page, pages - 1);
  return <section className="grid gap-3" aria-label="Credit history">
    <h3 className="font-semibold">Credit history <span className="text-sm text-muted-ink">({events.length})</span></h3>
    {events.slice(current * size, (current + 1) * size).map(event =>
      <div key={event.id} className="rounded border border-line bg-ink/70 p-3 text-sm [overflow-wrap:anywhere]">
        <div className="flex flex-wrap justify-between gap-2">
          <strong className="font-mono text-mint">{event.type}</strong>
          <time className="text-muted-ink">{String(event.createdAt ?? "")}</time>
        </div>
        <p>Amount {creditAmount(event.amountUsd)} · Balance after {creditAmount(event.balanceAfterUsd)}</p>
        {(event.route || event.note) ? <p className="text-muted-ink">{String(event.route || event.note)}</p> : null}
        {event.requestId ? <p className="font-mono text-xs text-muted-ink">Request: {String(event.requestId)}</p> : null}
      </div>)}
    {pages > 1 ? <nav className="flex flex-wrap items-center gap-3 text-sm" aria-label="Credit history pages">
      <button type="button" className="ck-button ck-button--quiet ck-button--compact" disabled={current === 0} onClick={() => setPage(current - 1)}>Newer</button>
      <span aria-live="polite">Page {current + 1} of {pages}</span>
      <button type="button" className="ck-button ck-button--quiet ck-button--compact" disabled={current + 1 === pages} onClick={() => setPage(current + 1)}>Older</button>
    </nav> : null}
  </section>;
}

type Comparison = Awaited<ReturnType<LinkedCreditReview["finish"]>>;
const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object";
const isSnapshot = (value: unknown): value is Comparison["main"] => isRecord(value) &&
  typeof value.amountUsd === "number" && Number.isFinite(value.amountUsd) && value.amountUsd >= 0 &&
  typeof value.asOf === "string" && Number.isFinite(Date.parse(value.asOf));
function isComparison(value: unknown): value is Comparison {
  if (!isRecord(value) || !isSnapshot(value.main) || !isSnapshot(value.original)) return false;
  const total = Math.round(value.main.amountUsd * 1e6) + Math.round(value.original.amountUsd * 1e6);
  return Number.isSafeInteger(total) && value.combinedUsd === total / 1e6;
}
const creditsPath = "/dashboard/credits";
const googleCredits = (workspace: "connect" | "original", review = false) =>
  "/api/dashboard/auth/google?workspace=" + workspace + "&returnTo=" + encodeURIComponent(creditsPath + (review ? "?review=linked" : ""));

export function CreditComparison({ data }: { data: Comparison }) {
  return <section aria-label="Credit comparison" className="space-y-2 border-t border-line pt-3">
    <h3 className="font-semibold">Both credit ledgers</h3>
    <dl className="grid gap-3 sm:grid-cols-2">
      {([["Main email workspace", data.main], ["Original Google workspace", data.original]] as const).map(([name, entry]) =>
        <div key={name}><dt className="text-sm">{name}</dt><dd className="font-mono">{creditAmount(entry.amountUsd)}</dd>
          <dd className="text-xs text-muted-ink">As of <time dateTime={entry.asOf}>{new Date(entry.asOf).toLocaleTimeString()} local</time></dd></div>)}
    </dl>
    <p className="text-sm"><strong>{creditAmount(data.combinedUsd)}</strong> across both snapshots. Each balance can only be spent from its own workspace.</p>
  </section>;
}

function LinkedCredits({ original }: { original: boolean }) {
  const [returned, setReturned] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<Comparison>();
  useEffect(() => { setReturned(new URLSearchParams(window.location.search).get("review") === "linked"); }, []);
  async function compare() {
    setBusy(true); setError("");
    try {
      const r = await fetch("/api/dashboard/credits/linked-review/" + (original ? "finish" : "start"), {
        method: "POST", credentials: "same-origin", cache: "no-store", redirect: "error"
      });
      if (!r.ok) throw new Error();
      const data = await r.json();
      if (!original && isRecord(data) && data.ok === true) { window.location.assign(googleCredits("original", true)); return; }
      if (!original || !isComparison(data)) throw new Error();
      setResult(data);
    } catch { setError("Comparison unavailable. Start again from main workspace credits and sign in with the linked Google account within five minutes."); }
    finally { setBusy(false); }
  }
  return <div className="space-y-3 text-sm">
    <p>{original ? "Your Google credits are still spendable with this workspace's API keys." : "Your original Google workspace keeps its own credits and API keys."}{" "}
      <a className="font-medium underline" href={googleCredits(original ? "connect" : "original")}>{original ? "Open main workspace credits" : "Open original Google credits"}</a></p>
    {(!original || returned) && !result ? <div>
      <button className="ck-button ck-button--secondary" type="button" disabled={busy} onClick={compare}>
        {busy ? "Checking..." : original ? "Show both balances" : "Compare both balances"}
      </button>
      {!original ? <p className="mt-1 text-xs text-muted-ink">Shares a snapshot of this balance with your original workspace after Google sign-in. No credits move.</p> : null}
    </div> : null}
    {error ? <p role="alert">{error}</p> : null}
    {result ? <CreditComparison data={result} /> : null}
  </div>;
}

export function WorkspaceCreditSummary({ session, balance, ownerId, events }: {
  session: DashboardSession; balance: unknown; ownerId: unknown; events: unknown;
}) {
  const options = session.status === "account" ? session.signInOptions : undefined;
  const original = options === "original-linked" || options === "separate";
  const name = original ? "Original Google workspace" : options === "both-with-original" ? "Main email workspace"
    : session.status === "api-key" ? "API key workspace" : "Current workspace";
  const activity = creditActivity(events);
  return <section aria-label="Workspace credits" className="ck-console space-y-3 p-4 sm:p-5">
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <div><p className="ck-kicker text-mint">{name}</p><h2 className="mt-1 text-lg font-semibold">Available API credits</h2></div>
      <strong className="font-display text-3xl tabular-nums">{creditAmount(balance)}</strong>
    </div>
    <p className="text-sm text-muted-ink">For ContextKit calls in this workspace. This is not a wallet balance or seller payout.</p>
    <dl className="grid grid-cols-3 gap-3 border-y border-line py-3" aria-label="Recorded credit activity">
      {([["Added", activity?.added], ["Spent", activity?.spent], ["Refunded", activity?.refunded]] as const).map(([label, amount]) =>
        <div key={label}><dt className="text-xs text-muted-ink">{label}</dt><dd className="font-mono text-sm tabular-nums">{creditAmount(amount)}</dd></div>)}
    </dl>
    <p className="text-xs text-muted-ink">Spent includes charges later refunded. Refunds are shown separately.</p>
    <p className="break-all text-xs text-muted-ink">Owner: <code>{typeof ownerId === "string" ? ownerId : "Not available"}</code></p>
    {session.status === "account" && (options === "both-with-original" || options === "original-linked")
      ? <LinkedCredits key={session.id} original={options === "original-linked"} /> : null}
    {options === "separate" ? <p className="text-sm">This workspace is not linked to your email workspace. You can connect them in Profile. Signing in does not move credits.</p> : null}
  </section>;
}
