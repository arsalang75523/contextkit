"use client";

import { formatPrice, skillBuyPriceUsd, skillCompilePriceUsd } from "@/lib/pricing";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { Activity, Archive, ArrowRight, ArrowUpRight, Banknote, CheckCircle2, ChevronDown, CircleGauge, Eye, EyeOff, KeyRound, LockKeyhole, PackageCheck, Star, Store, Zap } from "lucide-react";
import { CodeBlock } from "@/components/code-block";
import { dashboardPrincipal, matchingBrowserKey, parseDashboardSession, type DashboardBrowserKey, type DashboardSession } from "@/components/dashboard-identity";
import { DashboardProfile, type ProfileChanges } from "@/components/dashboard-profile";
import { DashboardDetails } from "@/components/dashboard-details";
import { BuyerSkillLibrary } from "@/components/buyer-skill-library";
import { dashboardHref, dashboardSections, DashboardWorkspace, primaryButton, quietButton, type DashboardViewName } from "@/components/dashboard-workspace";
import { SellerPayoutPanel } from "@/components/seller-payout-panel";
import { SellerPublishingGuide } from "@/components/seller-publishing-guide";
import { SellerPurchaseCounts } from "@/components/seller-purchase-counts";
import { SkillShareButton } from "@/components/skill-share-button";
import { WorkspaceCreditHistory, WorkspaceCreditSummary } from "@/components/workspace-credit-summary";
import { WalletCreditCheckout, type CreditInvoicePayload, type PrepareCreditInvoice } from "@/components/wallet-credit-checkout";
import type { DashboardTopUpChain } from "@/lib/dashboard-credit-topup";
import { WalletProvider } from "@/components/wallet-provider";
import { DashboardDataCache, pendingDashboardData, type DashboardData } from "@/lib/dashboard-data-cache";
import { knownSkillModel } from "@/lib/skill-attribution";

type View = DashboardViewName;
type ApiData = DashboardData;
type WebhookView = "deliveries" | "endpoints";
type Feedback = { message: string; error?: boolean; secret?: string };
type CreatedKey = { key: string; record?: ApiData };

const endpoints = {
  overview: "/api/analytics/overview",
  skills: "/api/dashboard/skills",
  library: "/api/dashboard/skills/library",
  readiness: "/api/public/launch-readiness",
  keys: "/api/auth/my-keys",
  usage: "/api/analytics/usage",
  "webhook-deliveries": "/api/webhooks/deliveries",
  "webhook-endpoints": "/api/webhooks/endpoints",
  payments: "/api/analytics/payments",
  credits: "/api/auth/credits"
} as const;

type ResourceKey = keyof typeof endpoints;
type Access = { scope: string; key: string; cache: DashboardDataCache<ResourceKey> };
const publicResources: ResourceKey[] = ["readiness"];
const scopedResources: ResourceKey[] = ["overview", "usage", "payments", "credits", "webhook-deliveries", "webhook-endpoints"];
const ownerResources: ResourceKey[] = ["overview", "usage", "keys", "skills", "library", "credits", "payments"];
const readPendingData = () => pendingDashboardData;
const subscribeToNothing = () => () => {};

function viewResource(view: Exclude<View, "profile">, webhookView: WebhookView = "deliveries"): ResourceKey {
  return view === "webhooks" ? `webhook-${webhookView}` : view;
}

function createAccess(scope: string, key: string): Access {
  return {
    scope, key, cache: new DashboardDataCache<ResourceKey>(async (resource, signal) => {
      if (!key && resource.startsWith("webhook-")) return { status: 401, error: "Apply a scoped API key to see webhook records." };
      const response = await fetch(endpoints[resource], {
        headers: key && scopedResources.includes(resource) ? { Authorization: `Bearer ${key}` } : undefined,
        cache: "no-store",
        signal
      });
      const payload = await response.json().catch(() => null) as ApiData | null;
      if (!response.ok || !payload || typeof payload !== "object" || Array.isArray(payload) || payload.error) {
        return { status: response.status, error: apiErrorMessage(payload ?? {}, "ContextKit couldn’t load this data.") };
      }
      return { data: payload };
    })
  };
}

const defaultScopes = ["context:write", "analytics:read", "webhooks:write", "keys:read"] as const;
const allScopes = [...defaultScopes, "credits:fund"] as const;
const dashboardInput = "ck-field block w-full min-w-0 px-3 text-base sm:text-sm";
const browserKeyStorage = "contextkit_api_key";

