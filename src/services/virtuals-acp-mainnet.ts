import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { keccak256, stringToHex } from "viem";
import { nativeX402Chains } from "@/lib/native-x402-chains";
import { acpIntentId, acpOfferingNames, acpOperationSpec, parseAcpInput, type AcpOperation } from "@/lib/virtuals-acp-catalog";
import { acpJobId, acpMainnetNetwork, acpWallet, observeAcpMainnetHistory } from "@/lib/virtuals-acp-history";
import { findAcpMainnetReceipts, readAcpMainnetJob, verifyAcpMainnetEscrow, type AcpMainnetReceiptHints } from "@/lib/virtuals-acp-escrow";
import { AppKV, type LockedKV } from "@/storage/app-kv";
import type { ApiKeyService } from "@/services/api-key-service";
import type { AcpJobRef } from "@/services/virtuals-acp-preview";

const acceptMs = 15 * 60_000;
const maxJobMs = 30 * 60_000;
export const robinhoodSearchPilot = "robinhood-search-safe" as const;
const pilotAcceptMs = 45 * 60_000;
const pilotMaxJobMs = 90 * 60_000;
const pilotMinRemainingMs = 50 * 60_000;
const pilotPriceMicros = 50_000;
const baseQuoteMinRemainingMs = 5 * 60_000;
const retainMs = 24 * 60 * 60_000;
const maxBytes = 2 * 1024 * 1024;
const digest = (input: string) => createHash("sha256").update(input).digest("hex");
const intentKey = (id: string) => "virtuals-acp-mainnet:intent:" + id;
const jobKey = (ref: AcpJobRef) => `virtuals-acp-mainnet:job:${ref.chainId}:${ref.jobId}`;
const sameRef = (a: AcpJobRef | undefined | null, b: AcpJobRef) => a?.chainId === b.chainId && a.jobId === b.jobId;
const encodePrivateResult = (data: unknown) => {
  const json = JSON.stringify(data);
  if (!json || Buffer.byteLength(json) > maxBytes) throw new Error("invalid_acp_result");
  return json;
};

type Owner = { id: string; keyId: string };
type State = "prepared" | "quoting" | "preparing" | "ready" | "submitting" | "finalizing" | "completed" | "closed";
type Intent = {
  id: string; chainId: number; client: string; provider: string;
  operation: AcpOperation; body: Record<string, unknown>; owner?: Owner; secretHash?: string;
  acceptUntil: number; expiresAt: number; state: State;
  pilotJobExpiresBy?: number;
  ref?: AcpJobRef; startBlock?: string; data?: string;
};
export type AcpMainnetExecution = Pick<Intent, "id" | "chainId" | "client" | "provider" | "operation" | "body" | "owner">;
export type AcpMainnetSettlement = Extract<Awaited<ReturnType<typeof verifyAcpMainnetEscrow>>, { status: "settled" }>;
type AdvanceResult = { status: "ignored" | "waiting" | "review" | "completed" } |
  { status: "quote"; priceMicros: number; currency: "USDC" | "USDG" } | { status: "submit"; deliverable: string };
type WorkResult = { kind: "prepared" | "result"; data: unknown };
type ActiveOrder = { ref: AcpJobRef; client: string; ownerId?: string; expiresAt: number };
type Options = {
  provider: string; buyer: string; additionalBuyers?: readonly string[]; store: AppKV;
  robinhoodSearchPilotEnabled?: boolean;
  keys: Pick<ApiKeyService, "authenticate" | "isLiveWriteKey">;
  preflight(input: AcpMainnetExecution): Promise<void>;
  stage(input: AcpMainnetExecution): Promise<WorkResult>;
  fulfill(input: AcpMainnetExecution, staged: WorkResult, payment: AcpMainnetSettlement): Promise<unknown>;
  readJob?: typeof readAcpMainnetJob;
  findReceipts?: typeof findAcpMainnetReceipts;
  verifyEscrow?: typeof verifyAcpMainnetEscrow;
  now?: () => number;
};

export class VirtualsAcpMainnet {
  private readonly activeKey: string;
  readonly buyers: readonly string[];

