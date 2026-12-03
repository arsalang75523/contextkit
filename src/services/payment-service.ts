import { AppKV } from "@/storage/app-kv";
import type { AppBindings } from "@/types/bindings";

export const directX402DisabledError = "direct_x402_disabled";

export type PaymentVerificationResult = {
  ok: boolean;
  paymentId?: string;
  payer?: string;
  facilitatorResponse?: unknown;
  error?: string;
};

export class PaymentService {
  private readonly kv: AppKV;

  constructor(env: AppBindings["Bindings"] = {}) {
    this.kv = new AppKV(env.CONTEXTKIT_KV);
  }

  paymentRequirements(resource: string, amountUsd: number): never[] {
    void resource;
    void amountUsd;
    // Do not advertise payable requirements for an endpoint that cannot settle.
    return [];
  }

  async verify(paymentHeader: string, resource: string, amountUsd: number): Promise<PaymentVerificationResult> {
    void paymentHeader;
    void resource;
    void amountUsd;
    // Verification alone is not settlement. AppKV cannot atomically claim a
    // payment across workers, so legacy direct acceptance must stay disabled.
    return { ok: false, error: directX402DisabledError };
  }

  async recordPayment(input: {
    paymentId: string;
    route: string;
    amountUsd: number;
    requestId: string;
    payer?: string;
    apiKeyId?: string;
    ownerId?: string;
    facilitatorResponse?: unknown;
  }) {
    const event = {
      ...input,
      receivedAt: new Date().toISOString(),
      verification: "verified"
    };
    await Promise.all([
      this.kv.set(`payment:${input.paymentId}`, event),
      this.kv.set(`payment-index:${input.paymentId}`, { id: input.paymentId }),
      this.kv.increment("analytics:payment-count"),
      this.kv.set("analytics:payment-total", Number((((await this.kv.get<number>("analytics:payment-total")) ?? 0) + input.amountUsd).toFixed(6)))
    ]);
  }

  async listPayments(ownerId?: string) {
    const index = await this.kv.getMany<{ id: string }>("payment-index:");
    const payments = await Promise.all(index.map((item) => this.kv.get(`payment:${item.id}`)));
    return payments.filter((payment): payment is Record<string, unknown> => {
      if (!payment || typeof payment !== "object") return false;
      const record = payment as Record<string, unknown>;
      return !ownerId || record.ownerId === ownerId;
    });
  }
}