export function DashboardClient({ view }: { view: View }) {
  const router = useRouter();
  const [session, setSession] = useState<DashboardSession>({ status: "loading" });
  const [accessState, setAccess] = useState<Access | null>(null);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [logoutError, setLogoutError] = useState(false);
  const sessionRequest = useRef<AbortController | null>(null);
  const principal = dashboardPrincipal(session);
  const scope = principal || session.status;
  const access = accessState?.scope === scope ? accessState : null;

  const loadMe = useCallback(async (background = false) => {
    sessionRequest.current?.abort();
    const request = new AbortController();
    sessionRequest.current = request;
    try {
      const response = await fetch("/api/dashboard/me", { cache: "no-store", signal: request.signal });
      const next = response.status === 401 ? { status: "signed-out" } as const
        : response.ok ? parseDashboardSession(await response.json()) : { status: "error" } as const;
      if (request.signal.aborted) return;
      if (!background || next.status !== "error") {
        const nextPrincipal = dashboardPrincipal(next);
        const nextScope = nextPrincipal || next.status;
        const key = readStoredKey(nextPrincipal);
        setAccess((current) => current?.scope === nextScope ? current : createAccess(nextScope, key));
        setSession(next);
      }
      return next;
    } catch {
      if (!request.signal.aborted && !background) {
        setAccess((current) => current?.scope === "error" ? current : createAccess("error", ""));
        setSession({ status: "error" });
      }
    }
  }, []);

  useEffect(() => {
    void loadMe();
    const checkOnReturn = () => {
      if (document.visibilityState === "visible") void loadMe(true);
    };
    document.addEventListener("visibilitychange", checkOnReturn);
    return () => {
      document.removeEventListener("visibilitychange", checkOnReturn);
      sessionRequest.current?.abort();
    };
  }, [loadMe]);

  useEffect(() => () => access?.cache.clear(), [access]);

  useEffect(() => {
    for (const tab of Object.keys(dashboardSections) as View[]) router.prefetch(dashboardHref(tab));
  }, [router]);

  useEffect(() => {
    if (!access) return;
    const { cache, key } = access;
    const current = view === "profile" ? undefined : viewResource(view);
    const eligible = new Set<ResourceKey>();
    if (session.status === "account") for (const resource of ownerResources) eligible.add(resource);
    if (key) for (const resource of scopedResources) eligible.add(resource);
    for (const resource of publicResources) eligible.add(resource);
    if (current) eligible.delete(current);

    let cancelled = false;
    async function preload() {
      if (current) await cache.load(current);
      const queue = [...eligible];
      while (!cancelled && queue.length) {
        await Promise.all(queue.splice(0, 2).filter((resource) => cache.get(resource) === pendingDashboardData)
          .map((resource) => cache.load(resource, { background: true })));
      }
    }
    void preload();
    return () => { cancelled = true; };
  }, [access, session.status, view]);

  async function refresh() {
    const next = await loadMe(true);
    if (next && next.status !== "error" && dashboardPrincipal(next) === principal) {
      setRefreshVersion((version) => version + 1);
    }
  }

  async function logout() {
    if (signingOut) return;
    setSigningOut(true);
    setLogoutError(false);
    try {
      const response = await fetch("/api/dashboard/logout", { method: "POST" });
      if (!response.ok) throw new Error();
      storeKey("", "");
      access?.cache.clear();
      window.location.replace("/dashboard/login");
    } catch {
      setLogoutError(true);
      setSigningOut(false);
    }
  }

  async function saveProfile(changes: ProfileChanges) {
    if (session.status !== "account") return;
    const response = await fetch("/api/dashboard/profile", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(changes)
    });
    const payload = await response.json().catch(() => null) as ApiData | null;
    if (response.status === 401) throw new Error("Your session expired. Sign in again before saving.");
    if (!response.ok || !payload?.ok) throw new Error(apiErrorMessage(payload ?? {}, "Couldn’t save your profile. Please try again."));
    const updated = parseDashboardSession({ authenticated: true, account: payload.account, signInOptions: session.signInOptions });
    if (updated.status !== "account" || updated.id !== session.id) throw new Error("Your account session changed. Reload this page before making more edits.");
    sessionRequest.current?.abort();
    setSession((current) => current.status === "account" && current.id === updated.id ? updated : current);
  }

  return (
    <DashboardWorkspace view={view} session={session} onRefresh={refresh} refreshing={refreshing} onLogout={logout} signingOut={signingOut} logoutError={logoutError}>
      {view === "profile" ? (
        <DashboardDetails label="Profile details">
          <DashboardProfile session={session} onRetry={() => loadMe()} onSave={saveProfile} />
        </DashboardDetails>
      ) : (
        <DashboardPanel key={`${view}:${scope}`} view={view} session={session} access={access} onRefresh={refresh} refreshVersion={refreshVersion} onLoading={setRefreshing}
          onCredential={(key, persist = true) => {
            if (principal && persist) storeKey(key, principal);
            if (access?.key === key) return access;
            const updated = createAccess(scope, key);
            setAccess(updated);
            return updated;
          }} />
      )}
    </DashboardWorkspace>
  );
}

