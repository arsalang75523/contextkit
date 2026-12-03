"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Activity, Archive, ArrowRight, ArrowUpRight, Banknote, BarChart3, CheckCircle2, CircleGauge, CreditCard, Eye, EyeOff, KeyRound, LockKeyhole, LogOut, PackageCheck, RefreshCw, ShieldCheck, Star, Store, Wallet, Webhook, Zap } from "lucide-react";
import { CodeBlock } from "@/components/code-block";
import { SellerPayoutPanel } from "@/components/seller-payout-panel";
import { WalletCreditCheckout, type CreditInvoicePayload } from "@/components/wallet-credit-checkout";

type View = "overview" | "skills" | "readiness" | "keys" | "usage" | "webhooks" | "payments" | "credits";
type ApiData = Record<string, unknown>;

const routes: Array<[View, string, string]> = [
  ["overview", "Overview", "/api/analytics/overview"],
  ["skills", "Seller", "/api/dashboard/skills"],
  ["readiness", "Readiness", "/api/public/launch-readiness"],
  ["keys", "API Keys", "/api/auth/my-keys"],
  ["usage", "Usage", "/api/analytics/usage"],
  ["webhooks", "Webhooks", "/api/webhooks/deliveries"],
  ["payments", "Payments", "/api/analytics/payments"],
  ["credits", "Credits", "/api/auth/credits"]
];

const allScopes = ["context:write", "analytics:read", "webhooks:write", "keys:read"] as const;
const dashboardInput = "block h-11 w-full min-w-0 rounded-md border border-line bg-ink/80 px-3 text-base text-white outline-none focus:border-mint sm:text-sm";

