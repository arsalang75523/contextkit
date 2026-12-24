import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { and, eq, gt, like, sql } from "drizzle-orm";
import { db, hasDatabaseUrl } from "@/db/client";
import { kvStore } from "@/db/schema";
import { readEnv } from "@/lib/env";
import { paymentProvider } from "@/lib/payment-provider";
import { nativeAuthorizationKey, nativeChargeUsd, nativePaymentQuote, nativePermit2Enabled, nativeX402Chains, parseNativePayment,
  type NativeAuthorization, type NativeX402Chain } from "@/lib/native-x402";
import { NativeFacilitator } from "@/lib/native-x402-facilitator";
import { checkpointNativeAuthorization, inspectNativeAuthorization } from "@/lib/native-x402-receipt";
import { mutatePostgresCredits } from "@/services/credit-service";
import { NativeCreditExecutionService } from "@/services/native-credit-execution";
import type { AppBindings } from "@/types/bindings";
import type { BillableEndpoint } from "@/types/api";

export const nativeOperationExtension = "contextkit-operation";
const prefix = "native-x402-operation:";
const operationKey = (id: string) => prefix + id;
const resultKey = (id: string) => `native-x402-result:${id}`;
const iso = (ms: number) => new Date(ms).toISOString();
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const validWallet = /^0x(?!0{40}$)[a-f0-9]{40}$/i;
const anonymousEndpoints = new Set<BillableEndpoint>(["summarize", "compress-context", "handoff", "extract-profile", "memory-enrichment", "experience-search"]);

// The service accepts account identity only from the authenticated route middleware.
export type NativeOperationIdentity = { ownerId: string; apiKeyId: string } | null;
export type NativeOperationInput = { identity: NativeOperationIdentity; endpoint: BillableEndpoint; route: string; rawBody: string };
type QuoteClaims = { id: string; ownerId: string | null; endpoint: BillableEndpoint; route: string; bodyDigest: string; termsDigest: string; expiresAt: number };
type OperationResult = { status: number; body: string; contentType: string };
type Operation = Omit<QuoteClaims, "expiresAt" | "termsDigest"> & {
  apiKeyId?: string; tokenDigest: string; amountUsd: number; authorization: NativeAuthorization; fromBlock: string;
  status: "pending" | "funded" | "executing" | "completed" | "credited" | "expired" | "needs_review";
  createdAt: string; nextBlock?: string; nextCheckAt?: string; txHint?: string; txHash?: string; reconciliationRequired?: true;
  attempts: number; executionKey?: string; executionStartedAt?: string; purchaseId?: string;
};

export class NativeOperationError extends Error {
  constructor(readonly code: string, readonly status: 400 | 401 | 402 | 403 | 404 | 409 | 410 | 412 | 422 | 503, message: string) { super(message); }
}
const unavailable = () => new NativeOperationError("native_x402_unavailable", 503, "Native x402 direct payment is not available on this deployment.");
const invalid = () => new NativeOperationError("invalid_native_x402_payment", 422, "The signed payment must match the original ContextKit quote and operation token.");
const missing = () => new NativeOperationError("native_x402_operation_not_found", 404, "Payment operation not found.");

export class NativeX402OperationService {
  constructor(private readonly env: AppBindings["Bindings"] = {}, private readonly fetcher = fetch) {}

  publicConfiguration() {
    try { const config = this.checkout(); return { enabled: true, origin: config.origin, permit2: config.permit2 }; }
    catch { return { enabled: false, origin: "https://contextkit.pro", permit2: false }; }
  }

  quote(input: NativeOperationInput) {
    this.checkIdentity(input);
    const config = this.checkout();
    const accepts = nativePaymentQuote(input.endpoint, config.recipients, { permit2: config.permit2 });
    const claims: QuoteClaims = { id: `xop_${randomBytes(16).toString("hex")}`, ownerId: input.identity?.ownerId ?? null,
      endpoint: input.endpoint, route: input.route, bodyDigest: digest(input.rawBody), termsDigest: digest(JSON.stringify(accepts)),
      expiresAt: Date.now() + 900_000 };
    const data = Buffer.from(JSON.stringify(claims)).toString("base64url");
    const token = `${data}.${createHmac("sha256", config.secret).update(data).digest("hex")}`;
    return { x402Version: 2, resource: { url: config.origin + input.route, description: `ContextKit ${input.endpoint}`, mimeType: "application/json" }, accepts,
      extensions: { [nativeOperationExtension]: { info: { id: claims.id, token, statusPath: `/api/x402/operations/${claims.id}` } } } };
  }

