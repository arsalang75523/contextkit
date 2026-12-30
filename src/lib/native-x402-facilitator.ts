import type { ParsedNativePayment } from "@/lib/native-x402";

const address = /^0x[a-f0-9]{40}$/i;
const hash = /^0x[a-f0-9]{64}$/i;

export class NativeFacilitator {
  private readonly url: string;

  constructor(url: string, private readonly fetcher = fetch) {
    const endpoint = new URL(url);
    if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
      throw new Error("invalid_native_facilitator_url");
    }
    this.url = endpoint.href.replace(/\/$/, "");
  }

  async verify(input: ParsedNativePayment) {
    const { body, ok } = await this.send("verify", input);
    if (!ok && typeof body.isValid !== "boolean") throw new Error("native_facilitator_unavailable");
    return body.isValid === true && ok && typeof body.payer === "string" && address.test(body.payer) &&
      body.payer.toLowerCase() === input.authorization.payer;
  }

  // A facilitator result is only a lookup hint. The caller must independently
  // confirm the transaction and never retry an ambiguous settlement request.
  async settle(input: ParsedNativePayment) {
    const { body } = await this.send("settle", input);
    if (body.network !== input.requirement.network || typeof body.transaction !== "string" || !hash.test(body.transaction)) return null;
    return body.transaction.toLowerCase();
  }

  private async send(action: "verify" | "settle", input: ParsedNativePayment) {
    const response = await this.fetcher(`${this.url}/${action}`, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(action === "settle" ? 30_000 : 8_000),
      headers: { "Content-Type": "application/json" }, body: JSON.stringify({ x402Version: 2,
        paymentPayload: input.payment, paymentRequirements: input.requirement })
    });
    const body: unknown = await response.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("native_facilitator_unavailable");
    return { ok: response.ok, body: body as Record<string, unknown> };
  }
}