export function DashboardClient({ view = "overview" }: { view?: View }) {
  const [apiKey, setApiKey] = useState("");
  const [data, setData] = useState<ApiData | null>(null);
  const [account, setAccount] = useState<ApiData | null>(null);
  const [message, setMessage] = useState("");
  const [actionResult, setActionResult] = useState<ApiData | null>(null);
  const [newKey, setNewKey] = useState<Record<string, unknown> | null>(null);
  const [keyName, setKeyName] = useState("Production key");
  const [environment, setEnvironment] = useState<"test" | "live">("live");
  const [scopes, setScopes] = useState<string[]>([...allScopes]);
  const [webhookUrl, setWebhookUrl] = useState("");
  const [webhookEvents, setWebhookEvents] = useState("payment.received,request.completed,handoff.generated");
  const [replayEventId, setReplayEventId] = useState("");
  const [topUpAmount, setTopUpAmount] = useState("10");
  const route = routes.find(([key]) => key === view) ?? routes[0];

  useEffect(() => {
    const stored = window.localStorage.getItem("contextkit_api_key") ?? "";
    setApiKey(stored);
    void (async () => {
      await loadMe();
      await load(stored);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view]);

  async function loadMe() {
    const response = await fetch("/api/dashboard/me");
    const payload = (await response.json()) as { account?: ApiData };
    setAccount(payload.account ?? null);
  }

  async function load(keyOverride?: string) {
    const key = keyOverride ?? apiKey;
    window.localStorage.setItem("contextkit_api_key", key);
    const headers: Record<string, string> = key ? { Authorization: `Bearer ${key}` } : {};
    if (view === "keys") {
      const response = await fetch("/api/auth/my-keys");
      setData(await response.json());
      return;
    }
    const response = await fetch(route[2], { headers });
    setData(await response.json());
  }

  async function createKey() {
    const response = await fetch("/api/dashboard/create-key", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: keyName, environment, scopes })
    });
    const payload = (await response.json()) as Record<string, unknown>;
    setMessage("");
    setActionResult(null);
    if (typeof payload.key === "string") {
      window.localStorage.setItem("contextkit_api_key", payload.key);
      setApiKey(payload.key);
      setNewKey(payload);
    }
    await load(typeof payload.key === "string" ? payload.key : undefined);
  }

  async function revokeKey(keyId: string) {
    const response = await fetch("/api/auth/revoke-own-key", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ keyId })
    });
    const payload = await response.json() as ApiData;
    setMessage("Key revocation request completed.");
    setActionResult(payload);
    setNewKey(null);
    await load();
  }

  async function registerWebhook() {
    const response = await fetch("/api/webhooks/register", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        url: webhookUrl,
        events: webhookEvents.split(",").map((event) => event.trim()).filter(Boolean)
      })
    });
    const payload = await response.json() as ApiData;
    setMessage("Webhook registration request completed.");
    setActionResult(payload);
    await loadWebhookEndpoints();
  }

  async function loadWebhookEndpoints() {
    const response = await fetch("/api/webhooks/endpoints", {
      headers: { Authorization: `Bearer ${apiKey}` }
    });
    setData(await response.json());
  }

  async function replayWebhook() {
    const response = await fetch("/api/webhooks/replay", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ eventId: replayEventId })
    });
    const payload = await response.json() as ApiData;
    setMessage("Webhook replay request completed.");
    setActionResult(payload);
  }

  async function createTopUpInvoice() {
    const response = await fetch("/api/dashboard/credits/top-up", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ amountUsd: Number(topUpAmount) })
    });
    const payload = await response.json() as ApiData;
    if (!response.ok) {
      const error = apiErrorMessage(payload, "Credit invoice request failed.");
      setMessage(error);
      setActionResult(payload);
      throw new Error(error);
    }
    const invoice = payload.invoice && typeof payload.invoice === "object" ? payload.invoice as Record<string, unknown> : null;
    if (!invoice?.id || !invoice.payTo || !invoice.tokenContract || !invoice.amountUnits) {
      throw new Error("Credit invoice returned incomplete payment details.");
    }
    setMessage("Secure USDC invoice created. Confirm the exact transfer in your wallet.");
    setActionResult(payload);
    return payload as CreditInvoicePayload;
  }

  async function verifyTopUpInvoice(invoiceId: string, txHash: string) {
    const response = await fetch("/api/dashboard/credits/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ invoiceId, txHash })
    });
    const payload = await response.json() as ApiData;
    setActionResult(payload);
    if (!response.ok) {
      const error = apiErrorMessage(payload, "Credit top-up verification failed.");
      setMessage(error);
      throw new Error(error);
    }
    setMessage("USDC payment verified. Credit balance updated automatically.");
    await load();
  }

  async function logout() {
    await fetch("/api/dashboard/logout", { method: "POST" }).catch(() => null);
    window.localStorage.removeItem("contextkit_api_key");
    setApiKey("");
    setAccount(null);
    setData({ status: "Logged out." });
  }

  return (
    <main className="relative min-h-screen min-w-0 px-3 py-4 sm:px-5 sm:py-8 md:py-10 [&_:is(a,button):focus-visible]:outline [&_:is(a,button):focus-visible]:outline-2 [&_:is(a,button):focus-visible]:-outline-offset-2 [&_:is(a,button):focus-visible]:outline-mint">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="agent-grid absolute inset-0 opacity-50" />
        <div className="absolute -left-48 top-24 h-[38rem] w-[38rem] rounded-full bg-mint/[0.08] blur-[110px]" />
        <div className="absolute -right-52 top-80 h-[30rem] w-[30rem] rounded-full bg-aqua/[0.07] blur-[110px]" />
      </div>
      <div className="relative mx-auto max-w-7xl">
        <section className="overflow-hidden rounded-[1.5rem] border border-white/[0.13] bg-carbon/75 shadow-[0_24px_90px_rgba(0,0,0,0.3)] backdrop-blur-xl">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-line px-4 py-3 font-mono text-[10px] uppercase tracking-[0.1em] text-white/60 sm:px-7 sm:tracking-[0.16em]">
            <span className="flex items-center gap-2"><span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-mint" /> ContextKit operations / online</span>
            <span className="hidden text-white/35 sm:inline">account-scoped control plane</span>
            <span className="text-mint">{account?.email ? "Authenticated" : "No session"}</span>
          </div>
          <div className="flex flex-col gap-4 px-4 py-5 sm:gap-6 sm:px-7 sm:py-7 md:flex-row md:items-end md:justify-between md:py-9">
            <div className="min-w-0">
              <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-mint">Developer dashboard</p>
              <h1 className="mt-2 text-balance text-2xl font-semibold tracking-[-0.045em] text-white sm:mt-3 sm:text-4xl">Operate agent memory and verified skills.</h1>
              <p className="mt-2 max-w-2xl text-sm leading-6 text-white/60 sm:mt-3 sm:text-base sm:leading-7">Create scoped keys, monitor usage, fund proof-gated skill compilation, and keep every agent integration observable.</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Link href="/dashboard/login" className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-line bg-ink/40 px-3.5 text-sm text-white/75 transition hover:border-mint/45 hover:text-white"><ShieldCheck className="h-4 w-4 shrink-0 text-mint" /> Login / sign up</Link>
              <button type="button" onClick={logout} className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-coral/20 px-3.5 text-sm text-white/65 transition hover:border-coral/50 hover:bg-coral/[0.06] hover:text-coral"><LogOut className="h-4 w-4 shrink-0" /> Logout</button>
            </div>
          </div>
          <nav aria-label="Dashboard sections" className="grid grid-cols-2 gap-px border-t border-line bg-line sm:grid-cols-4 xl:grid-cols-8">
            {routes.map(([key, label]) => (
              <Link key={key} href={key === "overview" ? "/dashboard" : `/dashboard/${key}`} aria-current={view === key ? "page" : undefined} className={`group flex min-h-11 min-w-0 items-center gap-2 px-3 py-2 text-sm transition sm:min-h-14 ${view === key ? "bg-[#13261e] font-semibold text-mint" : "bg-carbon text-white/70 hover:bg-alloy hover:text-white"}`}>
                <span aria-hidden="true" className={`grid h-7 w-7 shrink-0 place-items-center rounded-lg border ${view === key ? "border-mint/30 bg-mint/10 text-mint" : "border-line bg-ink/40 text-white/55 group-hover:text-white"}`}><DashboardIcon view={key} /></span>
                <span className="min-w-0 [overflow-wrap:anywhere]">{label}</span>
              </Link>
            ))}
          </nav>
        </section>

        <section className="mt-4 grid grid-cols-1 gap-4 sm:mt-5 sm:gap-5 lg:grid-cols-[minmax(0,1.08fr)_minmax(0,0.92fr)]">
          <div className="rounded-[1.25rem] border border-line bg-white/[0.03] p-4 sm:p-6">
            <div className="flex items-center justify-between gap-3"><div><p className="font-mono text-[10px] uppercase tracking-[0.16em] text-white/55">Session control</p><h2 className="mt-2 text-xl font-semibold text-white">Connect a scoped API key.</h2></div><span aria-hidden="true" className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-mint/25 bg-mint/[0.07]"><KeyRound className="h-4 w-4 text-mint" /></span></div>
            <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end">
              <label className="min-w-0 flex-1 text-sm text-white/70">
                Scoped API key (optional)
                <input value={apiKey} onChange={(event) => setApiKey(event.target.value)} placeholder="ck_live_..." autoCapitalize="none" spellCheck={false} className={`${dashboardInput} mt-1 font-mono`} />
              </label>
              <button type="button" onClick={() => load()} className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-xl bg-mint px-5 text-sm font-semibold text-ink transition hover:bg-white"><RefreshCw className="h-4 w-4 shrink-0" /> Refresh data</button>
            </div>
            <p className="mt-3 text-sm text-white/55">The dashboard session remains browser-local. Use a scoped live key only when an endpoint requires it.</p>
          </div>
          <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-[1.25rem] border border-line bg-line sm:grid-cols-3">
            <DashboardStat wide label="Account" value={account?.email ? String(account.email) : "No session"} />
            <DashboardStat label="Active key" value={apiKey ? `${apiKey.slice(0, 8)}...${apiKey.slice(-4)}` : "Not set"} />
            <DashboardStat label="Current view" value={route[1]} />
          </dl>
        </section>

        <DashboardView
          view={view}
          data={data}
          topUpAmount={topUpAmount}
          setTopUpAmount={setTopUpAmount}
          onCreateTopUpInvoice={createTopUpInvoice}
          onVerifyTopUpInvoice={verifyTopUpInvoice}
          onRefresh={() => load()}
        />

        {view === "keys" ? (
          <section className="mt-6 rounded-[1.25rem] border border-line bg-white/[0.035] p-4 sm:p-6">
            <h2 className="text-xl font-semibold text-white">Create scoped API key</h2>
            {newKey ? (
              <div className="mt-4 rounded-md border border-mint/30 bg-mint/10 p-3 sm:p-4">
                <p className="text-sm font-semibold text-mint">New API key created. Copy it now; it will not be shown again.</p>
                <div className="mt-3">
                  <CodeBlock code={JSON.stringify(newKey, null, 2)} />
                </div>
                <button type="button" onClick={() => setNewKey(null)} className="mt-3 min-h-11 rounded-md border border-line px-4 text-sm text-white/70">I saved this key</button>
              </div>
            ) : null}
            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_160px]">
              <label className="text-sm text-white/70">
                Key name
                <input value={keyName} onChange={(event) => setKeyName(event.target.value)} className={`${dashboardInput} mt-1`} />
              </label>
              <label className="text-sm text-white/70">
                Environment
                <select value={environment} onChange={(event) => setEnvironment(event.target.value as "test" | "live")} className={`${dashboardInput} mt-1`}>
                  <option value="live">live</option>
                  <option value="test">test</option>
                </select>
              </label>
            </div>
            <fieldset className="mt-4 min-w-0">
              <legend className="text-sm text-white/70">Scopes</legend>
              <div className="mt-2 flex flex-wrap gap-2">
                {allScopes.map((scope) => (
                  <button key={scope} type="button" aria-pressed={scopes.includes(scope)} onClick={() => setScopes((current) => current.includes(scope) ? current.filter((item) => item !== scope) : [...current, scope])} className={`min-h-11 rounded-md border px-3 py-2 text-sm ${scopes.includes(scope) ? "border-mint bg-mint/10 text-mint" : "border-line text-white/65"}`}>
                    {scope}
                  </button>
                ))}
              </div>
            </fieldset>
            <button type="button" onClick={createKey} className="mt-4 min-h-11 w-full rounded-md bg-mint px-5 text-sm font-medium text-ink sm:w-auto">Create key</button>
            <KeyList data={data} onRevoke={revokeKey} />
          </section>
        ) : null}

        {view === "webhooks" ? (
          <section className="mt-6 rounded-[1.25rem] border border-line bg-white/[0.035] p-4 sm:p-6">
            <h2 className="text-xl font-semibold text-white">Webhook endpoints</h2>
            <div className="mt-4 grid grid-cols-1 gap-3">
              <label className="text-sm text-white/70">
                Endpoint URL
                <input value={webhookUrl} onChange={(event) => setWebhookUrl(event.target.value)} placeholder="https://your-agent.com/contextkit/events" inputMode="url" autoCapitalize="none" spellCheck={false} className={`${dashboardInput} mt-1`} />
              </label>
              <label className="text-sm text-white/70">
                Events (comma-separated)
                <input value={webhookEvents} onChange={(event) => setWebhookEvents(event.target.value)} placeholder="payment.received,request.completed" autoCapitalize="none" spellCheck={false} className={`${dashboardInput} mt-1`} />
              </label>
              <div className="flex flex-wrap gap-3">
                <button type="button" onClick={registerWebhook} className="min-h-11 flex-1 rounded-md bg-mint px-3 text-sm font-medium text-ink sm:flex-none sm:px-5">Register webhook</button>
                <button type="button" onClick={loadWebhookEndpoints} className="min-h-11 flex-1 rounded-md border border-line px-3 text-sm text-white/70 sm:flex-none sm:px-5">List endpoints</button>
              </div>
            </div>
            <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
              <label className="text-sm text-white/70">
                Event ID to replay
                <input value={replayEventId} onChange={(event) => setReplayEventId(event.target.value)} placeholder="evt_..." autoCapitalize="none" spellCheck={false} className={`${dashboardInput} mt-1`} />
              </label>
              <button type="button" onClick={replayWebhook} className="min-h-11 rounded-md border border-line px-5 text-sm text-white/70">Replay event</button>
            </div>
          </section>
        ) : null}

        <section className="mt-6 overflow-hidden rounded-[1.25rem] border border-line bg-carbon/70">
          <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-4 sm:px-5"><div><h2 className="font-mono text-[10px] uppercase tracking-[0.18em] text-white/55">Live data stream</h2><p className="mt-1 text-sm text-white/60">{view === "readiness" ? "Public launch-gate telemetry. No token launch is active." : "Raw account-scoped API response."}</p></div><Zap aria-hidden="true" className="h-4 w-4 shrink-0 text-mint" /></div>
          <div className="p-3 sm:p-5"><CodeBlock code={JSON.stringify(actionResult ? { message, actionResult, data } : data ?? { status: "Loading live dashboard data..." }, null, 2)} /></div>
        </section>
      </div>
    </main>
  );
}