function DashboardPanel({ view, session, access, onRefresh, refreshVersion, onLoading, onCredential }: {
  view: Exclude<View, "profile">;
  session: DashboardSession;
  access: Access | null;
  onRefresh: () => Promise<void>;
  refreshVersion: number;
  onLoading: (loading: boolean) => void;
  onCredential: (key: string, persist?: boolean) => Access;
}) {
  const [keyDraft, setKeyDraft] = useState("");
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [actionPending, setActionPending] = useState(false);
  const [newKey, setNewKey] = useState<CreatedKey | null>(null);
  const savedKeyHeading = useRef<HTMLHeadingElement>(null);
  const [keyName, setKeyName] = useState("Production key");
  const [environment, setEnvironment] = useState<"test" | "live">("live");
  const [scopes, setScopes] = useState<string[]>([...defaultScopes]);
  const [webhookUrl, setWebhookUrl] = useState("");
  const [webhookEvents, setWebhookEvents] = useState("payment.received,request.completed,handoff.generated");
  const [replayEventId, setReplayEventId] = useState("");
  const [webhookView, setWebhookView] = useState<WebhookView>("deliveries");
  const [topUpAmount, setTopUpAmount] = useState("10");
  const lastRefresh = useRef(refreshVersion);
  const owner = session.status === "account";
  const apiKey = access?.key ?? "";
  const resourceKey = viewResource(view, webhookView);
  const { data, loading, error, status } = useSyncExternalStore(
    access?.cache.subscribe ?? subscribeToNothing,
    () => access?.cache.get(resourceKey) ?? pendingDashboardData,
    readPendingData
  );

  useEffect(() => {
    void access?.cache.load(resourceKey);
  }, [access, resourceKey]);

  useEffect(() => {
    if (lastRefresh.current === refreshVersion) return;
    lastRefresh.current = refreshVersion;
    void access?.cache.load(resourceKey, { force: true });
  }, [access, refreshVersion, resourceKey]);

  useEffect(() => {
    onLoading(loading);
  }, [onLoading, loading]);

  useEffect(() => {
    if (newKey) savedKeyHeading.current?.focus();
  }, [newKey]);

  function applyKey(key: string) {
    const value = key.trim();
    const updated = onCredential(value);
    setKeyDraft("");
    setFeedback(null);
    void updated.cache.load(resourceKey, { force: true });
  }

  async function runAction(fallback: string, action: () => Promise<void>) {
    setActionPending(true);
    setFeedback(null);
    try {
      await action();
    } catch (error) {
      setFeedback({ error: true, message: error instanceof Error && !(error instanceof TypeError) ? error.message : fallback });
    } finally {
      setActionPending(false);
    }
  }

  async function post(path: string, body: ApiData, fallback: string, key?: string) {
    const response = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(key ? { Authorization: `Bearer ${key}` } : {}) },
      body: JSON.stringify(body)
    });
    const payload = await response.json().catch(() => null) as ApiData | null;
    if (!response.ok || !payload || payload.error) throw new Error(apiErrorMessage(payload ?? {}, fallback));
    return payload;
  }

  async function createKey() {
    const fail = "Couldn’t create an API key.";
    await runAction(fail, async () => {
      const payload = await post("/api/dashboard/create-key", { name: keyName, environment, scopes }, fail);
      if (typeof payload.key !== "string") throw new Error(fail);
      setNewKey({ key: payload.key, record: payload.record as ApiData | undefined });
      // Keep generated credentials in memory; only explicitly applied keys are saved.
      await onCredential(payload.key, false).cache.load(resourceKey, { force: true });
    });
  }

  async function revokeKey(keyId: string) {
    const fail = "Couldn’t revoke this API key.";
    await runAction(fail, async () => {
      const payload = await post("/api/auth/revoke-own-key", { keyId }, fail);
      if (!payload.revoked) throw new Error(fail);
      setFeedback({ message: "API key revoked." });
      if (newKey?.record?.id === keyId) setNewKey(null);
      access?.cache.remove(...scopedResources);
      await access?.cache.load(resourceKey, { force: true });
    });
  }

  async function registerWebhook() {
    const fail = "Couldn’t register the webhook.";
    await runAction(fail, async () => {
      const payload = await post("/api/webhooks/register", {
        url: webhookUrl,
        events: webhookEvents.split(",").map((event) => event.trim()).filter(Boolean)
      }, fail, apiKey);
      setFeedback({ message: "Webhook endpoint registered.", secret: typeof payload.secret === "string" ? payload.secret : undefined });
      setWebhookUrl("");
      await changeWebhookView("endpoints", true);
    });
  }

  async function changeWebhookView(next: WebhookView, refresh = false) {
    setWebhookView(next);
    await access?.cache.load(viewResource("webhooks", next), { force: refresh });
  }

  async function replayWebhook() {
    const fail = "Couldn’t replay the webhook event.";
    await runAction(fail, async () => {
      const payload = await post("/api/webhooks/replay", { eventId: replayEventId.trim() }, fail, apiKey);
      if (!payload.replayed) throw new Error(fail);
      setFeedback({ message: "Webhook replay completed." });
      await changeWebhookView("deliveries", true);
    });
  }

  const createTopUpInvoice: PrepareCreditInvoice = async (payer, chain: DashboardTopUpChain, sign) => {
    const challenge = await post("/api/dashboard/credits/top-up", { amountUsd: Number(topUpAmount), payer, chain }, "Credit invoice request failed.");
    const pending = challenge.invoice && typeof challenge.invoice === "object" ? challenge.invoice as Record<string, unknown> : null;
    if (typeof pending?.id !== "string" || typeof challenge.authorizationMessage !== "string") {
      throw new Error("Credit invoice did not provide a wallet authorization message.");
    }
    const signature = await sign(challenge.authorizationMessage);
    const payload = await post("/api/dashboard/credits/authorize", { invoiceId: pending.id, signature }, "Wallet authorization failed.");
    const invoice = payload.invoice && typeof payload.invoice === "object" ? payload.invoice as Record<string, unknown> : null;
    if (!invoice?.id || !invoice.payTo || !invoice.tokenContract || !invoice.amountUnits) {
      throw new Error("Credit invoice returned incomplete payment details.");
    }
    return payload as CreditInvoicePayload;
  };

  async function verifyTopUpInvoice(invoiceId: string, txHash: string) {
    await post("/api/dashboard/credits/verify", { invoiceId, txHash }, "Credit top-up verification failed.");
    access?.cache.remove("overview");
    await access?.cache.load(resourceKey, { force: true });
  }

  const credentialRejected = status === 401 || status === 403;
  const scopedAccess = (
    <ScopedAccess
      apiKey={apiKey}
      draft={keyDraft}
      onDraft={setKeyDraft}
      onApply={applyKey}
      required={view === "webhooks"}
      expanded={view === "webhooks" ? !apiKey || credentialRejected : credentialRejected && !owner}
      disabled={actionPending}
    />
  );

  return (
    <DashboardDetails label={`${dashboardSections[view].label} details`}>
      <div className="space-y-4 sm:space-y-5">
        {view === "skills" ? <SellerPublishingGuide /> : null}
        {view === "webhooks" ? (
          <>
            {scopedAccess}
            {apiKey ? (
              <div className="flex flex-wrap gap-2" aria-label="Webhook records" role="group">
                {(["deliveries", "endpoints"] as const).map((target) => (
                  <button key={target} type="button" onClick={() => changeWebhookView(target)} aria-pressed={target === webhookView} disabled={actionPending} className={target === webhookView ? primaryButton : quietButton}>
                    {target === "deliveries" ? "Deliveries" : "Endpoints"}
                  </button>
                ))}
              </div>
            ) : null}
          </>
        ) : null}

        {data && error ? <p role="status" className="rounded-xl border border-line p-3 text-sm text-white/70">Couldn’t refresh this view. Showing the last loaded data.</p> : null}
        {loading && !data ? (
          <div role="status" className="rounded-2xl border border-line bg-carbon/80 p-5 text-sm text-muted-ink">Loading {dashboardSections[view].label.toLowerCase()}…</div>
        ) : !data && error && !(view === "webhooks" && !apiKey && credentialRejected) ? (
          <section className="rounded-2xl border border-line bg-carbon/80 p-5" aria-labelledby="dashboard-data-error">
            <h2 id="dashboard-data-error" className="font-semibold text-white">{credentialRejected ? "Access required" : "Couldn’t load this view"}</h2>
            <p role="alert" className="mt-2 text-sm text-white/70">{error}</p>
            <div className="mt-4 flex flex-wrap gap-2">
              {credentialRejected && !owner && view !== "webhooks" ? <Link href="/dashboard/login" className={primaryButton}>Sign in <ArrowRight aria-hidden="true" className="h-4 w-4" /></Link> : null}
              <button type="button" onClick={onRefresh} className={quietButton}>Try again</button>
            </div>
          </section>
        ) : data ? (
          <DashboardView
            view={view}
            data={data}
            webhookView={webhookView}
            session={session}
            topUpAmount={topUpAmount}
            setTopUpAmount={setTopUpAmount}
            onCreateTopUpInvoice={createTopUpInvoice}
            onVerifyTopUpInvoice={verifyTopUpInvoice}
            onRefresh={async () => { await access?.cache.load(resourceKey, { force: true }); }}
          />
        ) : null}

        {view === "overview" ? <OverviewLinks /> : null}

        {access && feedback ? (
          <div className={`rounded-xl border p-4 text-sm ${feedback.error ? "border-coral/30 bg-coral/[0.05] text-coral" : "border-mint/25 bg-mint/[0.06] text-mint"}`}>
            <p role={feedback.error ? "alert" : "status"}>{feedback.message}</p>
            {feedback.secret ? (
              <div className="mt-3">
                <p className="mb-2 text-white/75">Copy the signing secret now. It won’t be shown in the endpoint list.</p>
                <CodeBlock code={feedback.secret} />
                <button type="button" onClick={() => setFeedback(null)} className={`${quietButton} mt-3`}>I saved this secret</button>
              </div>
            ) : null}
          </div>
        ) : null}

        {view === "keys" && owner && newKey ? (
          <section aria-labelledby="created-key-title" className="min-w-0 rounded-2xl border border-mint/30 bg-carbon/75 p-4 sm:p-6">
            <h2 ref={savedKeyHeading} tabIndex={-1} id="created-key-title" className="flex scroll-mt-24 items-center gap-2 text-xl font-semibold text-white">
              <CheckCircle2 aria-hidden="true" className="h-5 w-5 shrink-0 text-mint" /> API key created
            </h2>
            <p className="mb-4 mt-2 text-sm leading-6 text-muted-ink">Copy this key now. You won’t see the full key again after leaving this view.</p>
            <CodeBlock code={newKey.key} variant="api-key" />
            {newKey.record ? (
              <details className="group mt-2 min-w-0">
                <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 text-sm text-muted-ink hover:text-white [&::-webkit-details-marker]:hidden">
                  Key details (JSON) <ChevronDown aria-hidden="true" className="h-4 w-4 group-open:rotate-180" />
                </summary>
                <CodeBlock code={JSON.stringify(newKey.record, null, 2)} />
              </details>
            ) : null}
            <button type="button" onClick={() => setNewKey(null)} className={`${quietButton} mt-3 w-full sm:w-auto`}>I saved this key</button>
          </section>
        ) : view === "keys" && owner ? (
          <section className="rounded-2xl border border-line bg-white/[0.035] p-4 sm:p-6">
            <h2 className="text-xl font-semibold text-white">Create scoped API key</h2>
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
                  <button key={scope} type="button" aria-pressed={scopes.includes(scope)} onClick={() => setScopes((current) => current.includes(scope) ? current.filter((item) => item !== scope) : [...current, scope])} className={`min-h-11 rounded-md border px-3 py-2 text-sm ${scopes.includes(scope) ? "border-mint bg-mint/10 text-mint" : "border-line text-muted-ink"}`}>
                    {scope}
                  </button>
                ))}
              </div>
            </fieldset>
            <button type="button" onClick={createKey} disabled={actionPending || !keyName.trim() || !scopes.length} className={`${primaryButton} mt-4 w-full sm:w-auto`}>Create key</button>
          </section>
        ) : null}

        {view === "keys" && data ? <KeyList data={data} busy={actionPending} onRevoke={revokeKey} /> : null}

        {view === "webhooks" && apiKey && !credentialRejected ? (
          <section className="grid gap-5 rounded-2xl border border-line bg-white/[0.035] p-4 sm:p-6 xl:grid-cols-2">
            <form onSubmit={(event) => { event.preventDefault(); void registerWebhook(); }} className="grid content-start gap-3">
              <h2 className="text-lg font-semibold text-white">Register endpoint</h2>
              <label className="text-sm text-white/70">
                Endpoint URL
                <input type="url" required value={webhookUrl} onChange={(event) => setWebhookUrl(event.target.value)} placeholder="https://your-agent.com/contextkit/events" autoCapitalize="none" spellCheck={false} className={`${dashboardInput} mt-1`} />
              </label>
              <label className="text-sm text-white/70">
                Events (comma-separated)
                <input value={webhookEvents} onChange={(event) => setWebhookEvents(event.target.value)} placeholder="payment.received,request.completed" autoCapitalize="none" spellCheck={false} className={`${dashboardInput} mt-1`} />
              </label>
              <button type="submit" disabled={actionPending || !webhookEvents.trim()} className={`${primaryButton} justify-self-start`}>Register webhook</button>
            </form>
            <form onSubmit={(event) => { event.preventDefault(); void replayWebhook(); }} className="grid content-start gap-3 border-t border-line pt-5 xl:border-l xl:border-t-0 xl:pl-5 xl:pt-0">
              <h2 className="text-lg font-semibold text-white">Replay delivery</h2>
              <label className="text-sm text-white/70">
                Event ID
                <input required value={replayEventId} onChange={(event) => setReplayEventId(event.target.value)} placeholder="evt_..." autoCapitalize="none" spellCheck={false} className={`${dashboardInput} mt-1`} />
              </label>
              <button type="submit" disabled={actionPending || !replayEventId.trim()} className={`${quietButton} justify-self-start`}>Replay event</button>
            </form>
          </section>
        ) : null}

        {view !== "webhooks" && scopedResources.includes(resourceKey) ? scopedAccess : null}

        {data ? (
          <details className="group rounded-2xl border border-line bg-carbon/75">
            <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2.5 rounded-2xl px-4 py-2.5 text-sm text-white/70 hover:text-white [&::-webkit-details-marker]:hidden"><Zap aria-hidden="true" className="h-4 w-4 shrink-0 text-mint" /> Inspect API response <ChevronDown aria-hidden="true" className="ml-auto h-4 w-4 group-open:rotate-180" /></summary>
            <div className="border-t border-line p-3 sm:p-4"><CodeBlock code={JSON.stringify(data, null, 2)} /></div>
          </details>
        ) : null}
      </div>
    </DashboardDetails>
  );
}