  async accept(input: NativeOperationInput, header: string) {
    this.checkIdentity(input);
    const token = paymentToken(header);
    const claims = decodeToken(token);
    if (!claims) throw invalid();
    const previous = await this.read(claims.id);
    if (previous) return { operation: this.authorize(previous, token, input), token };
    const config = this.checkout();
    const [data, mac] = token.split(".");
    if (!mac || !equal(mac, createHmac("sha256", config.secret).update(data).digest("hex")) || claims.expiresAt <= Date.now() ||
      claims.ownerId !== (input.identity?.ownerId ?? null) || claims.endpoint !== input.endpoint || claims.route !== input.route || claims.bodyDigest !== digest(input.rawBody)) throw invalid();
    const requirements = nativePaymentQuote(input.endpoint, config.recipients, { permit2: config.permit2 });
    if (digest(JSON.stringify(requirements)) !== claims.termsDigest) throw invalid();
    const parsed = await parseNativePayment({ header, resourceUrl: config.origin + input.route, requirements, now: Date.now(), permit2: config.permit2 });
    if (!parsed) throw invalid();
    const a = parsed.authorization;
    const facilitator = new NativeFacilitator(config.facilitator, this.fetcher);
    let checkpoint: string | null;
    try {
      checkpoint = await checkpointNativeAuthorization({ authorization: a, rpcUrl: this.rpc(a.chain), fetcher: this.fetcher });
      if (!checkpoint) throw new NativeOperationError("native_x402_already_used", 409, "That authorization is already in use. Do not pay twice.");
      if (!await facilitator.verify(parsed)) throw invalid();
    } catch (error) {
      if (error instanceof NativeOperationError) throw error;
      if (error instanceof Error && error.message === "native_permit2_allowance_required") {
        throw new NativeOperationError("native_permit2_allowance_required", 412, "Approve the canonical Permit2 contract for this token before paying with Permit2.");
      }
      throw unavailable();
    }
    if (a.validBefore <= Math.floor(Date.now() / 1000) + 5 || claims.expiresAt <= Date.now()) throw invalid();
    const operation: Operation = { id: claims.id, ownerId: claims.ownerId, apiKeyId: input.identity?.apiKeyId, endpoint: claims.endpoint,
      route: claims.route, bodyDigest: claims.bodyDigest, tokenDigest: digest(token), amountUsd: nativeChargeUsd(claims.endpoint), authorization: a,
      fromBlock: checkpoint, nextBlock: checkpoint, status: "pending", nextCheckAt: iso(Date.now() + 40_000), createdAt: iso(Date.now()), attempts: 0 };
    const inserted = await db().transaction(async tx => {
      const [row] = await tx.insert(kvStore).values({ key: operationKey(operation.id), value: operation }).onConflictDoNothing().returning({ key: kvStore.key });
      if (!row) return false;
      const [claim] = await tx.insert(kvStore).values({ key: nativeAuthorizationKey(a), value: { operationId: operation.id } })
        .onConflictDoNothing().returning({ key: kvStore.key });
      if (!claim) throw new NativeOperationError("native_x402_already_used", 409, "That authorization is bound to another payment.");
      return true;
    });
    if (!inserted) {
      const existing = await this.read(operation.id);
      if (!existing) throw unavailable();
      return { operation: this.authorize(existing, token, input), token };
    }
    // The authorization reservation precedes the single external settlement attempt.
    let hint: string | null = null;
    try { hint = await facilitator.settle(parsed); } catch { /* The original authorization is durable. */ }
    if (hint) await this.update(operation.id, current => current.status === "pending" && !current.txHint ? { ...current, txHint: hint! } : current).catch(() => undefined);
    return { operation: await this.read(operation.id).catch(() => null) ?? operation, token };
  }

  async status(id: string, token: string, identity: NativeOperationIdentity) {
    const operation = await this.read(id);
    if (!operation || operation.ownerId !== (identity?.ownerId ?? null) || !equal(operation.tokenDigest, digest(token))) throw missing();
    return this.refreshExecution(operation);
  }

