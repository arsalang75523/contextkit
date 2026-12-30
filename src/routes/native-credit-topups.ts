import { Hono, type Context } from "hono";
import { z } from "zod";
import { agentTopUpIdempotencyKeySchema, agentTopUpScope, agentTopUpWalletSchema } from "@/lib/agent-credit-topup";
import { requireApiKey } from "@/middleware/auth";
import { NativeCreditTopUpService, NativeTopUpError, nativeTopUpPath } from "@/services/native-credit-topup-service";
import type { AppBindings } from "@/types/bindings";

export const nativeCreditTopUpRoutes = new Hono<AppBindings>();
const createSchema = z.object({ payer: agentTopUpWalletSchema, chain: z.enum(["base", "robinhood"]),
  amountUsd: z.union([z.literal(5), z.literal(10)]) }).strict();

nativeCreditTopUpRoutes.post(nativeTopUpPath, requireApiKey(agentTopUpScope), async c => {
  c.header("Cache-Control", "no-store");
  const key = fundingKey(c);
  if (!key) return fundingRequired(c);
  const idempotency = agentTopUpIdempotencyKeySchema.safeParse(c.req.header("Idempotency-Key"));
  const body = createSchema.safeParse(await c.req.json().catch(() => null));
  if (!idempotency.success || !body.success) return failure(c, new NativeTopUpError("invalid_native_top_up_request", 400, "Provide an Idempotency-Key, chain, payer, and amountUsd of 5 or 10."));
  try {
    const result = await new NativeCreditTopUpService(c.env).create({ ...body.data, ownerId: key.ownerId, apiKeyId: key.id, idempotencyKey: idempotency.data });
    return c.json(result.invoice, result.created ? 201 : 200);
  } catch (error) { return failure(c, error); }
});

nativeCreditTopUpRoutes.get(`${nativeTopUpPath}/:id`, requireApiKey(agentTopUpScope), async c => {
  c.header("Cache-Control", "no-store");
  const key = fundingKey(c);
  if (!key) return fundingRequired(c);
  try {
    const invoice = await new NativeCreditTopUpService(c.env).status(key.ownerId, c.req.param("id"));
    if (invoice.status === "pending") c.header("Retry-After", "30");
    return c.json(invoice);
  } catch (error) { return failure(c, error); }
});

nativeCreditTopUpRoutes.post(`${nativeTopUpPath}/:id/pay`, requireApiKey(agentTopUpScope), async c => {
  c.header("Cache-Control", "no-store");
  const key = fundingKey(c);
  if (!key) return fundingRequired(c);
  const service = new NativeCreditTopUpService(c.env);
  const id = c.req.param("id");
  try {
    const proof = c.req.header("Payment-Signature");
    if (c.req.header("X-Payment") || c.req.header("X402-Payment")) {
      return failure(c, new NativeTopUpError("invalid_native_payment_proof", 422, "Use the native x402 v2 Payment-Signature header only."));
    }
    if (!proof) {
      const quote = await service.quote(key.ownerId, id);
      c.header("Payment-Required", Buffer.from(JSON.stringify(quote)).toString("base64"));
      return c.json(quote, 402);
    }
    const invoice = await service.pay(key.ownerId, id, proof);
    if (invoice.status === "pending") c.header("Retry-After", "30");
    return c.json(invoice, invoice.status === "credited" ? 200 : 202);
  } catch (error) { return failure(c, error); }
});

function fundingKey(c: Context<AppBindings>) {
  const apiKey = c.get("apiKey");
  return apiKey?.environment === "live" && apiKey.ownerId ? { id: apiKey.id, ownerId: apiKey.ownerId } : undefined;
}

function fundingRequired(c: Context<AppBindings>) {
  return failure(c, new NativeTopUpError("funding_account_required", 403, "An account-owned live funding key is required."));
}

function failure(c: Context<AppBindings>, error: unknown) {
  if (!(error instanceof NativeTopUpError)) throw error;
  return c.json({ error: { code: error.code, message: error.message, requestId: c.get("requestId") } }, error.status);
}