  constructor(private readonly opts: Options) {
    const buyers = [opts.buyer, ...(opts.additionalBuyers ?? [])];
    if (acpWallet(opts.provider) !== opts.provider || buyers.length > 8 || new Set(buyers).size !== buyers.length ||
      buyers.some(buyer => acpWallet(buyer) !== buyer || buyer === opts.provider)) {
      throw new Error("acp_wallet_configuration");
    }
    this.buyers = Object.freeze(buyers);
    this.activeKey = "virtuals-acp-mainnet:active:" + opts.provider;
  }

  async prepare(input: { chainId: number; operation: string; clientWallet: string; body: unknown;
    pilot?: typeof robinhoodSearchPilot }, apiKey?: string) {
    const network = acpMainnetNetwork(input.chainId);
    const operation = acpOperationSpec(input.operation);
    const client = acpWallet(input.clientWallet);
    if (!network || !operation || !client || !this.buyers.includes(client)) throw new Error("invalid_acp_intent");
    const usePilot = input.pilot === robinhoodSearchPilot;
    if (usePilot && !this.pilotAllowed(input.chainId, input.operation, client, operation.priceMicros)) {
      throw new Error("acp_pilot_unavailable");
    }
    const owner = apiKey ? await this.owner(apiKey) : undefined;
    if (operation.accountRequired ? !owner : !!apiKey) throw new Error("invalid_acp_credentials");
    const body = parseAcpInput(operation.operation, input.body);
    if (Buffer.byteLength(JSON.stringify(body)) > maxBytes) throw new Error("invalid_acp_intent");
    const id = "aci_" + randomBytes(24).toString("hex");
    const secret = owner ? undefined : randomBytes(32).toString("hex");
    const now = this.now();
    const intent: Intent = { id, chainId: input.chainId, operation: operation.operation, body, owner,
      client, provider: this.opts.provider, state: "prepared",
      ...(secret && { secretHash: digest(secret) }), acceptUntil: now + (usePilot ? pilotAcceptMs : acceptMs),
      expiresAt: now + retainMs, ...(usePilot && { pilotJobExpiresBy: now + pilotMaxJobMs }) };
    await this.opts.preflight(intent);
    await this.save(this.opts.store, intent, { state: "prepared" });
    return { requirement: { intentId: id }, resultSecret: secret, priceMicros: operation.priceMicros, offering: acpOfferingNames[operation.group],
      chainId: intent.chainId, asset: nativeX402Chains[network].symbol, provider: intent.provider,
      acceptUntil: new Date(intent.acceptUntil).toISOString(),
      ...(intent.pilotJobExpiresBy && { pilotTiming: { mode: robinhoodSearchPilot,
        jobExpiresBy: new Date(intent.pilotJobExpiresBy).toISOString(), minimumRemainingSeconds: pilotMinRemainingMs / 1000 } }) };
  }

  async pendingJobs() {
    const active = await this.activeOrders(this.opts.store);
    return Array.isArray(active) ? active.map(entry => entry.ref) : active ? [active] : [];
  }

  async pending() { return (await this.pendingJobs())[0] ?? null; }

  async result(id: string, credential?: string) {
    if (!acpIntentId.safeParse(id).success || !credential) return null;
    const intent = await this.opts.store.get<Intent>(intentKey(id));
    if (!intent || intent.provider !== this.opts.provider) return null;
    if (intent.owner) {
      if ((await this.owner(credential))?.id !== intent.owner.id) return null;
    } else if (!intent.secretHash || !/^[a-f0-9]{64}$/.test(credential) ||
      !timingSafeEqual(Buffer.from(intent.secretHash, "hex"), Buffer.from(digest(credential), "hex"))) return null;
    if (intent.state !== "completed" || !intent.data) return { status: intent.state === "closed" ? "closed" : "pending" };
    return { status: "completed", operation: intent.operation, paidVia: "virtuals-acp", creditsDebited: 0,
      data: JSON.parse(intent.data) as unknown };
  }