  async resume(input: NativeOperationInput, token: string) {
    this.checkIdentity(input);
    const claims = decodeToken(token);
    const operation = claims && await this.read(claims.id);
    if (!operation) throw missing();
    const current = await this.refreshExecution(this.authorize(operation, token, input));
    if (current.status !== "funded") return { operation: current, execute: false as const, result: await this.cachedResult(current) };
    return db().transaction(async tx => {
      const [row] = await tx.select({ value: kvStore.value }).from(kvStore).where(eq(kvStore.key, operationKey(current.id))).for("update");
      const saved = row?.value as Operation | undefined;
      if (!saved) throw missing();
      if (saved.status !== "funded" || saved.attempts !== current.attempts) return { operation: saved, execute: false as const };
      const attempts = saved.attempts + 1;
      const updated: Operation = { ...saved, status: "executing", attempts, executionKey: `${saved.id}-${attempts}`, executionStartedAt: iso(Date.now()) };
      await tx.update(kvStore).set({ value: updated, updatedAt: new Date() }).where(eq(kvStore.key, operationKey(updated.id)));
      return { operation: updated, execute: true as const };
    });
  }

  async finishAnonymous(operation: Operation, result: OperationResult) {
    if (operation.ownerId !== null || !operation.executionKey) throw missing();
    return db().transaction(async tx => {
      const [row] = await tx.select({ value: kvStore.value }).from(kvStore).where(eq(kvStore.key, operationKey(operation.id))).for("update");
      const current = row?.value as Operation | undefined;
      if (!current || current.ownerId !== null || current.status !== "executing" || current.executionKey !== operation.executionKey) throw missing();
      const ok = result.status >= 200 && result.status < 300;
      const updated: Operation = { ...current, status: ok ? "completed" : current.attempts < 3 ? "funded" : "needs_review" };
      if (ok && Buffer.byteLength(result.body) <= 2 * 1024 * 1024) await tx.insert(kvStore).values({ key: resultKey(current.id), value: result,
        expiresAt: new Date(Date.now() + 86_400_000) }).onConflictDoNothing();
      await tx.update(kvStore).set({ value: updated, updatedAt: new Date() }).where(eq(kvStore.key, operationKey(current.id)));
      return updated;
    });
  }

  async refreshExecution(operation: Operation) {
    if (operation.status !== "executing" || !operation.executionKey) return operation;
    if (operation.ownerId) {
      const execution = await new NativeCreditExecutionService(this.env).lookup(operation.ownerId, operation.route.replace(/^\/api/, ""), operation.executionKey);
      if (execution && execution.charge.status !== "reserved") return this.update(operation.id, current => {
        if (current.status !== "executing" || current.executionKey !== operation.executionKey) return current;
        return { ...current, status: execution.charge.status === "completed" ? "completed" : "credited", purchaseId: execution.charge.purchaseId };
      });
    }
    if (Date.now() - Date.parse(operation.executionStartedAt ?? "") > 300_000) return this.update(operation.id, current =>
      current.status === "executing" && current.executionKey === operation.executionKey ? { ...current, status: "needs_review" } : current);
    return operation;
  }

  async finishAccount(operation: Operation, identity: NonNullable<NativeOperationIdentity>, failed: boolean) {
    if (operation.ownerId !== identity.ownerId || !operation.executionKey) throw missing();
    const refreshed = await this.refreshExecution(operation);
    if (refreshed.status !== "executing" || !failed) return refreshed;
    const execution = await new NativeCreditExecutionService(this.env).lookup(identity.ownerId, operation.route.replace(/^\/api/, ""), operation.executionKey);
    // A pre-execution rejection left the verified payment in the account's balance.
    if (!execution) return this.update(operation.id, current => current.status === "executing" && current.executionKey === operation.executionKey
      ? { ...current, status: "credited" } : current);
    return refreshed;
  }

  async cachedResult(operation: Operation): Promise<OperationResult | undefined> {
    if (operation.status !== "completed" && operation.status !== "credited") return undefined;
    if (operation.ownerId && operation.executionKey) return (await new NativeCreditExecutionService(this.env).lookup(operation.ownerId,
      operation.route.replace(/^\/api/, ""), operation.executionKey))?.result;
    const [row] = await db().select({ value: kvStore.value }).from(kvStore).where(and(eq(kvStore.key, resultKey(operation.id)), gt(kvStore.expiresAt, new Date())));
    return row?.value as OperationResult | undefined;
  }

  async retryDue(now = Date.now()) {
    if (!hasDatabaseUrl() || this.env.CONTEXTKIT_KV) return;
    const due = await db().select({ value: kvStore.value }).from(kvStore).where(and(like(kvStore.key, prefix + "%"),
      sql`${kvStore.value}->>'status' = 'pending' AND ${kvStore.value}->>'nextCheckAt' <= ${iso(now)}`)).limit(5);
    await Promise.all(due.map(({ value }) => this.retry(value as Operation, now)));
  }