function DashboardIcon({ view }: { view: View }) {
  const props = { className: "h-4 w-4" };
  if (view === "skills") return <Store {...props} />;
  if (view === "readiness") return <CircleGauge {...props} />;
  if (view === "keys") return <KeyRound {...props} />;
  if (view === "usage") return <Activity {...props} />;
  if (view === "webhooks") return <Webhook {...props} />;
  if (view === "payments") return <CreditCard {...props} />;
  if (view === "credits") return <Wallet {...props} />;
  return <BarChart3 {...props} />;
}

function DashboardStat({ label, value, wide = false }: { label: string; value: string; wide?: boolean }) {
  return (
    <div className={`min-w-0 bg-carbon/90 p-3 [overflow-wrap:anywhere] sm:p-4 ${wide ? "col-span-2 sm:col-span-1" : ""}`}>
      <dt className="font-mono text-[10px] uppercase tracking-[0.14em] text-white/55">{label}</dt>
      <dd className="mt-1 text-sm font-medium text-white sm:mt-2">{value}</dd>
    </div>
  );
}

function DashboardView({
  view,
  data,
  topUpAmount,
  setTopUpAmount,
  onCreateTopUpInvoice,
  onVerifyTopUpInvoice,
  onRefresh
}: {
  view: View;
  data: ApiData | null;
  topUpAmount: string;
  setTopUpAmount: (value: string) => void;
  onCreateTopUpInvoice: () => Promise<CreditInvoicePayload>;
  onVerifyTopUpInvoice: (invoiceId: string, txHash: string) => Promise<void>;
  onRefresh: () => Promise<void>;
}) {
  if (!data) {
    return (
      <section className="mt-6 rounded-md border border-line bg-white/[0.035] p-4 text-sm text-white/55 sm:p-5">
        Loading real {view} data from ContextKit storage.
      </section>
    );
  }
  if (view === "overview") return <OverviewData data={data} />;
  if (view === "skills") return <SkillsData data={data} onRefresh={onRefresh} />;
  if (view === "readiness") return <ReadinessData data={data} />;
  if (view === "usage") return <UsageData data={data} />;
  if (view === "payments") return <PaymentsData data={data} />;
  if (view === "credits") {
    return (
      <CreditsData
        data={data}
        topUpAmount={topUpAmount}
        setTopUpAmount={setTopUpAmount}
        onCreateTopUpInvoice={onCreateTopUpInvoice}
        onVerifyTopUpInvoice={onVerifyTopUpInvoice}
      />
    );
  }
  if (view === "webhooks") return <WebhookData data={data} />;
  return null;
}