  private async candidate(ref: AcpJobRef, history: unknown) {
    const network = acpMainnetNetwork(ref.chainId);
    if (!network || acpJobId(ref.jobId) !== ref.jobId) return { reason: "job-ref-invalid" } as const;
    const observed = observeAcpMainnetHistory(history, { ...ref, provider: this.opts.provider });
    if (observed.status !== "observed") return { reason: observed.reason } as const;
    const key = intentKey(observed.intentId);
    const intent = await this.opts.store.get<Intent>(key);
    if (!intent) return { reason: "intent-not-found" } as const;
    const spec = acpOperationSpec(intent.operation);
    if (!spec || intent.chainId !== ref.chainId || intent.client !== observed.client || intent.provider !== observed.provider) {
      return { reason: "intent-mismatch" } as const;
    }
    if (intent.ref ? !sameRef(intent.ref, ref) : !this.buyers.includes(intent.client)) {
      return { reason: "intent-not-authorized" } as const;
    }
    if (intent.expiresAt <= this.now() || intent.state === "closed") return { reason: "intent-closed" } as const;
    return { candidate: { key, intent, spec, network, observed,
      terms: { ...ref, client: intent.client, provider: intent.provider, operation: intent.operation } } } as const;
  }

  // Do not lock, bind, run preflight inference, or advance a job during diagnosis.
  async diagnose(ref: AcpJobRef, history: unknown) {
    const checked = await this.candidate(ref, history);
    if (!checked.candidate) return { reason: checked.reason };
    const { intent, spec, network, observed, terms } = checked.candidate;
    if (intent.state === "completed") return { reason: "intent-completed" } as const;
    try {
      const chainJob = await (this.opts.readJob ?? readAcpMainnetJob)(network, terms);
      if (!chainJob) return { reason: "escrow-unverified" } as const;
      if (chainJob.status === "expired") return { reason: "job-expired" } as const;
      if (chainJob.status === "rejected") return { reason: "job-rejected" } as const;
      if (chainJob.status !== observed.jobStatus) return { reason: "history-escrow-disagree" } as const;
      if (chainJob.status !== "open") return { reason: "job-not-open" } as const;
      if (intent.state !== "prepared") return { reason: "intent-not-prepared" } as const;
      if (chainJob.amountMicros !== 0n) return { reason: "job-budget-not-zero" } as const;
      return { reason: this.canQuote(intent, chainJob.expiresAt, spec.priceMicros) ? "quote-window-open" : "quote-window-closed" } as const;
    } catch {
      return { reason: "escrow-read-failed" } as const;
    }
  }