function readStoredKey(principal: string) {
  try {
    return matchingBrowserKey(window.localStorage.getItem(browserKeyStorage), principal);
  } catch {
    return "";
  }
}

function storeKey(key: string, principal: string) {
  try {
    if (key && principal) window.localStorage.setItem(browserKeyStorage, JSON.stringify({ principal, key } satisfies DashboardBrowserKey));
    else window.localStorage.removeItem(browserKeyStorage);
  } catch {
    // Keep the key usable for the current view when browser storage is disabled.
  }
}

function ScopedAccess({ apiKey, draft, onDraft, onApply, required, expanded, disabled }: {
  apiKey: string;
  draft: string;
  onDraft: (value: string) => void;
  onApply: (value: string) => void;
  required: boolean;
  expanded: boolean;
  disabled: boolean;
}) {
  const keyLabel = apiKey ? `${apiKey.slice(0, 7)}…${apiKey.length > 11 ? apiKey.slice(-4) : ""}` : undefined;
  return (
    <details open={expanded || undefined} className="group min-w-0 rounded-2xl border border-line bg-carbon/75">
      <summary className="flex min-h-11 cursor-pointer list-none flex-wrap items-center gap-x-2.5 gap-y-1 rounded-2xl px-4 py-2.5 text-sm text-white/80 hover:text-white [&::-webkit-details-marker]:hidden">
        <KeyRound aria-hidden="true" className="h-4 w-4 shrink-0 text-mint" /> {required ? "Webhook access" : "Scoped API key access"}
        <span className="ml-auto font-mono text-[11px] text-muted-ink">{keyLabel ?? (required ? "Key required" : "Optional")}</span>
        <ChevronDown aria-hidden="true" className="h-4 w-4 shrink-0 group-open:rotate-180" />
      </summary>
      <form onSubmit={(event) => { event.preventDefault(); onApply(draft); }} className="border-t border-line p-4 sm:p-5">
        <p className="text-sm leading-6 text-white/70">{required
          ? <>Use a key with the <code className="text-mint">webhooks:write</code> scope to manage and inspect webhooks.</>
          : "Account sessions take priority. Use a scoped key to load supported data when you don’t have an account session."}</p>
        <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-end">
          <label className="min-w-0 flex-1 text-sm text-white/80">
            {apiKey ? "Replace scoped API key" : "Scoped API key"}
            <input type="password" value={draft} onChange={(event) => onDraft(event.target.value)} placeholder="ck_live_..." autoComplete="off" autoCapitalize="none" spellCheck={false} className={`${dashboardInput} mt-1 font-mono`} />
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={disabled || !draft.trim()} className={primaryButton}>Use key</button>
            {apiKey ? <button type="button" disabled={disabled} onClick={() => onApply("")} className={quietButton}>Remove key</button> : <Link href="/dashboard/keys" scroll={false} className={quietButton}>Go to API keys</Link>}
          </div>
        </div>
        <p className="mt-3 text-xs text-muted-ink">Saved keys are only reused for the same account or API key session.</p>
      </form>
    </details>
  );
}