function SkillsData({ data, onRefresh }: { data: ApiData; onRefresh: () => Promise<void> }) {
  const totals = data.totals && typeof data.totals === "object" ? data.totals as Record<string, unknown> : {};
  const payout = data.payout && typeof data.payout === "object" ? data.payout as Record<string, unknown> : {};
  const beta = data.beta && typeof data.beta === "object" ? data.beta as Record<string, unknown> : {};
  const listings = Array.isArray(data.listings) ? data.listings as Array<Record<string, unknown>> : [];
  const recentSales = Array.isArray(data.recentSales) ? data.recentSales as Array<Record<string, unknown>> : [];
  const authError = data.error && typeof data.error === "object" ? data.error as Record<string, unknown> : null;

  if (authError) {
    return (
      <section className="mt-6 rounded-[1.25rem] border border-amber/25 bg-amber/[0.06] p-4 sm:p-6">
        <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-amber">Seller access</p>
        <h2 className="mt-2 text-2xl font-semibold text-white">Log in to see your skill economy.</h2>
        <p className="mt-3 max-w-xl text-sm leading-6 text-white/52">Published skills, paid installs, reviews, revenue, and the next payout window are account-scoped.</p>
        <Link href="/dashboard/login" className="mt-5 inline-flex min-h-11 items-center gap-2 rounded-lg bg-mint px-4 text-sm font-semibold text-ink">Login / sign up <ArrowRight className="h-4 w-4" /></Link>
      </section>
    );
  }

  return (
    <section className="mt-6 space-y-5">
      <div className="overflow-hidden rounded-[1.25rem] border border-mint/20 bg-mint/[0.045] p-4 sm:p-6">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-3">
              <p className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.16em] text-mint"><Store className="h-3.5 w-3.5" /> Seller control plane</p>
              {beta.enabled ? (
                <span className={`rounded-full border px-2.5 py-1 font-mono text-[8px] uppercase tracking-[0.12em] ${beta.allowed ? "border-mint/25 bg-mint/[0.07] text-mint" : "border-amber/25 bg-amber/[0.07] text-amber"}`}>
                  {beta.allowed ? "beta seller approved" : "beta invite required"}
                </span>
              ) : null}
            </div>
            <h2 className="mt-3 text-2xl font-semibold tracking-[-0.04em] text-white sm:text-3xl">Turn verified work into a revenue stream.</h2>
            <p className="mt-3 max-w-2xl text-sm leading-6 text-white/52">Public reputation is earned from real installs, reproducible evidence, and buyer feedback. This is a ledger view, not a simulated payout.</p>
          </div>
          <Link href="/marketplace" className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-lg border border-mint/30 px-4 text-sm text-mint transition hover:bg-mint/10 hover:text-white sm:self-start lg:self-auto">Open marketplace <ArrowRight className="h-4 w-4" /></Link>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:gap-3 xl:grid-cols-5">
        <Metric label="Published skills" value={`${String(totals.published ?? 0)} / ${String(totals.skills ?? 0)}`} />
        <Metric label="Paid installs" value={String(totals.installs ?? 0)} />
        <Metric label="Sales" value={String(totals.sales ?? 0)} />
        <Metric label="Revenue" value={`$${Number(totals.revenueUsd ?? 0).toFixed(3)}`} />
        <Metric label="Avg rating" value={Number(totals.averageRating ?? 0) ? `${totals.averageRating}/5` : "No reviews"} />
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.78fr)]">
        <div className="overflow-hidden rounded-[1.25rem] border border-line bg-white/[0.035]">
          <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-4 sm:px-5">
            <div><p className="font-mono text-[9px] uppercase tracking-[0.16em] text-white/38">Per-skill performance</p><h3 className="mt-1 text-xl font-semibold text-white">Listings</h3></div>
            <PackageCheck className="h-4 w-4 shrink-0 text-mint" />
          </div>
          <div className="divide-y divide-line">
            {listings.length ? listings.map((listing) => (
              <ListingControl key={String(listing.id)} listing={listing} onRefresh={onRefresh} />
            )) : <p className="p-6 text-sm text-white/45">No compiled skill records yet. Run the skill compiler after a completed, tested agent workflow.</p>}
          </div>
        </div>

        <SellerPayoutPanel payout={payout} onRefresh={onRefresh} />
      </div>

      <div className="rounded-[1.25rem] border border-line bg-white/[0.025] p-4 sm:p-5">
        <div className="flex items-center justify-between gap-3"><div><p className="font-mono text-[10px] uppercase tracking-[0.16em] text-white/55">Recent sales</p><h3 className="mt-1 text-lg font-semibold text-white">Latest install ledger entries</h3></div><Banknote className="h-4 w-4 shrink-0 text-mint" /></div>
        <div className="mt-4 grid grid-cols-1 gap-2 md:grid-cols-2">
          {recentSales.length ? recentSales.slice(0, 8).map((sale) => (
            <div key={String(sale.id)} className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-1 rounded-lg border border-line bg-ink/60 p-3 text-xs">
              <span className="col-span-2 font-mono text-white/75 [overflow-wrap:anywhere]">{String(sale.skillId)}</span>
              <span className="text-white/55">{new Date(String(sale.createdAt)).toLocaleDateString()}</span>
              <span className="font-mono tabular-nums text-mint">${Number(sale.amountUsd ?? 0).toFixed(3)}</span>
            </div>
          )) : <p className="text-sm text-white/42">No sale event recorded yet.</p>}
        </div>
      </div>
    </section>
  );
}