  private async retry(original: Operation, now: number) {
    const lease = iso(now + 120_000);
    const leased = await this.update(original.id, current => current.status === "pending" && current.nextCheckAt === original.nextCheckAt
      ? { ...current, nextCheckAt: lease } : current);
    if (leased.status !== "pending" || leased.nextCheckAt !== lease) return;
    let inspected;
    try { inspected = await inspectNativeAuthorization({ authorization: leased.authorization, rpcUrl: this.rpc(leased.authorization.chain),
      fromBlock: leased.fromBlock, nextBlock: leased.nextBlock, txHint: leased.txHint, fetcher: this.fetcher }); } catch { return; }
    await db().transaction(async tx => {
      const [row] = await tx.select({ value: kvStore.value }).from(kvStore).where(eq(kvStore.key, operationKey(leased.id))).for("update");
      const current = row?.value as Operation | undefined;
      if (!current || current.status !== "pending" || current.nextCheckAt !== lease) return;
      let updated: Operation = { ...current, nextCheckAt: iso(now + 30_000) };
      if (inspected.status === "confirmed" && current.authorization.amount !== String(Math.round(current.amountUsd * 1_000_000))) {
        updated = { ...updated, reconciliationRequired: true, nextCheckAt: iso(now + 900_000) };
      } else if (inspected.status === "confirmed") {
        const chain = nativeX402Chains[current.authorization.chain];
        const key = current.authorization.chain === "base" ? `credit-topup-tx:${inspected.txHash}` : `credit-topup-tx:${chain.network}:${inspected.txHash}`;
        const [claim] = await tx.insert(kvStore).values({ key, value: { operationId: current.id } }).onConflictDoNothing().returning({ key: kvStore.key });
        if (claim) {
          // Only an explicitly authenticated account receives a credit grant. Anonymous
          // Core/Search instead obtain a single paid operation bound to the private token.
          if (current.ownerId && current.apiKeyId) await mutatePostgresCredits(tx, { ownerId: current.ownerId, apiKeyId: current.apiKeyId,
            type: "grant", amountUsd: current.amountUsd, route: current.route, requestId: current.id, note: `Native x402 ${chain.symbol} ${inspected.txHash}` });
          await tx.insert(kvStore).values([{ key: `payment:${current.id}`, value: { paymentId: current.id, route: current.route,
            amountUsd: current.amountUsd, payer: current.authorization.payer, ownerId: current.ownerId ?? undefined, apiKeyId: current.apiKeyId,
            network: chain.network, transactionHash: inspected.txHash, receivedAt: iso(now), verification: "verified", provider: "native-x402" } },
            { key: `payment-index:${current.id}`, value: { id: current.id } }]).onConflictDoNothing();
          updated = { ...current, status: "funded", nextCheckAt: undefined, txHash: inspected.txHash, reconciliationRequired: undefined };
        } else updated = { ...updated, reconciliationRequired: true, nextCheckAt: iso(now + 900_000) };
      } else if (inspected.status === "pending") updated = { ...updated, nextBlock: inspected.nextBlock, txHint: inspected.txHint ?? current.txHint };
      else if (inspected.status === "expired" && !current.reconciliationRequired) updated = { ...current, status: "expired", nextCheckAt: undefined };
      else updated = { ...updated, reconciliationRequired: true, nextCheckAt: iso(now + 900_000) };
      await tx.update(kvStore).set({ value: updated, updatedAt: new Date() }).where(eq(kvStore.key, operationKey(current.id)));
    });
  }

  private async read(id: string) {
    if (!hasDatabaseUrl() || this.env.CONTEXTKIT_KV) throw unavailable();
    if (!/^xop_[a-f0-9]{32}$/.test(id)) return null;
    const [row] = await db().select({ value: kvStore.value }).from(kvStore).where(eq(kvStore.key, operationKey(id)));
    return row?.value as Operation | undefined ?? null;
  }

  private async update(id: string, update: (current: Operation) => Operation) {
    return db().transaction(async tx => {
      const [row] = await tx.select({ value: kvStore.value }).from(kvStore).where(eq(kvStore.key, operationKey(id))).for("update");
      const current = row?.value as Operation | undefined;
      if (!current) throw missing();
      const updated = update(current);
      if (updated !== current) await tx.update(kvStore).set({ value: updated, updatedAt: new Date() }).where(eq(kvStore.key, operationKey(id)));
      return updated;
    });
  }