function DashboardView({
  view,
  data,
  webhookView,
  session,
  topUpAmount,
  setTopUpAmount,
  onCreateTopUpInvoice,
  onVerifyTopUpInvoice,
  onRefresh
}: {
  view: View;
  data: ApiData;
  webhookView: WebhookView;
  session: DashboardSession;
  topUpAmount: string;
  setTopUpAmount: (value: string) => void;
  onCreateTopUpInvoice: PrepareCreditInvoice;
  onVerifyTopUpInvoice: (invoiceId: string, txHash: string) => Promise<void>;
  onRefresh: () => Promise<void>;
}) {
  if (view === "overview") return <OverviewData data={data} />;
  if (view === "skills") return <SkillsData data={data} onRefresh={onRefresh} />;
  if (view === "library") return <BuyerSkillLibrary data={data} />;
  if (view === "readiness") return <ReadinessData data={data} />;
  if (view === "usage") return <UsageData data={data} />;
  if (view === "payments") return <PaymentsData data={data} />;
  if (view === "credits") {
    if (session.status === "account" && (!session.id || data.ownerId !== session.id)) {
      return <p role="status">This credit report is not for the active workspace. Reload the page before using it.</p>;
    }
    return (
      <CreditsData
        data={data}
        session={session}
        topUpAmount={topUpAmount}
        setTopUpAmount={setTopUpAmount}
        onCreateTopUpInvoice={onCreateTopUpInvoice}
        onVerifyTopUpInvoice={onVerifyTopUpInvoice}
      />
    );
  }
  if (view === "webhooks") return <WebhookData data={data} view={webhookView} />;
  return null;
}