function ListingControl({
  listing,
  onRefresh
}: {
  listing: Record<string, unknown>;
  onRefresh: () => Promise<void>;
}) {
  const [pendingAction, setPendingAction] = useState<"delist" | "relist" | "archive" | null>(null);
  const [feedback, setFeedback] = useState("");
  const id = String(listing.id);
  const visibility = String(listing.visibility ?? "private");
  const archived = visibility === "archived";
  const publicListing = visibility === "public";

  async function updateLifecycle(action: "delist" | "relist" | "archive") {
    const confirmation = action === "archive"
      ? "Archive this skill permanently? It cannot be restored; existing buyers keep access."
      : action === "delist"
        ? "Remove this skill from new marketplace sales? Existing buyers keep access."
        : "Relist this validated skill for marketplace discovery and new sales?";
    if (!window.confirm(confirmation)) return;

    setPendingAction(action);
    setFeedback("");
    try {
      const response = await fetch(`/api/dashboard/skills/${id}/lifecycle`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action })
      });
      const payload = await response.json() as ApiData;
      if (!response.ok) throw new Error(apiErrorMessage(payload, `Could not ${action} this listing.`));
      setFeedback(action === "delist"
        ? "Delisted. Existing buyer access is preserved."
        : action === "archive"
          ? "Archived permanently. Existing buyer access is preserved."
          : "Relisted after validation checks.");
      await onRefresh();
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : "Listing action failed.");
    } finally {
      setPendingAction(null);
    }
  }

  return (
    <div className="px-4 py-4 [overflow-wrap:anywhere] transition hover:bg-white/[0.025] sm:px-5">
      <div className="flex flex-col gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2">
            <Link href={`/marketplace/${id}`} className="inline-flex min-h-11 min-w-0 items-center font-medium text-white transition hover:text-mint">
              {String(listing.name)}
            </Link>
            <span className={`rounded-full border px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.1em] ${publicListing ? "border-mint/20 bg-mint/[0.06] text-mint" : archived ? "border-coral/20 bg-coral/[0.05] text-coral" : "border-line text-white/55"}`}>
              {visibility}
            </span>
          </div>
          <p className="mt-1 text-xs text-white/55">v{String(listing.version)} · {String(listing.reviewCount ?? 0)} reviews · validation {String(listing.validationScore ?? 0)}/100</p>
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs sm:text-sm">
            <span className="text-white/60"><span className="text-white">{String(listing.sales ?? 0)}</span> installs</span>
            <span className="flex items-center gap-1 text-amber"><Star className="h-3.5 w-3.5 shrink-0 fill-amber" /> {Number(listing.rating ?? 0) ? String(listing.rating) : "new"}</span>
            <span className="font-mono text-mint">${Number(listing.earnedUsd ?? 0).toFixed(3)}</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {!archived ? (
              <button
                type="button"
                disabled={pendingAction !== null}
                onClick={() => void updateLifecycle(publicListing ? "delist" : "relist")}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-line px-2.5 text-xs text-white/65 transition hover:border-mint/35 hover:text-mint disabled:opacity-45"
              >
                {publicListing ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                {pendingAction === (publicListing ? "delist" : "relist") ? "Working..." : publicListing ? "Delist" : "Relist"}
              </button>
            ) : null}
            {!archived ? (
              <button
                type="button"
                disabled={pendingAction !== null}
                onClick={() => void updateLifecycle("archive")}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-coral/20 px-2.5 text-xs text-white/65 transition hover:border-coral/45 hover:text-coral disabled:opacity-45"
              >
                <Archive className="h-3.5 w-3.5" />
                {pendingAction === "archive" ? "Archiving..." : "Archive"}
              </button>
            ) : null}
            <Link href={`/marketplace/${id}`} className="inline-flex min-h-11 items-center gap-1 rounded-lg border border-line px-2.5 text-xs text-white/65 transition hover:text-white">
              View <ArrowUpRight className="h-3 w-3" />
            </Link>
          </div>
        </div>
      </div>
      {feedback ? <p className={`mt-3 text-xs ${feedback.includes("preserved") || feedback.includes("Relisted") ? "text-mint" : "text-coral"}`}>{feedback}</p> : null}
    </div>
  );
}