  private authorize(operation: Operation, token: string, input: NativeOperationInput) {
    if (!equal(operation.tokenDigest, digest(token)) || operation.ownerId !== (input.identity?.ownerId ?? null) ||
      operation.route !== input.route || operation.endpoint !== input.endpoint || operation.bodyDigest !== digest(input.rawBody)) throw missing();
    return operation;
  }

  private checkIdentity(input: NativeOperationInput) {
    if (!input.identity && !anonymousEndpoints.has(input.endpoint)) throw new NativeOperationError("account_required", 403, "A live ContextKit account API key is required for Marketplace operations.");
  }

  private get(key: string) { return String((this.env as Record<string, unknown>)[key] ?? process.env[key] ?? "").trim(); }
  private rpc(chain: NativeX402Chain) { return this.get(chain === "base" ? "CREDIT_BASE_RPC_URL" : "CONTEXTKIT_ROBINHOOD_RPC_URL") || nativeX402Chains[chain].rpcUrl; }
  private checkout() {
    if (!hasDatabaseUrl() || this.env.CONTEXTKIT_KV || paymentProvider(this.env) !== "native" || this.get("CONTEXTKIT_NATIVE_DIRECT_X402_ENABLED") !== "true" ||
      this.get("CONTEXTKIT_SETTLEMENT_WORKER_ENABLED") !== "true") throw unavailable();
    const secret = this.get("CONTEXTKIT_NATIVE_OPERATION_SECRET"), facilitator = this.get("CONTEXTKIT_NATIVE_FACILITATOR_URL");
    const receivers = { base: this.get("CONTEXTKIT_NATIVE_BASE_RECEIVER").toLowerCase(), robinhood: this.get("CONTEXTKIT_NATIVE_ROBINHOOD_RECEIVER").toLowerCase() };
    const env = readEnv({ env: this.env });
    if (env.creditTopUpsPaused || !/^[A-Za-z0-9_-]{32,128}$/.test(secret) || !validWallet.test(receivers.base) || !validWallet.test(receivers.robinhood) ||
      [env.x402PayTo, env.bankrSkillPayoutAddress, env.bankrSkillFeeRouterAddress, env.agentTopUpRouter, env.agentTopUpRecipient,
        env.agentTopUpDeployer].some(a => a.toLowerCase() === receivers.base)) throw unavailable();
    let origin: string;
    try {
      const url = new URL(env.contextkitBaseUrl);
      if (url.protocol !== "https:" || url.pathname !== "/" || url.username || url.password || url.search || url.hash ||
        ["contextkit.pro", "www.contextkit.pro"].includes(url.hostname.replace(/\.$/, ""))) throw unavailable();
      origin = url.origin;
      new NativeFacilitator(facilitator, this.fetcher);
    } catch { throw unavailable(); }
    return { origin, secret, facilitator, recipients: receivers, permit2: nativePermit2Enabled(this.env as Record<string, unknown>) };
  }
}

export function operationStatus(operation: Operation) {
  const chain = nativeX402Chains[operation.authorization.chain];
  return { id: operation.id, status: operation.status, network: chain.network, asset: chain.symbol, amountUsd: operation.amountUsd,
    payer: operation.authorization.payer, transactionHash: operation.txHash, purchaseId: operation.purchaseId, reconciliationRequired: operation.reconciliationRequired,
    statusPath: `/api/x402/operations/${operation.id}` };
}

function decodeToken(token: string): QuoteClaims | null {
  if (token.length > 4096 || !/^[A-Za-z0-9_-]+\.[a-f0-9]{64}$/.test(token)) return null;
  try {
    const claims = JSON.parse(Buffer.from(token.split(".")[0], "base64url").toString("utf8")) as QuoteClaims;
    return /^xop_[a-f0-9]{32}$/.test(claims?.id) && Number.isSafeInteger(claims.expiresAt) ? claims : null;
  } catch { return null; }
}

function paymentToken(header: string) {
  if (header.length > 8192 || !/^[A-Za-z0-9+/]+={0,2}$/.test(header)) throw invalid();
  try {
    const token = JSON.parse(Buffer.from(header, "base64").toString("utf8"))?.extensions?.[nativeOperationExtension]?.info?.token;
    if (typeof token !== "string") throw invalid();
    return token;
  } catch { throw invalid(); }
}

function equal(a: string, b: string) { return a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b)); }
