import { Hono, type Context } from "hono";
import {
  agentTopUpBankrInputSchema, agentTopUpCreateSchema, agentTopUpIdempotencyKeySchema, agentTopUpIdSchema,
  agentTopUpRoute, agentTopUpScope
} from "@/lib/agent-credit-topup";
import { requireApiKey } from "@/middleware/auth";
import { AgentCreditTopUpError, AgentCreditTopUpService } from "@/services/agent-credit-topup-service";
import type { AppBindings } from "@/types/bindings";

export const agentCreditTopUpRoutes = new Hono<AppBindings>();

agentCreditTopUpRoutes.post(agentTopUpRoute, requireApiKey(agentTopUpScope), async (c) => {
  c.header("Cache-Control", "no-store");
  const key = c.get("apiKey");
  if (key?.environment !== "live" || !key.ownerId) return fundingKeyRequired(c);
  const idempotencyKey = agentTopUpIdempotencyKeySchema.safeParse(c.req.header("idempotency-key"));
  const body = agentTopUpCreateSchema.safeParse(await c.req.json().catch(() => null));
  if (!idempotencyKey.success || !body.success) {
    return failure(c, new AgentCreditTopUpError("invalid_top_up_request", 400, "Provide an Idempotency-Key, the paying Base wallet as payer, and amountUsdc of 5 or 10."));
  }
  try {
    const result = await new AgentCreditTopUpService(c.env).create({
      ...body.data, ownerId: key.ownerId, apiKeyId: key.id, idempotencyKey: idempotencyKey.data
    });
    return c.json(result.invoice, result.created ? 201 : 200);
  } catch (error) {
    return failure(c, error);
  }
});

agentCreditTopUpRoutes.get(`${agentTopUpRoute}/:id`, requireApiKey(agentTopUpScope), async (c) => {
  c.header("Cache-Control", "no-store");
  const key = c.get("apiKey");
  if (key?.environment !== "live" || !key.ownerId) return fundingKeyRequired(c);
  const id = agentTopUpIdSchema.safeParse(c.req.param("id"));
  if (!id.success) return failure(c, new AgentCreditTopUpError("top_up_not_found", 404, "Top-up invoice not found."));
  try {
    const invoice = await new AgentCreditTopUpService(c.env).status(key.ownerId, id.data);
    if (invoice.status === "pending") c.header("Retry-After", "30");
    return c.json(invoice);
  } catch (error) {
    return failure(c, error);
  }
});

agentCreditTopUpRoutes.post("/internal/credits/top-ups/bankr", async (c) => {
  c.header("Cache-Control", "no-store");
  const service = new AgentCreditTopUpService(c.env);
  try {
    service.verifyBankrCallback(c.req.header("authorization"));
    const body = agentTopUpBankrInputSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return failure(c, new AgentCreditTopUpError("invalid_bankr_payment_proof", 422, "A Bankr payer and original payment signature are required."));
    return c.json(await service.acceptBankrPayment(body.data), 202);
  } catch (error) {
    return failure(c, error);
  }
});

function fundingKeyRequired(c: Context<AppBindings>) {
  return failure(c, new AgentCreditTopUpError("funding_account_required", 403, "An account-owned live funding key is required."));
}

function failure(c: Context<AppBindings>, error: unknown) {
  if (!(error instanceof AgentCreditTopUpError)) throw error;
  return c.json({ error: { code: error.code, message: error.message, requestId: c.get("requestId") } }, error.status);
}