function ReadinessData({ data }: { data: ApiData }) {
  const summary = data.summary && typeof data.summary === "object" ? data.summary as Record<string, unknown> : {};
  const policy = data.policy && typeof data.policy === "object" ? data.policy as Record<string, unknown> : {};
  const gates = Array.isArray(data.gates) ? data.gates as Array<Record<string, unknown>> : [];
  const utilities = Array.isArray(data.utilityDesign) ? data.utilityDesign as Array<Record<string, unknown>> : [];
  const progress = Math.max(0, Math.min(Number(summary.progressPercent ?? 0), 100));

  return (
    <section className="mt-6 space-y-5">
      <div className="relative overflow-hidden rounded-[1.25rem] border border-aqua/20 bg-aqua/[0.04] p-4 sm:p-6">
        <div className="pointer-events-none absolute -right-16 -top-24 h-64 w-64 rounded-full bg-aqua/10 blur-3xl" />
        <div className="relative flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <p className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.17em] text-aqua">
              <CircleGauge className="h-3.5 w-3.5" /> Closed-beta launch gates
            </p>
            <h2 className="mt-3 text-2xl font-semibold tracking-[-0.04em] text-white sm:text-3xl">Usage first. Utility later.</h2>
            <p className="mt-3 max-w-2xl text-sm leading-6 text-white/52">This board measures marketplace demand, quality, retention, and real USDC settlement. No token contract, sale, airdrop, or launch is active.</p>
          </div>
          <div className="min-w-0 rounded-xl border border-aqua/20 bg-ink/65 p-4 [overflow-wrap:anywhere] lg:min-w-[220px]">
            <div className="flex flex-wrap items-end justify-between gap-x-3 gap-y-1">
              <span className="font-mono text-[9px] uppercase tracking-[0.14em] text-white/38">Gate completion</span>
              <span className="font-mono text-2xl text-aqua">{progress}%</span>
            </div>
            <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-white/[0.08]">
              <div className="h-full rounded-full bg-aqua transition-[width]" style={{ width: `${progress}%` }} />
            </div>
            <p className="mt-3 text-xs text-white/40">{String(summary.passed ?? 0)} of {String(summary.total ?? gates.length)} gates passed · token launch {String(data.tokenLaunch ?? "not-started")}</p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {gates.map((gate) => {
          const passed = Boolean(gate.passed);
          const gateProgress = Math.max(0, Math.min(Number(gate.progressPercent ?? 0), 100));
          return (
            <div key={String(gate.key)} className={`rounded-xl border p-4 ${passed ? "border-mint/20 bg-mint/[0.045]" : "border-line bg-white/[0.025]"}`}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 [overflow-wrap:anywhere]">
                  <p className="font-mono text-[9px] uppercase tracking-[0.13em] text-white/35">{formatGateLabel(String(gate.key))}</p>
                  <p className="mt-2 text-xl font-semibold text-white">{String(gate.value ?? 0)} <span className="text-sm font-normal text-white/30">/ {String(gate.target ?? 0)}</span></p>
                </div>
                {passed ? <CheckCircle2 className="h-4 w-4 shrink-0 text-mint" /> : <LockKeyhole className="h-4 w-4 shrink-0 text-white/25" />}
              </div>
              <div className="mt-4 h-1 overflow-hidden rounded-full bg-white/[0.07]">
                <div className={`h-full rounded-full ${passed ? "bg-mint" : "bg-aqua/55"}`} style={{ width: `${gateProgress}%` }} />
              </div>
            </div>
          );
        })}
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.86fr)]">
        <div className="overflow-hidden rounded-[1.25rem] border border-line bg-white/[0.025]">
          <div className="border-b border-line px-4 py-4 sm:px-5">
            <p className="font-mono text-[9px] uppercase tracking-[0.15em] text-white/35">Utility boundary</p>
            <h3 className="mt-1 text-xl font-semibold text-white">Live settlement vs locked design</h3>
          </div>
          <div className="divide-y divide-line">
            {utilities.map((item) => {
              const live = item.status === "live";
              return (
                <div key={String(item.utility)} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-4 [overflow-wrap:anywhere] sm:px-5">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg border ${live ? "border-mint/25 bg-mint/10 text-mint" : "border-line bg-ink/50 text-white/28"}`}>
                      {live ? <CheckCircle2 className="h-3.5 w-3.5" /> : <LockKeyhole className="h-3.5 w-3.5" />}
                    </span>
                    <span className={live ? "text-white" : "text-white/48"}>{String(item.utility)}</span>
                  </div>
                  <span className={`rounded-full border px-2.5 py-1 font-mono text-[8px] uppercase tracking-[0.12em] ${live ? "border-mint/25 text-mint" : "border-line text-white/30"}`}>{String(item.status)}</span>
                </div>
              );
            })}
          </div>
        </div>

        <div className="rounded-[1.25rem] border border-amber/20 bg-amber/[0.035] p-4 [overflow-wrap:anywhere] sm:p-5">
          <p className="font-mono text-[9px] uppercase tracking-[0.15em] text-amber">Launch policy</p>
          <h3 className="mt-2 text-xl font-semibold text-white">Evidence before speculation.</h3>
          <p className="mt-4 text-sm leading-6 text-white/52">{String(policy.launchRule ?? "No token launch until every launch gate passes.")}</p>
          <div className="mt-5 grid gap-3">
            <ReadinessPolicy label="Current phase" value={String(data.status ?? "closed-beta")} />
            <ReadinessPolicy label="Settlement" value={String(policy.settlementAsset ?? "USDC on Base")} />
            <ReadinessPolicy label="Beta policy" value={String(policy.beta ?? "Monitored seller onboarding")} />
          </div>
          <p className="mt-5 border-t border-amber/10 pt-4 font-mono text-[9px] uppercase tracking-[0.11em] text-white/27">
            Updated {data.generatedAt ? new Date(String(data.generatedAt)).toLocaleString() : "from live telemetry"}
          </p>
        </div>
      </div>
    </section>
  );
}