  async advance(ref: AcpJobRef, history: unknown, hints: AcpMainnetReceiptHints = {}, quoteBaseSearchOnly = false): Promise<AdvanceResult> {
    const checked = await this.candidate(ref, history);
    if (!checked.candidate) return { status: "ignored" };
    const { key, intent, spec, network, observed, terms } = checked.candidate;
    if (quoteBaseSearchOnly && (network !== "base" || observed.jobStatus !== "open" || this.buyers.length !== 1 ||
      intent.client !== this.opts.buyer || intent.operation !== "skill-search" || spec.priceMicros !== 50_000 ||
      intent.state !== "prepared" || intent.pilotJobExpiresBy !== undefined)) return { status: "ignored" };
    if (intent.state === "completed") return { status: "completed" };
    if (intent.pilotJobExpiresBy && spec.priceMicros !== pilotPriceMicros) return { status: "review" };
    try {
      const chainJob = await (this.opts.readJob ?? readAcpMainnetJob)(network, terms);
      if (quoteBaseSearchOnly && chainJob && chainJob.status !== "open") return { status: "ignored" };
      if (!chainJob || (observed.jobStatus !== chainJob.status && chainJob.status !== "expired")) return { status: "waiting" };
      const lock = (work: (store: LockedKV, current: Intent) => Promise<AdvanceResult>) =>
        this.opts.store.withLocks<AdvanceResult>([this.activeKey, jobKey(ref), key], async store => {
          const current = await store.get<Intent>(key);
          if (!current || current.expiresAt <= this.now()) return { status: "ignored" };
          return work(store, current);
        });
      if (chainJob.status === "open") {
        const timingIsValid = (current: Intent) => this.canQuote(current, chainJob.expiresAt, spec.priceMicros) &&
          (!quoteBaseSearchOnly || chainJob.expiresAt * 1000 - this.now() >= baseQuoteMinRemainingMs);
        if (intent.state !== "prepared" || chainJob.amountMicros !== 0n ||
          !timingIsValid(intent) || !await this.permitted(intent)) return { status: "waiting" };
        await this.opts.preflight(intent);
        return lock(async (store, current) => {
          if (current.ref || current.state !== "prepared" || !timingIsValid(current) ||
            await store.get(jobKey(ref))) {
            return { status: "waiting" };
          }
          const active = await this.activeOrders(store);
          // Drain orders from the original canary format before admitting another.
          if (active && !Array.isArray(active)) return { status: "waiting" };
          const entries = active ?? [];
          if (entries.length >= this.buyers.length || entries.some(entry =>
            entry.client === current.client || (current.owner && entry.ownerId === current.owner.id))) return { status: "waiting" };
          await this.saveActiveOrders(store, [...entries, { ref, client: current.client, ownerId: current.owner?.id, expiresAt: current.expiresAt }]);
          await store.set(jobKey(ref), current.id, new Date(current.expiresAt));
          await this.save(store, current, { state: "quoting", ref, startBlock: String(chainJob.blockNumber) });
          return { status: "quote", priceMicros: spec.priceMicros, currency: nativeX402Chains[network].symbol };
        });
      }
      if (!sameRef(intent.ref, ref) || await this.opts.store.get(jobKey(ref)) !== intent.id || !intent.startBlock) return { status: "ignored" };
      if (chainJob.status === "rejected" || chainJob.status === "expired") return lock(async (store, current) => {
        if (current.state === "completed" || current.state === "finalizing") return { status: "review" };
        await this.close(store, current);
        return { status: "ignored" };
      });
      if (chainJob.amountMicros !== BigInt(spec.priceMicros)) return { status: "review" };
      if (chainJob.status === "budget_set" || chainJob.status === "submitted") return { status: "waiting" };
      if (!await this.permitted(intent)) return { status: "review" };
      const deliverable = JSON.stringify({ type: "contextkit-acp-result", intentId: intent.id, operation: intent.operation,
        note: "Use your original private ContextKit result credential after ACP settlement." });
      const funded = chainJob.status === "funded";
      if (funded && !["quoting", "ready"].includes(intent.state)) return { status: "waiting" };
      if (!funded && (intent.state !== "submitting" || !intent.data)) return { status: "review" };
      const receipts = hints.fundingTxHash && (funded || (hints.submitTxHash && hints.completeTxHash)) ? hints :
        await (this.opts.findReceipts ?? findAcpMainnetReceipts)(network, ref.jobId, BigInt(intent.startBlock),
          chainJob.blockNumber, funded ? "funded" : "completed");
      if (!receipts?.fundingTxHash) return { status: "waiting" };
      const settlement = receipts.submitTxHash && receipts.completeTxHash ? {
        submitTxHash: receipts.submitTxHash, completeTxHash: receipts.completeTxHash,
        expectedDeliverableHash: keccak256(stringToHex(deliverable))
      } : undefined;
      if (!funded && !settlement) return { status: "waiting" };
      const paid = await (this.opts.verifyEscrow ?? verifyAcpMainnetEscrow)(network, {
        ...terms, fundingTxHash: receipts.fundingTxHash, ...(settlement && !funded && { settlement })
      });
      if (paid.status === "unverified") return { status: "review" };
      if (funded && paid.status === "funded") {
        if (chainJob.expiresAt * 1000 <= this.now()) return { status: "review" };
        if (intent.state === "quoting") {
          if (!await this.transition(intent.id, "quoting", "preparing")) return { status: "waiting" };
          const staged = await this.opts.stage(intent);
          if (!await this.transition(intent.id, "preparing", "ready", encodePrivateResult(staged))) return { status: "review" };
        }
        const latest = await (this.opts.readJob ?? readAcpMainnetJob)(network, terms);
        if (latest?.status !== "funded" || latest.amountMicros !== chainJob.amountMicros || latest.expiresAt * 1000 <= this.now() ||
          !await this.permitted(intent) || !await this.transition(intent.id, "ready", "submitting")) return { status: "waiting" };
        return { status: "submit", deliverable };
      }
      if (!funded && paid.status === "settled" && intent.data) {
        if (!await this.transition(intent.id, "submitting", "finalizing")) return { status: "waiting" };
        const result = encodePrivateResult(await this.opts.fulfill(intent, JSON.parse(intent.data) as WorkResult, paid));
        return lock(async (store, current) => {
          if (current.state !== "finalizing") return { status: "review" };
          await this.close(store, current, result);
          return { status: "completed" };
        });
      }
      return { status: "waiting" };
    } catch {
      // Do not repeat writes when an RPC, inference or persistence outcome is uncertain.
      return { status: "review" };
    }
  }