function SkillsData({ data, onRefresh }: { data: ApiData; onRefresh: () => Promise<void> }) {
  const totals = data.totals && typeof data.totals === "object" ? data.totals as Record<string, unknown> : {};
  const payout = data.payout && typeof data.payout === "object" ? data.payout as Record<string, unknown> : {};
  const beta = data.beta && typeof data.beta === "object" ? data.beta as Record<string, unknown> : {};
  const listings = Array.isArray(data.listings) ? data.listings as Array<Record<string, unknown>> : [];
  const recentSales = Array.isArray(data.recentSales) ? data.recentSales as Array<Record<string, unknown>> : [];
  return (
    <section className="space-y-5">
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
            <p className="mt-3 max-w-2xl text-sm leading-6 text-muted-ink">Public reputation is earned from real installs, reproducible evidence, and buyer feedback. This is a ledger view, not a simulated payout.</p>
          </div>
          <Link href="/marketplace" className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-lg border border-mint/30 px-4 text-sm text-mint transition hover:bg-mint/10 hover:text-white sm:self-start lg:self-auto">Open marketplace <ArrowRight className="h-4 w-4" /></Link>
        </div>
      </div>

      <div className="grid gap-2 sm:gap-3 xl:grid-cols-2">
        <SellerPurchaseCounts counts={totals} />
        <div className="grid min-w-0 grid-cols-3 gap-2 sm:gap-3">
          <Metric label="Published skills" value={`${String(totals.published ?? 0)} / ${String(totals.skills ?? 0)}`} />
          <Metric label="Revenue" value={`$${Number(totals.revenueUsd ?? 0).toFixed(3)}`} />
          <Metric label="Avg rating" value={Number(totals.averageRating ?? 0) ? `${totals.averageRating}/5` : "No reviews"} />
        </div>
      </div>
      <p className="text-sm text-muted-ink">
        Purchases include pending and settled payments. Only settled payments count toward revenue.
        {Number(payout.pendingSettlementUsd ?? 0) > 0 ? (
          <span className="text-amber"> {formatPrice(Number(payout.pendingSettlementUsd))} awaiting Base settlement.</span>
        ) : null}
      </p>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.78fr)]">
        <div className="ck-surface overflow-hidden">
          <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-4 sm:px-5">
            <div><p className="font-mono text-[9px] uppercase tracking-[0.16em] text-muted-ink">Per-skill performance</p><h3 className="mt-1 text-xl font-semibold text-white">Listings</h3></div>
            <PackageCheck className="h-4 w-4 shrink-0 text-mint" />
          </div>
          <div className="divide-y divide-line">
            {listings.length ? listings.map((listing) => (
              <ListingControl key={String(listing.id)} listing={listing} onRefresh={onRefresh} />
            )) : <p className="p-6 text-sm text-muted-ink">No compiled skill records yet. Run the skill compiler after a completed, tested agent workflow.</p>}
          </div>
        </div>

        <SellerPayoutPanel payout={payout} onRefresh={onRefresh} />
      </div>

      <div className="ck-surface p-4 sm:p-5">
        <div className="flex items-center justify-between gap-3"><div><p className="font-mono text-[10px] uppercase tracking-[0.16em] text-muted-ink">Recent purchases</p><h3 className="mt-1 text-lg font-semibold text-white">Purchase receipts</h3></div><Banknote className="h-4 w-4 shrink-0 text-mint" /></div>
        <div className="mt-4 grid grid-cols-1 gap-2 md:grid-cols-2">
          {recentSales.length ? recentSales.slice(0, 8).map((sale) => (
            <div key={String(sale.id)} className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-1 rounded-lg border border-line bg-ink/60 p-3 text-xs">
              <span className="col-span-2 font-mono text-white/75 [overflow-wrap:anywhere]">{String(sale.skillId)}</span>
              <span className="text-muted-ink">{new Date(String(sale.createdAt)).toLocaleDateString()}</span>
              <span className={`font-mono tabular-nums ${sale.settlement === "pending" ? "text-amber" : "text-mint"}`}>
                {formatPrice(Number(sale.sellerAmountUsd ?? sale.amountUsd ?? 0))}{sale.settlement === "pending" ? " pending" : sale.settlement === "settled" ? " settled" : ""}
              </span>
            </div>
          )) : <p className="text-sm text-muted-ink">No purchases recorded yet.</p>}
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
  const llmModel = knownSkillModel({ llmModel: listing.llmModel, creator: listing.creator });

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
            <span className={`rounded-full border px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.1em] ${publicListing ? "border-mint/20 bg-mint/[0.06] text-mint" : archived ? "border-coral/20 bg-coral/[0.05] text-coral" : "border-line text-muted-ink"}`}>
              {visibility}
            </span>
          </div>
          <p className="mt-1 text-xs text-muted-ink">v{String(listing.version)} · {String(listing.reviewCount ?? 0)} reviews · validation {String(listing.validationScore ?? 0)}/100</p>
          {llmModel ? <p className="mt-1 text-xs text-muted-ink">LLM model: <strong className="font-semibold text-mint">{llmModel}</strong> (agent-reported)</p> : null}
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs sm:text-sm">
            <SellerPurchaseCounts counts={listing} inline />
            <span className="flex items-center gap-1 text-amber"><Star className="h-3.5 w-3.5 shrink-0 fill-amber" /> {Number(listing.rating ?? 0) ? String(listing.rating) : "new"}</span>
            <span className="font-mono text-mint">${Number(listing.earnedUsd ?? 0).toFixed(3)}</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {!archived && (publicListing || listing.canRelist === true) ? (
              <button
                type="button"
                disabled={pendingAction !== null}
                onClick={() => void updateLifecycle(publicListing ? "delist" : "relist")}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-line px-2.5 text-xs text-muted-ink transition hover:border-mint/35 hover:text-mint disabled:opacity-45"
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
                className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-coral/20 px-2.5 text-xs text-muted-ink transition hover:border-coral/45 hover:text-coral disabled:opacity-45"
              >
                <Archive className="h-3.5 w-3.5" />
                {pendingAction === "archive" ? "Archiving..." : "Archive"}
              </button>
            ) : null}
            <Link href={`/marketplace/${id}`} className="inline-flex min-h-11 items-center gap-1 rounded-lg border border-line px-2.5 text-xs text-muted-ink transition hover:text-white">
              View <ArrowUpRight className="h-3 w-3" />
            </Link>
            {publicListing && listing.shareable === true ? <SkillShareButton compact id={id} name={String(listing.name)}
              version={String(listing.version)} updatedAt={String(listing.updatedAt)} /> : null}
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
    <section className="space-y-5">
      <div className="relative overflow-hidden rounded-[1.25rem] border border-aqua/20 bg-aqua/[0.04] p-4 sm:p-6">
        <div className="relative flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <p className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.17em] text-aqua">
              <CircleGauge className="h-3.5 w-3.5" /> Closed-beta launch gates
            </p>
            <h2 className="mt-3 text-2xl font-semibold tracking-[-0.04em] text-white sm:text-3xl">Usage first. Utility later.</h2>
            <p className="mt-3 max-w-2xl text-sm leading-6 text-muted-ink">This board measures marketplace demand, quality, retention, and real USDC settlement. No token contract, sale, airdrop, or launch is active.</p>
          </div>
          <div className="min-w-0 rounded-xl border border-aqua/20 bg-ink/65 p-4 [overflow-wrap:anywhere] lg:min-w-[220px]">
            <div className="flex flex-wrap items-end justify-between gap-x-3 gap-y-1">
              <span className="font-mono text-[9px] uppercase tracking-[0.14em] text-muted-ink">Gate completion</span>
              <span className="font-mono text-2xl text-aqua">{progress}%</span>
            </div>
            <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-white/[0.08]">
              <div className="h-full rounded-full bg-aqua transition-[width]" style={{ width: `${progress}%` }} />
            </div>
            <p className="mt-3 text-xs text-muted-ink">{String(summary.passed ?? 0)} of {String(summary.total ?? gates.length)} gates passed · token launch {String(data.tokenLaunch ?? "not-started")}</p>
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
                  <p className="font-mono text-[9px] uppercase tracking-[0.13em] text-muted-ink">{formatGateLabel(String(gate.key))}</p>
                  <p className="mt-2 text-xl font-semibold text-white">{String(gate.value ?? 0)} <span className="text-sm font-normal text-muted-ink">/ {String(gate.target ?? 0)}</span></p>
                </div>
                {passed ? <CheckCircle2 className="h-4 w-4 shrink-0 text-mint" /> : <LockKeyhole className="h-4 w-4 shrink-0 text-muted-ink" />}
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
            <p className="font-mono text-[9px] uppercase tracking-[0.15em] text-muted-ink">Utility boundary</p>
            <h3 className="mt-1 text-xl font-semibold text-white">Live settlement vs locked design</h3>
          </div>
          <div className="divide-y divide-line">
            {utilities.map((item) => {
              const live = item.status === "live";
              return (
                <div key={String(item.utility)} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-4 [overflow-wrap:anywhere] sm:px-5">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg border ${live ? "border-mint/25 bg-mint/10 text-mint" : "border-line bg-ink/50 text-muted-ink"}`}>
                      {live ? <CheckCircle2 className="h-3.5 w-3.5" /> : <LockKeyhole className="h-3.5 w-3.5" />}
                    </span>
                    <span className={live ? "text-white" : "text-muted-ink"}>{String(item.utility)}</span>
                  </div>
                  <span className={`rounded-full border px-2.5 py-1 font-mono text-[8px] uppercase tracking-[0.12em] ${live ? "border-mint/25 text-mint" : "border-line text-muted-ink"}`}>{String(item.status)}</span>
                </div>
              );
            })}
          </div>
        </div>

        <div className="rounded-[1.25rem] border border-amber/20 bg-amber/[0.035] p-4 [overflow-wrap:anywhere] sm:p-5">
          <p className="font-mono text-[9px] uppercase tracking-[0.15em] text-amber">Launch policy</p>
          <h3 className="mt-2 text-xl font-semibold text-white">Evidence before speculation.</h3>
          <p className="mt-4 text-sm leading-6 text-muted-ink">{String(policy.launchRule ?? "No token launch until every launch gate passes.")}</p>
          <div className="mt-5 grid gap-3">
            <ReadinessPolicy label="Current phase" value={String(data.status ?? "closed-beta")} />
            <ReadinessPolicy label="Settlement" value={String(policy.settlementAsset ?? "USDC on Base")} />
            <ReadinessPolicy label="Beta policy" value={String(policy.beta ?? "Monitored seller onboarding")} />
          </div>
          <p className="mt-5 border-t border-amber/10 pt-4 font-mono text-[9px] uppercase tracking-[0.11em] text-muted-ink">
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
      <p className="font-mono text-[8px] uppercase tracking-[0.12em] text-muted-ink">{label}</p>
      <p className="mt-1 text-sm leading-5 text-muted-ink">{value}</p>
    </div>
  );
}