function ReadinessPolicy({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-amber/10 bg-ink/55 p-3">
      <p className="font-mono text-[8px] uppercase tracking-[0.12em] text-white/30">{label}</p>
      <p className="mt-1 text-sm leading-5 text-white/65">{value}</p>
    </div>
  );
}

function formatGateLabel(value: string) {
  return value.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, (character) => character.toUpperCase());
}

function OverviewData({ data }: { data: ApiData }) {
  return (
    <section className="mt-6 grid grid-cols-2 gap-2 sm:gap-4 md:grid-cols-4">
      <Metric label="Requests" value={String(data.totalRequests ?? 0)} />
      <Metric label="Saved tokens" value={String(data.savedTokens ?? 0)} />
      <Metric label="Avg latency" value={`${data.averageLatencyMs ?? 0}ms`} />
      <Metric label="Tracked x402" value={`$${Number(data.paymentTotal ?? 0).toFixed(3)}`} />
    </section>
  );
}

function UsageData({ data }: { data: ApiData }) {
  const endpoints = Array.isArray(data.endpoints) ? data.endpoints as Array<Record<string, unknown>> : [];
  const requests = Array.isArray(data.requests) ? data.requests as Array<Record<string, unknown>> : [];
  return (
    <section className="mt-6 grid grid-cols-1 gap-4 sm:gap-5 lg:grid-cols-[minmax(0,0.7fr)_minmax(0,1.3fr)]">
      <div className="rounded-md border border-line bg-white/[0.035] p-4 sm:p-5">
        <h2 className="font-semibold text-white">Top endpoints</h2>
        <div className="mt-4 grid gap-3">
          {endpoints.length ? endpoints.map((item) => (
            <div key={String(item.endpoint)} className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 rounded border border-line bg-ink/70 p-3 text-sm [overflow-wrap:anywhere]">
              <span className="min-w-0 text-white/75">{String(item.endpoint)}</span>
              <span className="font-semibold tabular-nums text-mint">{String(item.requests ?? 0)}</span>
            </div>
          )) : <p className="text-sm text-white/45">No requests recorded for this account/key yet.</p>}
        </div>
      </div>
      <div className="rounded-md border border-line bg-white/[0.035] p-4 sm:p-5">
        <h2 className="font-semibold text-white">Recent real requests</h2>
        <div className="mt-4 grid gap-3">
          {requests.slice(0, 8).map((item) => (
            <div key={String(item.requestId)} className="rounded border border-line bg-ink/70 p-3 text-sm [overflow-wrap:anywhere]">
              <div className="flex flex-wrap justify-between gap-x-3 gap-y-1">
                <span className="min-w-0 font-mono text-aqua">{String(item.route)}</span>
                <span className="text-white/55">{String(item.completedAt ?? "")}</span>
              </div>
              <p className="mt-2 text-white/55">tokens {String(item.inputTokens ?? 0)} → {String(item.outputTokens ?? 0)} · latency {String(item.latencyMs ?? 0)}ms · status {String(item.status ?? "unknown")}</p>
            </div>
          ))}
          {!requests.length ? <p className="text-sm text-white/45">No request logs recorded yet.</p> : null}
        </div>
      </div>
    </section>
  );
}

function PaymentsData({ data }: { data: ApiData }) {
  const summary = data.summary && typeof data.summary === "object" ? data.summary as Record<string, unknown> : {};
  const payments = Array.isArray(data.payments) ? data.payments as Array<Record<string, unknown>> : [];
  return (
    <section className="mt-6 rounded-md border border-line bg-white/[0.035] p-4 sm:p-5">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 sm:gap-4">
        <Metric label="Tracked revenue" value={`$${Number(summary.paymentTotal ?? 0).toFixed(3)}`} />
        <Metric label="Payment events" value={String(summary.paymentCount ?? payments.length)} />
        <Metric label="Source" value="Bankr x402 forwarded calls" />
      </div>
      <div className="mt-5 grid gap-3">
        {payments.slice(0, 10).map((payment) => (
          <div key={String(payment.id ?? payment.paymentId)} className="rounded border border-line bg-ink/70 p-3 text-sm [overflow-wrap:anywhere]">
            <p className="font-mono text-mint">{String(payment.route ?? payment.endpoint ?? "unknown")}</p>
            <p className="mt-2 text-white/55">${String(payment.amountUsd ?? payment.amount ?? 0)} · {String(payment.status ?? "recorded")} · {String(payment.createdAt ?? "")}</p>
          </div>
        ))}
        {!payments.length ? <p className="text-sm text-white/45">No ContextKit-tracked payment events yet. Bankr historical earnings remain visible in `bankr x402 list`.</p> : null}
      </div>
    </section>
  );
}

