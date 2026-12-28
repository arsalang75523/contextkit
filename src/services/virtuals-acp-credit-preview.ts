import { createHash } from "node:crypto";
import { nativeX402Chains } from "@/lib/native-x402-chains";
import { acpOperationSpec, parseAcpInput, type AcpOperation } from "@/lib/virtuals-acp-catalog";
import { acpMainnetContract } from "@/lib/virtuals-acp-escrow";
import { acpJobId, acpMainnetNetwork, acpWallet } from "@/lib/virtuals-acp-history";
import { ApiKeyService } from "@/services/api-key-service";
import { changePostgresCreditBalance, recordHeldPostgresCreditDebit } from "@/services/credit-service";
import { acpStageDatabase } from "@/services/virtuals-acp-stage";
import { AppKV } from "@/storage/app-kv";

type BoundPayment = {
  paymentRef: string; chainId: number; asset: string;
  buyer: string; provider: string; amountMicros: number;
};
type SimulatedOutcome = BoundPayment & { status: "pending" | "returned" | "delivered" };
type Order = {
  id: string; ownerId: string; keyId: string; operation: AcpOperation; inputDigest: string;
  chainId: number; amountMicros: number; buyer: string; provider: string;
  status: "reserved" | "awaiting_result" | "settled" | "released"; jobId?: string; debitId?: string;
};

const orderKey = (id: string) => "virtuals-acp-credit-fixture:order:" + id;
const jobKey = (chainId: number, jobId: string) => `virtuals-acp-credit-fixture:job:${chainId}:${jobId}`;
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const state = (conflict: string) => new Error(`acp_credit_${conflict}`);
const paymentRef = (chainId: number, jobId: string) => `acp:${chainId}:${acpMainnetContract}:${jobId}`;

// This fixture has no public route, signing code, or wallet transport.
export class AcpCreditPreview {
  private readonly store = new AppKV();
  private readonly keys = new ApiKeyService();
  private readonly url: string;
  private readonly buyer: string;
  private readonly provider: string;

  constructor(buyer: string, provider: string) {
    this.url = acpStageDatabase(process.env.DATABASE_URL ?? "");
    this.checkStorage();
    const whoPays = acpWallet(buyer), whoReceives = acpWallet(provider);
    if (!whoPays || !whoReceives || whoPays === whoReceives) throw state("wallet_configuration");
    this.buyer = whoPays;
    this.provider = whoReceives;
  }

  async reserve(input: { apiKey: string; idempotencyKey: string; operation: string; body: unknown; chainId: number }) {
    this.checkStorage();
    const key = await this.keys.authenticate(input.apiKey);
    if (!key?.ownerId || key.environment !== "live" || !key.scopes.includes("context:write")) throw state("account_required");
    const ownerId = key.ownerId;
    if (!/^[a-z0-9_-]{16,128}$/i.test(input.idempotencyKey) || !acpMainnetNetwork(input.chainId)) throw state("invalid_order");
    const spec = acpOperationSpec(input.operation);
    if (!spec || spec.priceMicros <= 0) throw state("invalid_order");
    const body = JSON.stringify(parseAcpInput(spec.operation, input.body));
    if (Buffer.byteLength(body) > 2 * 1024 * 1024) throw state("invalid_order");
    const id = "acpr_" + digest(JSON.stringify([ownerId, input.idempotencyKey])).slice(0, 32);
    const ref = orderKey(id);
    const order: Order = { id, ownerId, keyId: key.id, operation: spec.operation,
      inputDigest: digest(body), chainId: input.chainId, amountMicros: spec.priceMicros,
      buyer: this.buyer, provider: this.provider, status: "reserved" };
    return this.store.withLock(ref, async (store, tx) => {
      const existing = await store.get<Order>(ref);
      if (existing) {
        if (existing.inputDigest !== order.inputDigest || existing.operation !== order.operation ||
          existing.chainId !== order.chainId || existing.amountMicros !== order.amountMicros ||
          existing.buyer !== order.buyer || existing.provider !== order.provider) throw state("idempotency_conflict");
        return existing;
      }
      if (!tx) throw state("storage_required");
      await changePostgresCreditBalance(tx, ownerId, -order.amountMicros / 1_000_000);
      await store.set(ref, order);
      return order;
    });
  }

  async bindSimulatedJob(id: string, chainId: number, jobId: string) {
    this.checkStorage();
    if (!acpMainnetNetwork(chainId) || acpJobId(jobId) !== jobId) throw state("invalid_job");
    const ref = orderKey(id), job = jobKey(chainId, jobId);
    return this.store.withLocks([ref, job], async store => {
      const order = this.checked(await store.get<Order>(ref));
      if (chainId !== order.chainId) throw state("wrong_job");
      const bound = await store.get<string>(job);
      if (bound === id && order.jobId === jobId) return order;
      if (bound || order.jobId || order.status !== "reserved") throw state("job_conflict");
      const updated: Order = { ...order, jobId, status: "awaiting_result" };
      await store.set(job, id);
      await store.set(ref, updated);
      return updated;
    });
  }

  async releaseUnsent(id: string) {
    this.checkStorage();
    const ref = orderKey(id);
    return this.store.withLock(ref, async (store, tx) => {
      const order = this.checked(await store.get<Order>(ref));
      if (order.status === "released" && !order.jobId) return order;
      if (!tx || order.status !== "reserved" || order.jobId) throw state("outcome_required");
      const updated = { ...order, status: "released" } as const;
      await changePostgresCreditBalance(tx, order.ownerId, order.amountMicros / 1_000_000);
      await store.set(ref, updated);
      return updated;
    });
  }

  async reconcileSimulatedJob(id: string, outcome: SimulatedOutcome) {
    this.checkStorage();
    const ref = orderKey(id);
    return this.store.withLock(ref, async (store, tx) => {
      const order = this.checked(await store.get<Order>(ref));
      const network = acpMainnetNetwork(order.chainId);
      if (!tx || !order.jobId || !network || !["pending", "returned", "delivered"].includes(outcome.status) ||
        outcome.paymentRef !== paymentRef(order.chainId, order.jobId) || outcome.chainId !== order.chainId ||
        outcome.asset !== nativeX402Chains[network].asset || outcome.amountMicros !== order.amountMicros ||
        acpWallet(outcome.buyer) !== order.buyer || acpWallet(outcome.provider) !== order.provider) throw state("wrong_evidence");
      if (outcome.status === "pending") return order;
      const status = outcome.status === "delivered" ? "settled" : "released";
      if (order.status === status) return order;
      if (order.status !== "awaiting_result") throw state("outcome_conflict");
      const amountUsd = order.amountMicros / 1_000_000;
      let debitId: string | undefined;
      if (status === "settled") {
        const debit = await recordHeldPostgresCreditDebit(tx, { type: "debit", ownerId: order.ownerId, apiKeyId: order.keyId,
          amountUsd: -amountUsd, route: "fixture:acp-credit", requestId: order.id, note: "Simulated ACP order delivered" });
        debitId = debit.id;
      } else {
        await changePostgresCreditBalance(tx, order.ownerId, amountUsd);
      }
      const updated: Order = { ...order, status, ...(debitId && { debitId }) };
      await store.set(ref, updated);
      return updated;
    });
  }

  private checked(order: Order | null) {
    if (!order || order.provider !== this.provider || order.buyer !== this.buyer) throw state("order_not_found");
    return order;
  }

  private checkStorage() {
    if (process.env.NODE_ENV !== "test" || acpStageDatabase(process.env.DATABASE_URL ?? "") !== this.url) throw state("fixture_only");
  }
}