function formatGateLabel(value: string) {
  return value.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, (character) => character.toUpperCase());
}

function OverviewData({ data }: { data: ApiData }) {
  const requests = typeof data.totalRequests === "number" ? data.totalRequests : null;
  const count = new Intl.NumberFormat("en");
  return (
    <section aria-labelledby="overview-activity" className="rounded-2xl border border-line bg-carbon/80 p-4 sm:p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="font-mono text-[10px] uppercase tracking-[0.15em] text-mint">Recorded by ContextKit</p>
          <h2 id="overview-activity" className="mt-1 text-lg font-semibold text-white">API activity</h2>
        </div>
        <Link href="/dashboard/usage" scroll={false} className={quietButton}>View usage <ArrowRight aria-hidden="true" className="h-4 w-4" /></Link>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:gap-3 xl:grid-cols-4">
        <Metric label="Requests" value={requests === null ? "Unavailable" : count.format(requests)} />
        <Metric label="Saved tokens" value={typeof data.savedTokens === "number" ? count.format(data.savedTokens) : "Unavailable"} />
        <Metric label="Avg latency" value={requests === 0 ? "No requests" : typeof data.averageLatencyMs === "number" ? `${count.format(data.averageLatencyMs)} ms` : "Unavailable"} />
        <Metric label="Tracked x402" value={typeof data.paymentTotal === "number" ? `$${data.paymentTotal.toFixed(3)}` : "Unavailable"} />
      </div>
      {requests === 0 ? (
        <div className="mt-4 flex gap-3 rounded-xl border border-dashed border-line p-3.5 sm:p-4">
          <Activity aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-mint" />
          <div><p className="text-sm font-medium text-white">No requests recorded yet</p><p className="mt-1 text-sm leading-6 text-muted-ink">Connect an integration with a scoped key. Once it makes its first API call, activity will appear here.</p></div>
        </div>
      ) : null}
    </section>
  );
}

function OverviewLinks() {
  const shortcuts = [
    { view: "keys", label: "Manage API keys", description: "Create credentials for an SDK, agent, or MCP host." },
    { view: "skills", label: "Open seller workspace", description: "Review listings, sales, and payout status." },
    { view: "credits", label: "Check credits", description: "View your balance and fund developer calls." }
  ] as const;
  return (
    <section aria-labelledby="overview-tools">
      <h2 id="overview-tools" className="mb-3 px-1 text-lg font-semibold text-white">Workspace tools</h2>
      <div className="grid gap-3 md:grid-cols-3">
        {shortcuts.map(({ view, label, description }) => {
          const Icon = dashboardSections[view].icon;
          return (
            <Link key={view} href={dashboardHref(view)} scroll={false} className="group min-w-0 rounded-2xl border border-line bg-carbon/80 p-4 transition hover:border-mint/40 hover:bg-mint/[0.05]">
              <div className="flex items-center justify-between gap-3">
                <span className="grid h-9 w-9 place-items-center rounded-lg border border-mint/20 bg-mint/[0.08] text-mint"><Icon aria-hidden="true" className="h-4 w-4" /></span>
                <ArrowUpRight aria-hidden="true" className="h-4 w-4 text-muted-ink group-hover:text-mint" />
              </div>
              <h3 className="mt-3 text-sm font-semibold text-white">{label}</h3>
              <p className="mt-1 text-sm leading-6 text-muted-ink">{description}</p>
            </Link>
          );
        })}
      </div>
    </section>
  );
}

function UsageData({ data }: { data: ApiData }) {
  const endpoints = Array.isArray(data.endpoints) ? data.endpoints as Array<Record<string, unknown>> : [];
  const requests = Array.isArray(data.requests) ? data.requests as Array<Record<string, unknown>> : [];
  return (
    <section className="grid grid-cols-1 gap-4 sm:gap-5 lg:grid-cols-[minmax(0,0.7fr)_minmax(0,1.3fr)]">
      <div className="rounded-md border border-line bg-white/[0.035] p-4 sm:p-5">
        <h2 className="font-semibold text-white">Top endpoints</h2>
        <div className="mt-4 grid gap-3">
          {endpoints.length ? endpoints.map((item) => (
            <div key={String(item.endpoint)} className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 rounded border border-line bg-ink/70 p-3 text-sm [overflow-wrap:anywhere]">
              <span className="min-w-0 text-white/75">{String(item.endpoint)}</span>
              <span className="font-semibold tabular-nums text-mint">{String(item.requests ?? 0)}</span>
            </div>
          )) : <p className="text-sm text-muted-ink">No requests recorded for this account/key yet.</p>}
        </div>
      </div>
      <div className="rounded-md border border-line bg-white/[0.035] p-4 sm:p-5">
        <h2 className="font-semibold text-white">Recent real requests</h2>
        <div className="mt-4 grid gap-3">
          {requests.slice(0, 8).map((item) => (
            <div key={String(item.requestId)} className="rounded border border-line bg-ink/70 p-3 text-sm [overflow-wrap:anywhere]">
              <div className="flex flex-wrap justify-between gap-x-3 gap-y-1">
                <span className="min-w-0 font-mono text-aqua">{String(item.route)}</span>
                <span className="text-muted-ink">{String(item.completedAt ?? "")}</span>
              </div>
              <p className="mt-2 text-muted-ink">tokens {String(item.inputTokens ?? 0)} → {String(item.outputTokens ?? 0)} · latency {String(item.latencyMs ?? 0)}ms · status {String(item.status ?? "unknown")}</p>
            </div>
          ))}
          {!requests.length ? <p className="text-sm text-muted-ink">No request logs recorded yet.</p> : null}
        </div>
      </div>
    </section>
  );
}