function CreditsData({
  data,
  topUpAmount,
  setTopUpAmount,
  onCreateTopUpInvoice,
  onVerifyTopUpInvoice
}: {
  data: ApiData;
  topUpAmount: string;
  setTopUpAmount: (value: string) => void;
  onCreateTopUpInvoice: () => Promise<CreditInvoicePayload>;
  onVerifyTopUpInvoice: (invoiceId: string, txHash: string) => Promise<void>;
}) {
  const events = Array.isArray(data.events) ? data.events as Array<Record<string, unknown>> : [];
  return (
    <section className="mt-6 rounded-md border border-line bg-white/[0.035] p-3 sm:p-5">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 sm:gap-4">
        <Metric label="API credit balance" value={`$${Number(data.balanceUsd ?? 0).toFixed(3)}`} />
        <Metric label="Owner" value={String(data.ownerId ?? "unknown")} />
        <Metric label="SDK mode" value="API key credits" />
      </div>
      <div className="mt-5 rounded-md border border-aqua/25 bg-aqua/10 p-4 text-sm leading-6 text-white/65">
        SDK and MCP users can run core memory tools plus the $0.01 evidence-gated skill compiler when this balance covers the endpoint price. Public skill listing still requires explicit approval; buyers use the $0.05 install lane. Insufficient balance returns the normal x402 payment challenge.
      </div>
      <div className="mt-5">
        <WalletCreditCheckout amount={topUpAmount} onAmountChange={setTopUpAmount} onCreateInvoice={onCreateTopUpInvoice} onVerifyPayment={onVerifyTopUpInvoice} />
      </div>
      <div className="mt-5 grid gap-3">
        {events.slice(0, 10).map((event) => (
          <div key={String(event.id)} className="rounded border border-line bg-ink/70 p-3 text-sm [overflow-wrap:anywhere]">
            <div className="flex flex-wrap justify-between gap-x-3 gap-y-1">
              <span className="font-mono text-mint">{String(event.type ?? "credit")}</span>
              <span className="text-white/45">{String(event.createdAt ?? "")}</span>
            </div>
            <p className="mt-2 text-white/55">
              amount ${String(event.amountUsd ?? 0)} · balance ${String(event.balanceAfterUsd ?? 0)} · {String(event.route ?? event.note ?? "")}
            </p>
          </div>
        ))}
        {!events.length ? <p className="text-sm text-white/45">No credit events yet. Connect a wallet above to fund SDK and MCP calls with Base USDC.</p> : null}
      </div>
    </section>
  );
}

function WebhookData({ data }: { data: ApiData }) {
  const deliveries = Array.isArray(data.deliveries) ? data.deliveries as Array<Record<string, unknown>> : [];
  const endpoints = Array.isArray(data.endpoints) ? data.endpoints as Array<Record<string, unknown>> : [];
  const rows = deliveries.length ? deliveries : endpoints;
  return (
    <section className="mt-6 rounded-md border border-line bg-white/[0.035] p-4 sm:p-5">
      <h2 className="font-semibold text-white">{deliveries.length ? "Recent webhook deliveries" : "Webhook endpoints"}</h2>
      <div className="mt-4 grid gap-3">
        {rows.slice(0, 10).map((row, index) => (
          <div key={String(row.id ?? index)} className="rounded border border-line bg-ink/70 p-3 text-sm [overflow-wrap:anywhere]">
            <p className="font-mono text-aqua">{String(row.url ?? row.eventId ?? row.id ?? "webhook")}</p>
            <p className="mt-2 text-white/55">status {String(row.status ?? "active")} · attempts {String(row.attempts ?? 0)} · {String(row.createdAt ?? row.deliveredAt ?? "")}</p>
          </div>
        ))}
        {!rows.length ? <p className="text-sm text-white/45">No webhook endpoints or deliveries recorded yet. Register a real endpoint above to start collecting delivery logs.</p> : null}
      </div>
    </section>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="relative min-w-0 overflow-hidden rounded-xl border border-line bg-ink/65 p-3 [overflow-wrap:anywhere] transition hover:border-mint/25 sm:p-4">
      <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-mint/45 to-transparent" />
      <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-white/55">{label}</p>
      <p className="mt-1 text-base font-semibold tabular-nums tracking-[-0.025em] text-white sm:mt-2 sm:text-lg">{value}</p>
    </div>
  );
}

function apiErrorMessage(payload: ApiData, fallback: string) {
  const error = payload.error && typeof payload.error === "object" ? payload.error as Record<string, unknown> : {};
  return typeof error.message === "string" && error.message ? error.message : fallback;
}

function KeyList({ data, onRevoke }: { data: ApiData | null; onRevoke: (keyId: string) => void }) {
  const keys = Array.isArray(data?.keys) ? data.keys as Array<{ id: string; name: string; maskedKey: string; revokedAt?: string }> : [];
  if (!keys.length) return null;
  return (
    <div className="mt-5 grid gap-3">
      {keys.map((key) => (
        <div key={key.id} className="flex flex-col justify-between gap-3 rounded border border-line bg-ink/70 p-3 sm:flex-row sm:items-center sm:p-4">
          <div className="min-w-0 [overflow-wrap:anywhere]">
            <p className="font-semibold text-white">{key.name}</p>
            <p className="mt-1 font-mono text-xs text-white/55">{key.maskedKey} {key.revokedAt ? "(revoked)" : ""}</p>
          </div>
          <button type="button" onClick={() => onRevoke(key.id)} className="min-h-11 shrink-0 self-start rounded-md border border-coral/40 px-4 text-sm text-coral sm:self-auto">Revoke</button>
        </div>
      ))}
    </div>
  );
}