  private pilotAllowed(chainId: number, operation: string, client: string, priceMicros: number) {
    return this.opts.robinhoodSearchPilotEnabled === true && this.buyers.length === 1 && client === this.opts.buyer &&
      chainId === nativeX402Chains.robinhood.chainId && operation === "skill-search" && priceMicros === pilotPriceMicros;
  }

  private canQuote(intent: Intent, onChainExpirySeconds: number, priceMicros: number) {
    const now = this.now(), expiresAt = onChainExpirySeconds * 1000;
    if (!Number.isSafeInteger(expiresAt) || intent.acceptUntil < now || expiresAt <= now) return false;
    if (intent.pilotJobExpiresBy === undefined) return expiresAt <= now + maxJobMs;
    // Do not quote a pilot job with too little time for funding and submission to become safe.
    return this.pilotAllowed(intent.chainId, intent.operation, intent.client, priceMicros) &&
      expiresAt <= intent.pilotJobExpiresBy && expiresAt >= now + pilotMinRemainingMs;
  }

  private async close(store: LockedKV, intent: Intent, result?: string) {
    await this.save(store, intent, { state: result ? "completed" : "closed", body: {}, data: result });
    if (!intent.ref) return;
    const active = await this.activeOrders(store);
    if (Array.isArray(active)) {
      await this.saveActiveOrders(store, active.filter(entry => !sameRef(entry.ref, intent.ref!)));
    } else if (sameRef(active, intent.ref)) await store.delete(this.activeKey);
  }

  private async activeOrders(store: LockedKV) {
    const active = await store.get<AcpJobRef | ActiveOrder[]>(this.activeKey);
    return Array.isArray(active) ? active.filter(entry => entry.expiresAt > this.now()) : active;
  }

  private async saveActiveOrders(store: LockedKV, entries: ActiveOrder[]) {
    if (!entries.length) return store.delete(this.activeKey);
    return store.set(this.activeKey, entries, new Date(Math.max(...entries.map(entry => entry.expiresAt))));
  }

  private async permitted(intent: Intent) {
    return !intent.owner || this.opts.keys.isLiveWriteKey(intent.owner.keyId, intent.owner.id);
  }

  private async owner(apiKey: string) {
    const record = await this.opts.keys.authenticate(apiKey);
    return record?.ownerId && record.environment === "live" && record.scopes.includes("context:write") && !record.revokedAt
      ? { id: record.ownerId, keyId: record.id } : undefined;
  }

  private transition(id: string, from: State, to: State, data?: string) {
    return this.opts.store.withLock(intentKey(id), async store => {
      const current = await store.get<Intent>(intentKey(id));
      if (!current || current.state !== from || current.expiresAt <= this.now()) return false;
      await this.save(store, current, { state: to, ...(data !== undefined && { data }) });
      return true;
    });
  }

  private save(store: LockedKV, intent: Intent, patch: Partial<Intent>) {
    return store.set(intentKey(intent.id), { ...intent, ...patch }, new Date(intent.expiresAt));
  }

  private now() { return this.opts.now?.() ?? Date.now(); }
}