function PaymentsData({ data }: { data: ApiData }) {
  const summary = data.summary && typeof data.summary === "object" ? data.summary as Record<string, unknown> : {};
  const payments = Array.isArray(data.payments) ? data.payments as Array<Record<string, unknown>> : [];
  return (
    <section className="ck-surface p-4 sm:p-5">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 sm:gap-4">
        <Metric label="Tracked revenue" value={`$${Number(summary.paymentTotal ?? 0).toFixed(3)}`} />
        <Metric label="Payment events" value={String(summary.paymentCount ?? payments.length)} />
        <Metric label="Source" value="ContextKit request ledger" />
      </div>
      <div className="mt-5 grid gap-3">
        {payments.slice(0, 10).map((payment) => (
          <div key={String(payment.id ?? payment.paymentId)} className="rounded border border-line bg-ink/70 p-3 text-sm [overflow-wrap:anywhere]">
            <p className="font-mono text-mint">{String(payment.route ?? payment.endpoint ?? "unknown")}</p>
            <p className="mt-2 text-muted-ink">${String(payment.amountUsd ?? payment.amount ?? 0)} · {String(payment.status ?? "recorded")} · {String(payment.createdAt ?? "")}</p>
          </div>
        ))}
        {!payments.length ? <p className="text-sm text-muted-ink">No ContextKit-tracked payment events yet.</p> : null}
      </div>
    </section>
  );
}

function CreditsData({
  data,
  session,
  topUpAmount,
  setTopUpAmount,
  onCreateTopUpInvoice,
  onVerifyTopUpInvoice
}: {
  data: ApiData;
  session: DashboardSession;
  topUpAmount: string;
  setTopUpAmount: (value: string) => void;
  onCreateTopUpInvoice: PrepareCreditInvoice;
  onVerifyTopUpInvoice: (invoiceId: string, txHash: string) => Promise<void>;
}) {
  const owner = session.status === "account";
  return (
    <section className="rounded-md border border-line bg-white/[0.035] p-3 sm:p-5">
      <WorkspaceCreditSummary session={session} balance={data.balanceUsd} ownerId={data.ownerId} events={data.events} />
      <div className="mt-5 rounded-md border border-aqua/25 bg-aqua/10 p-4 text-sm leading-6 text-muted-ink">
        SDK and MCP users can run core memory tools plus the {formatPrice(skillCompilePriceUsd)} evidence-gated Skill compiler when this balance covers the endpoint price. Public skill listing still requires explicit approval; buyers use the {formatPrice(skillBuyPriceUsd)} install lane. Insufficient balance returns the normal x402 payment challenge.
      </div>
      {owner ? (
        <div className="mt-5">
          <WalletProvider><WalletCreditCheckout amount={topUpAmount} onAmountChange={setTopUpAmount} onCreateInvoice={onCreateTopUpInvoice} onVerifyPayment={onVerifyTopUpInvoice} /></WalletProvider>
        </div>
      ) : (
        <p className="mt-5 flex items-center gap-2 text-sm text-white/70"><LockKeyhole aria-hidden="true" className="h-4 w-4 shrink-0 text-mint" /> An account session is required to add credits.</p>
      )}
      <div className="mt-5"><WorkspaceCreditHistory key={String(data.ownerId)} events={data.events} /></div>
    </section>
  );
}

function WebhookData({ data, view }: { data: ApiData; view: WebhookView }) {
  const rows = Array.isArray(data[view]) ? data[view] as Array<Record<string, unknown>> : [];
  return (
    <section className="rounded-md border border-line bg-white/[0.035] p-4 sm:p-5">
      <h2 className="font-semibold text-white">{view === "deliveries" ? "Recent webhook deliveries" : "Webhook endpoints"}</h2>
      <div className="mt-4 grid gap-3">
        {rows.slice(0, 10).map((row, index) => (
          <div key={String(row.id ?? index)} className="rounded border border-line bg-ink/70 p-3 text-sm [overflow-wrap:anywhere]">
            <p className="font-mono text-aqua">{String(row.url ?? row.eventId ?? row.id ?? "webhook")}</p>
            <p className="mt-2 text-muted-ink">status {String(row.status ?? "active")} · attempts {String(row.attempts ?? 0)} · {String(row.createdAt ?? row.deliveredAt ?? "")}</p>
          </div>
        ))}
        {!rows.length ? <p className="text-sm text-muted-ink">{view === "deliveries" ? "No webhook deliveries recorded yet. Delivery attempts will appear here after a subscribed event fires." : "No webhook endpoints registered yet."}</p> : null}
      </div>
    </section>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="ck-console ck-metric flex min-w-0 flex-col justify-between px-3 py-3 [overflow-wrap:anywhere] sm:px-4">
      <p className="ck-kicker text-muted-ink">{label}</p>
      <p className="mt-2 font-display text-lg font-bold leading-tight tabular-nums tracking-[-0.025em] text-white sm:text-2xl">{value}</p>
    </div>
  );
}

function apiErrorMessage(payload: ApiData, fallback: string) {
  const error = payload.error && typeof payload.error === "object" ? payload.error as Record<string, unknown> : {};
  return typeof error.message === "string" && error.message ? error.message : fallback;
}

function KeyList({ data, onRevoke, busy }: { data: ApiData; onRevoke: (keyId: string) => void; busy: boolean }) {
  const keys = Array.isArray(data.keys) ? data.keys as Array<{ id: string; name: string; maskedKey: string; environment?: string; scopes?: string[]; revokedAt?: string }> : [];
  return (
    <section className="ck-surface grid gap-3 p-4 sm:p-6" aria-labelledby="key-list-title">
      <h2 id="key-list-title" className="text-xl font-semibold text-white">Your API keys</h2>
      {!keys.length ? <p className="text-sm text-muted-ink">No keys created yet. Create a scoped key above to connect an integration.</p> : null}
      {keys.map((key) => (
        <div key={key.id} className="flex flex-col justify-between gap-3 rounded-xl border border-line bg-ink/70 p-3 sm:flex-row sm:items-center sm:p-4">
          <div className="min-w-0 [overflow-wrap:anywhere]">
            <p className="font-semibold text-white">{key.name}</p>
            <p className="mt-1 font-mono text-xs text-muted-ink">{[key.maskedKey, key.environment, key.revokedAt ? "revoked" : null].filter(Boolean).join(" · ")}</p>
            {key.scopes?.length ? <p className="mt-1 text-xs text-muted-ink">{key.scopes.join(", ")}</p> : null}
          </div>
          {!key.revokedAt ? <button type="button" disabled={busy} onClick={() => onRevoke(key.id)} aria-label={`Revoke ${key.name}`} className="min-h-11 shrink-0 self-start rounded-md border border-coral/40 px-4 text-sm text-coral disabled:opacity-50 sm:self-auto">Revoke</button> : null}
        </div>
      ))}
    </section>
  );
}
