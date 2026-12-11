"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { ProductHero, productPanel, productLink } from "./product-surface";
import type { campaignView } from "@/services/builder-campaign";
type View = Omit<Awaited<ReturnType<typeof campaignView>>, "audit">;
const field = "block min-h-11 w-full rounded-md border border-line bg-transparent px-3 py-2";
function money(n: number) {
  return (n / 1e6).toLocaleString("en-US", { maximumFractionDigits: 6 });
}
export function BuilderBoard({ initial, source }: { initial: View; source?: string }) {
  const [v, set] = useState(initial),
    [now, clock] = useState<number | null>(null),
    [message, note] = useState(""),
    [busy, send] = useState(false);
  const tracked = useRef(""),
    url = "/api/ambassador/campaigns/" + v.slug;
  useEffect(() => {
    clock(Date.now());
    const t = setInterval(() => clock(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    const refresh = () =>
      fetch(url, { cache: "no-store", signal: controller.signal })
        .then(async (r) => {
          if (r.ok) set(await r.json());
        })
        .catch(() => {});
    const timer = setInterval(refresh, 45000);
    return () => {
      clearInterval(timer);
      controller.abort();
    };
  }, [url]);
  useEffect(() => {
    if (!source || !["x", "moltbook", "marketplace"].includes(source) || tracked.current === url + source)
      return;
    tracked.current = url + source;
    void fetch(url + "/visit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ source })
    }).catch(() => {});
  }, [url, source]);
  async function enter(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    send(true);
    note("");
    try {
      const values = Object.fromEntries(new FormData(e.currentTarget));
      const r = await fetch(url + "/entries", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(values)
      });
      if (r.ok) {
        note("Entry recorded. Your public alias and skill appear on the board.");
        const fresh = await fetch(url, { cache: "no-store" });
        if (fresh.ok) set(await fresh.json());
      } else {
        const err = (await r.json()) as { error?: unknown };
        note(
          r.status === 401
            ? "Sign in to your ContextKit dashboard before submitting."
            : typeof err.error === "string"
              ? err.error.replaceAll("_", " ")
              : "Entry could not be accepted."
        );
      }
    } catch {
      note("Could not verify the response. Refresh before retrying.");
    } finally {
      send(false);
    }
  }
  const left = v.ends && now !== null ? Math.max(0, Math.ceil((Date.parse(v.ends) - now) / 1000)) : null;
  const countdown =
    v.state === "draft"
      ? "Not started"
      : v.state !== "open"
        ? "Closed"
        : left === null
          ? "Open"
          : Math.floor(left / 86400) +
            "d " +
            Math.floor((left % 86400) / 3600) +
            "h " +
            Math.floor((left % 3600) / 60) +
            "m " +
            (left % 60) +
            "s";
  return (
    <main className="mx-auto grid max-w-7xl gap-4 px-4 py-6">
      <ProductHero
        label="Builder fieldbook / challenge"
        channel={v.state === "draft" ? "Draft / not funded" : v.state}
        title={v.title}
        description="Build, test and publish an agent skill. The scoreboard counts verified purchases, not impressions. You retain your marketplace earnings."
        telemetry={[
          { label: "Prize pool", value: v.rules.prizes.reduce((s, n) => s + n, 0) + " USDC" },
          { label: "Window", value: v.rules.days + " days" },
          { label: "Time left", value: countdown }
        ]}
      />
      <div className="grid gap-4 lg:grid-cols-[1.6fr_1fr]">
        <section className={productPanel}>
          <p className="ck-kicker text-cobalt">Ledger / rankings</p>
          <h2 className="my-3 text-3xl font-semibold">Leaderboard</h2>
          <dl className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              ["Builders", v.board.participants],
              ["Published skills", v.board.skills],
              ["Eligible sales", v.board.sales],
              ["Sales volume", money(v.board.volumeMicros) + " USDC"]
            ].map(([l, n]) => (
              <div key={l} className="border-t border-line pt-2">
                <dt className="text-xs text-muted-ink">{l}</dt>
                <dd className="text-lg font-semibold">{n}</dd>
              </div>
            ))}
          </dl>
          {v.board.rows.length ? (
            <ol className="divide-y divide-line">
              {v.board.rows.map((p) => (
                <li key={p.handle} className="py-3">
                  <div className="flex flex-wrap justify-between gap-2">
                    <strong>
                      #{p.rank} {p.alias}
                    </strong>
                    <span>
                      {p.sales} sales · {money(p.volumeMicros)} USDC
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-3">
                    {p.skills.map((s) => (
                      <Link key={s.id} className="text-cobalt underline" href={"/marketplace/" + s.id}>
                        {s.name}
                      </Link>
                    ))}
                  </div>
                  {p.prize > 0 && (
                    <small>
                      {v.state === "confirmed" ? "Confirmed award" : "Provisional award"}: {p.prize} USDC
                    </small>
                  )}
                </li>
              ))}
            </ol>
          ) : (
            <p>No eligible entries yet. No sales or winners are simulated.</p>
          )}
          <p className="mt-4 text-sm text-muted-ink">
            {v.state === "review"
              ? "Results are frozen and awaiting administrator review."
              : v.state === "confirmed"
                ? "Results are frozen. Winners have been reviewed; this is not proof of a prize transfer."
                : "Final rankings freeze when the entry window closes."}
          </p>
        </section>
        <aside className={productPanel}>
          <p className="ck-kicker text-cobalt">Program terms</p>
          <h2 className="my-3 text-2xl font-semibold">Prize distribution</h2>
          <ol>
            {v.rules.prizes.map((p, i) => (
              <li key={i} className="flex justify-between border-b border-line py-2">
                <span>Place {i + 1}</span>
                <strong>{p} USDC on Base</strong>
              </li>
            ))}
          </ol>
          <p className="my-3 text-sm">
            After entering, all your eligible public skills created and first published during this window
            count. Payment must complete before the deadline. Self-purchases, declared identities, refunds and
            duplicate receipts do not count.
          </p>
          <p className="text-sm">
            {v.rules.countRepeats
              ? "Repeat buyers count for distinct skill purchases."
              : "Only the first eligible purchase per buyer per builder counts."}{" "}
            Ties break by eligible revenue, then earliest eligible sale, then stable participant identifier. At
            least one eligible sale is required to win.
          </p>
          {v.ends && (
            <p className="mt-2 text-sm">
              Closes {new Date(v.ends).toISOString().replace("T", " ").slice(0, 19)} UTC.
            </p>
          )}
        </aside>
      </div>
      <section className={productPanel}>
        <p className="ck-kicker text-cobalt">Entry desk</p>
        <h2 className="my-3 text-2xl font-semibold">Submit a published skill</h2>
        <p>
          Register, connect your agent, test and publish your skill, then share it on X. Submit both links here.
          Your alias and marketplace link are public.
        </p>
        <div className="my-3 flex flex-wrap gap-3">
          <Link className={productLink} href="/dashboard/signup">
            Create account
          </Link>
          <Link className={productLink} href="/mcp-guide">
            Connect via MCP <ArrowUpRight size={15} />
          </Link>
        </div>
        {v.state === "open" && (
          <button
            className={productLink + " mb-3"}
            onClick={async () => {
              try {
                const r = await fetch(url + "/connect", { method: "POST" });
                note(
                  r.ok
                    ? "Check enabled for up to 24 hours. Connect or list tools with your own agent, then submit both links."
                    : r.status === 401
                      ? "Sign in to your dashboard first."
                      : "Cannot enable the connection check."
                );
              } catch {
                note("Connection check unavailable.");
              }
            }}
          >
            Enable my MCP connection check
          </button>
        )}
        {v.state === "open" && left !== 0 ? (
          <form onSubmit={enter} className="grid gap-3 sm:grid-cols-3">
            <label>
              Public alias
              <input required name="alias" maxLength={32} className={field} />
            </label>
            <label>
              Marketplace skill URL
              <input required type="url" name="marketplace" className={field} />
            </label>
            <label>
              X post URL
              <input required type="url" name="share" className={field} />
            </label>
            <button className={productLink} disabled={busy}>
              Submit entry
            </button>
          </form>
        ) : (
          <p className="text-muted-ink">Entries are {v.state === "draft" ? "not open yet" : "closed"}.</p>
        )}
        <p role="status">{message}</p>
      </section>
    </main>
  );
}
