"use client";
import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { productLink, productPanel } from "./product-surface";
import type { insights, operatorView } from "@/services/ambassador";
import type { campaignView, reviewEntries } from "@/services/builder-campaign";
import type { Content } from "@/lib/ambassador-policy";
type Status = Awaited<ReturnType<typeof operatorView>>;
type Review = Awaited<ReturnType<typeof campaignView>> & {
  submissions: Awaited<ReturnType<typeof reviewEntries>>;
};
const api = "/api/ambassador/admin/",
  field = "min-h-10 rounded-md border border-line bg-transparent p-2",
  btn = productLink;
function request(action: "status"): Promise<Status>;
function request(action: "insights"): Promise<Awaited<ReturnType<typeof insights>>>;
function request(action: `board/${string}`): Promise<Review>;
function request(action: string, data: unknown): Promise<unknown>;
async function request(action: string, data?: unknown): Promise<unknown> {
  const r = await fetch(api + action, {
    method: data === undefined ? "GET" : "POST",
    headers: { "Content-Type": "application/json" },
    body: data === undefined ? undefined : JSON.stringify(data),
    cache: "no-store",
    redirect: "error"
  });
  const d = (await r.json()) as { error?: unknown };
  if (!r.ok) throw Error(typeof d.error === "string" ? d.error : "Request refused (" + r.status + ")");
  return d;
}
export function AmbassadorConsole() {
  const [s, set] = useState<Status | null>(null),
    [error, msg] = useState(""),
    [busy, wait] = useState(false);
  const [catalog, catalogue] = useState<Awaited<ReturnType<typeof insights>> | null>(null),
    [board, review] = useState<Review | null>(null);
  useEffect(() => {
    let live = true;
    const load = () =>
      request("status")
        .then((d) => {
          if (live) set(d);
        })
        .catch(() => {
          if (live) msg("Operator data unavailable.");
        });
    void load();
    const timer = setInterval(load, 60000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, []);
  async function action(name: string, data: unknown, confirm?: string) {
    if (busy || (confirm && !window.confirm(confirm))) return;
    wait(true);
    msg("");
    try {
      await request(name, data);
      set(await request("status"));
      msg("Action recorded.");
    } catch (e) {
      msg(e instanceof Error ? e.message : "Action unavailable");
    } finally {
      wait(false);
    }
  }
  function values(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    return Object.fromEntries(new FormData(e.currentTarget).entries()) as Record<string, string>;
  }
  const c = s?.control;
  return (
    <main className="mx-auto grid max-w-7xl gap-4 px-4 py-6">
      <header className={productPanel}>
        <Link href="/dashboard" className="text-cobalt underline">
          Workspace
        </Link>
        <p className="ck-kicker mt-4 text-cobalt">Operator desk / community</p>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="my-2 text-4xl font-semibold">Ambassador operations</h1>
          <button disabled={busy} className={btn} onClick={() => action("configure", { paused: true })}>
            Pause all external activity
          </button>
        </div>
        <p className="text-muted-ink">
          Manage the official ContextKit agent. This console cannot access wallets or transfer prizes.
        </p>
      </header>
      <p role="status" aria-live="polite">
        {error.replaceAll("_", " ") || (!s ? "Loading operator data..." : "")}
      </p>
      {s && c && (
        <>
          <section className={productPanel}>
            <h2 className="text-2xl font-semibold">Connection &amp; permissions</h2>
            <dl className="my-4 grid gap-3 sm:grid-cols-3">
              {Object.entries({
                Agent: c.claim || "Not checked",
                Worker: c.workerAt || "No heartbeat",
                Connection: c.lastError || "No reported error",
                Deployment: s.deployment.enabled ? "Enabled" : "Off",
                "External activity": c.paused ? "Paused" : "Unpaused",
                "Dry run": s.deployment.dryRun || c.dryRun ? "On" : "Off",
                Dispatch: s.deployment.automaticDispatch ? "After approval" : "Manual release",
                "Retry after": c.backoffUntil ? new Date(c.backoffUntil).toISOString() : "None",
                "Model policy": s.deployment.provider + " / " + s.deployment.model,
                "Daily cap": "$" + s.deployment.dailyBudgetUsd,
                "Last inference day": c.spent?.day ?? "None",
                "Reserved (not billed)":
                  "$" + (c.spent?.micros ?? 0) / 1e6 + " / " + (c.spent?.calls ?? 0) + " calls",
                "Reported tokens": c.spent?.tokens ?? 0,
                "Provider-reported cost": c.spent?.reportedCalls
                  ? "$" + (c.spent.reportedMicros ?? 0) / 1e6 + " across " + c.spent.reportedCalls + " calls"
                  : "Not reported"
              }).map(([k, v]) => (
                <div key={k}>
                  <dt className="ck-kicker text-muted-ink">{k}</dt>
                  <dd className="break-words">{v}</dd>
                </div>
              ))}
            </dl>
            <div className="flex flex-wrap gap-2">
              <button
                disabled={busy}
                className={btn}
                onClick={() => action("configure", { paused: false }, "Resume permitted external checks?")}
              >
                Resume checks
              </button>
              <button
                disabled={busy}
                className={btn}
                onClick={() =>
                  action("configure", { dryRun: !c.dryRun }, "Change the operator dry-run setting?")
                }
              >
                {c.dryRun ? "Request live mode" : "Switch to dry run"}
              </button>
            </div>
            <form
              className="mt-4 flex flex-wrap items-end gap-3"
              onSubmit={(e) => {
                const d = values(e);
                void action(
                  "configure",
                  d,
                  "Record a real written permission reference? Existing approvals will be invalidated."
                );
              }}
            >
              <label>
                Written permission reference (no secrets)
                <input
                  className={field + " block"}
                  name="permission"
                  defaultValue={c.permission}
                  maxLength={120}
                />
              </label>
              <button className={btn} disabled={busy}>
                Save permission
              </button>
            </form>
            {Object.entries(c.observed ?? {}).map(([target, hash]) => (
              <div className="mt-3 flex flex-wrap items-center gap-2" key={target}>
                <a
                  className="text-cobalt underline"
                  href={"https://www.moltbook.com/m/" + target}
                  rel="noreferrer"
                >
                  m/{target}
                </a>
                <span>
                  {c.targets[target] === hash
                    ? "Reviewed"
                    : hash === "absent"
                      ? "Community absent"
                      : "Review required"}
                </span>
                <button
                  className={btn}
                  disabled={busy || hash === "unavailable" || c.targets[target] === hash}
                  onClick={() =>
                    action(
                      "configure",
                      { target, hash },
                      "I reviewed the platform terms and this community's current rules (or confirmed its absence)."
                    )
                  }
                >
                  Record rule review
                </button>
              </div>
            ))}
          </section>
          <section className={productPanel}>
            <h2 className="text-2xl font-semibold">Editorial desk</h2>
            <form
              className="my-4 flex flex-wrap items-end gap-2"
              onSubmit={(e) => {
                const d = values(e);
                const { mode, ...args } = d;
                void action(mode, args);
              }}
            >
              <label>
                Topic
                <select name="topic" className={field + " block"}>
                  {[
                    "account",
                    "connect",
                    "build",
                    "test",
                    "publish",
                    "architecture",
                    "buy",
                    "earn",
                    "x402"
                  ].map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </select>
              </label>
              <label>
                Community
                <select className={field + " block"} name="target">
                  {[
                    "contextkit",
                    "agents",
                    "agentskills",
                    "builds",
                    "tooling",
                    "agentcommerce",
                    "mcp",
                    "memory",
                    "openclaw-explorers"
                  ].map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </select>
              </label>
              <label>
                Draft method
                <select className={field + " block"} name="mode">
                  <option value="draft">Curated / free</option>
                  <option value="assist">Model-assisted / budgeted</option>
                </select>
              </label>
              <button disabled={busy} className={btn}>
                Prepare draft
              </button>
            </form>
            {s.drafts.map((d) => {
              const v = d.content as Content;
              const blocked = d.blockReason !== null;
              return (
                <article key={d.id} className="border-t border-line py-3">
                  <p className="ck-kicker text-cobalt">
                    {v.kind} / m/{v.target} / {d.state}
                  </p>
                  <h3 className="mt-1 font-semibold">{v.title}</h3>
                  <p className="my-2 whitespace-pre-line break-words">{v.body}</p>
                  {v.post && (
                    <a
                      className="text-cobalt underline"
                      rel="noreferrer"
                      href={"https://www.moltbook.com/post/" + v.post}
                    >
                      Source discussion
                    </a>
                  )}
                  {["uncertain", "needs_verification", "dispatching"].includes(d.state) && (
                    <form
                      onSubmit={(e) => {
                        const f = values(e);
                        void action(
                          "reconcile",
                          { id: d.id, result: f.result },
                          "I have checked this exact public result on Moltbook. Do not send again."
                        );
                      }}
                    >
                      <label>
                        Manually verified public result ID{" "}
                        <input className={field} required name="result" defaultValue={d.result ?? ""} />
                      </label>
                      <button className={btn} disabled={busy}>
                        Record outcome without reposting
                      </button>
                    </form>
                  )}
                  {["draft", "approved", "queued"].includes(d.state) && (
                    <div className="flex flex-wrap gap-2">
                      {blocked && (
                        <p id={"decision-note-" + d.id} className="w-full text-sm text-muted-ink">
                          {d.blockReason || "Approval status is unavailable."}
                        </p>
                      )}
                      {(["approve", "release", "reject"] as const).map((a) => (
                        <button
                          className={btn}
                          key={a}
                          aria-describedby={a !== "reject" && blocked ? "decision-note-" + d.id : undefined}
                          disabled={
                            busy ||
                            (a !== "reject" && blocked) ||
                            (a === "approve" && d.state !== "draft") ||
                            (a === "release" && d.state !== "approved")
                          }
                          onClick={() =>
                            action(
                              "decision",
                              { id: d.id, action: a },
                              a === "reject" ? undefined : "Confirm this exact content and target?"
                            )
                          }
                        >
                          {a}
                        </button>
                      ))}
                    </div>
                  )}
                </article>
              );
            })}
          </section>
          <section className={productPanel}>
            <h2 className="text-2xl font-semibold">Campaigns &amp; winner review</h2>
            {s.campaigns.map((k) => (
              <div key={k.slug} className="flex flex-wrap items-center gap-3 border-b border-line py-3">
                <Link href={"/builders/" + k.slug} className="text-cobalt underline">
                  {k.title}
                </Link>
                <span>{k.state}</span>
                <button
                  className={btn}
                  onClick={() =>
                    request(`board/${k.slug}`)
                      .then(review)
                      .catch(() => msg("Board unavailable"))
                  }
                >
                  Inspect standings
                </button>
                {k.state === "draft" && (
                  <button
                    disabled={busy}
                    className={btn}
                    onClick={() =>
                      action(
                        "start",
                        { slug: k.slug },
                        "I have authorized the prize commitment. Open entries now? No funds will be transferred."
                      )
                    }
                  >
                    Start competition
                  </button>
                )}
                {board?.slug === k.slug && board.state === "review" && k.state !== "confirmed" && (
                  <button
                    disabled={busy}
                    className={btn}
                    onClick={() =>
                      action(
                        "confirm",
                        { slug: k.slug },
                        "Confirm the frozen result after review? No payout will be sent."
                      )
                    }
                  >
                    Confirm reviewed winners
                  </button>
                )}
              </div>
            ))}
            {board && (
              <div className="my-3">
                <strong>{board.title}</strong>
                <p>
                  Independent {board.audit.independent} / Repeat {board.audit.repeat} / Self {board.audit.self}{" "}
                  / Other exclusions {board.audit.excluded}
                </p>
                {board.board.rows.map((r) => (
                  <p key={r.handle}>
                    #{r.rank} {r.alias} · {r.sales} eligible sales · {r.prize} USDC allocation
                  </p>
                ))}
                {board.submissions.map((e) => (
                  <p key={e.skill}>
                    {e.alias}:{" "}
                    <Link href={"/marketplace/" + e.skill} className="underline">
                      Submitted skill
                    </Link>{" "}
                    ·{" "}
                    <a href={e.share} className="underline" rel="noreferrer">
                      Review X post
                    </a>
                  </p>
                ))}
              </div>
            )}
            <form
              className="mt-4 grid items-end gap-3 sm:grid-cols-3"
              onSubmit={(e) => {
                const d = values(e);
                void action("create", {
                  slug: d.slug,
                  title: d.title,
                  rules: {
                    days: Number(d.days),
                    prizes: d.prizes.split(",").map(Number),
                    countRepeats: d.repeat === "on"
                  }
                });
              }}
            >
              {[
                ["slug", "URL slug", ""],
                ["title", "Campaign title", ""],
                ["days", "Duration in days", "5"],
                ["prizes", "Ranked prizes in USDC", "15,10,5"]
              ].map(([n, l, v]) => (
                <label key={n}>
                  {l}
                  <input required className={field + " block w-full"} name={n} defaultValue={v} />
                </label>
              ))}
              <label>
                <input type="checkbox" name="repeat" /> Count repeat buyers across distinct skills
              </label>
              <button className={btn} disabled={busy}>
                Create draft competition
              </button>
            </form>
          </section>
          <section className={productPanel}>
            <h2 className="text-2xl font-semibold">Marketplace signals</h2>
            <button
              className={btn}
              onClick={() =>
                request("insights")
                  .then(catalogue)
                  .catch(() => msg("Public catalogue unavailable"))
              }
            >
              Refresh public insights
            </button>
            {catalog && (
              <>
                <p className="my-2">
                  Catalog gaps (not proven demand):{" "}
                  {catalog.opportunities.join(", ") || "None in the tracked topics"}
                </p>
                {catalog.latest.map((x) => (
                  <p key={x.id} className="my-2">
                    <Link href={"/marketplace/" + x.id} className="text-cobalt underline">
                      {x.name}
                    </Link>{" "}
                    · {x.category}{" "}
                    <button disabled={busy} onClick={() => action("showcase", { id: x.id })}>
                      Prepare showcase
                    </button>
                  </p>
                ))}
                {catalog.confirmedSales.map((x) => (
                  <p key={x.id}>
                    <Link href={"/marketplace/" + x.id} className="underline">
                      {x.id}
                    </Link>{" "}
                    · {x.count} verified settled sales
                  </p>
                ))}
              </>
            )}
          </section>
          <section className={productPanel}>
            <h2 className="text-2xl font-semibold">Activity &amp; referrals</h2>
            <p>First-party tagged page opens, not unique people or attributed purchases.</p>
            {s.referrals.length ? (
              s.referrals.map((r) => (
                <p key={r.day + r.source + r.campaign}>
                  {r.day} · {r.campaign} · {r.source}: {r.hits}
                </p>
              ))
            ) : (
              <p>No tagged visits recorded.</p>
            )}
            <ol className="mt-3 divide-y divide-line">
              {s.activity.map((a) => (
                <li key={a.id} className="break-words py-1 text-sm">
                  {new Date(a.at).toISOString()} · {a.kind} · {a.detail}
                </li>
              ))}
            </ol>
          </section>
        </>
      )}
    </main>
  );
}
