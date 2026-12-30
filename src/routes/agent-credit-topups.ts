import { Hono, type Context } from "hono";
import {
  agentTopUpIdSchema,
  agentTopUpRoute, agentTopUpScope
} from "@/lib/agent-credit-topup";
import { requireApiKey } from "@/middleware/auth";
import { AgentCreditTopUpError, AgentCreditTopUpService } from "@/services/agent-credit-topup-service";
import { nativeTopUpPath } from "@/services/native-credit-topup-service";
import type { AppBindings } from "@/types/bindings";

export const agentCreditTopUpRoutes = new Hono<AppBindings>();

agentCreditTopUpRoutes.post(agentTopUpRoute, requireApiKey(agentTopUpScope), (c) => {
  c.header("Cache-Control", "no-store");
  return c.json({ error: { code: "credit_invoice_route_retired", message: "Create new invoices on the native funding route.", requestId: c.get("requestId") },
    funding: { method: "POST", path: `/api${nativeTopUpPath}`, chains: ["base", "robinhood"], amountsUsd: [5, 10] } }, 410);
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

function fundingKeyRequired(c: Context<AppBindings>) {
  return failure(c, new AgentCreditTopUpError("funding_account_required", 403, "An account-owned live funding key is required."));
}

function failure(c: Context<AppBindings>, error: unknown) {
  if (!(error instanceof AgentCreditTopUpError)) throw error;
  return c.json({ error: { code: error.code, message: error.message, requestId: c.get("requestId") } }, error.status);
}
