import type { Context } from "hono";
import { requireApiKey } from "@/middleware/auth";
import { nativeCreditPaymentRequired } from "@/middleware/native-credit";
import { acpApiCheckout, acpRequested, acpRequired } from "@/routes/virtuals-acp";
import { NativeOperationError, NativeX402OperationService, operationStatus, type NativeOperationIdentity } from "@/services/native-x402-operation";
import { conversationRequestSchema, experienceSearchSchema, type BillableEndpoint } from "@/types/api";
import type { AppBindings } from "@/types/bindings";

export function nativeDirectRequested(c: Context<AppBindings>) {
  return Boolean(c.req.header("Payment-Signature") || c.req.header("X-ContextKit-Operation-Token") || c.req.header("X-ContextKit-Payment-Mode") === "x402");
}

export function nativeDirectEnabled(env: Record<string, unknown> = {}) {
  return String(env.CONTEXTKIT_NATIVE_DIRECT_X402_ENABLED ?? process.env.CONTEXTKIT_NATIVE_DIRECT_X402_ENABLED) === "true";
}

// Core/Search may be anonymous. A supplied bearer key is always authenticated by
// the existing auth middleware, and Marketplace requests never manufacture a key.
export function nativeDirectPaymentRequired(endpoint: BillableEndpoint) {
  return async (c: Context<AppBindings>, next: () => Promise<void>) => {
    if (c.req.header("authorization") && !c.get("apiKey")) {
      return requireApiKey("context:write")(c, async () => {
        const response = await runNativeDirect(c, next, endpoint);
        if (response instanceof Response) c.res = response;
      });
    }
    return runNativeDirect(c, next, endpoint);
  };
}

async function runNativeDirect(c: Context<AppBindings>, next: () => Promise<void>, endpoint: BillableEndpoint) {
  if (acpRequested(c) || (acpRequired(c.env) && !c.req.header("X-ContextKit-Operation-Token"))) return acpApiCheckout(c);
  c.header("Cache-Control", "private, no-store");
  const service = new NativeX402OperationService(c.env);
  try {
    const identity = operationIdentity(c);
    const rawBody = await c.req.text();
    if (!identity || c.req.path.startsWith("/api/x402/")) {
      const schema = endpoint === "experience-search" ? experienceSearchSchema : conversationRequestSchema;
      let body: unknown;
      try { body = JSON.parse(rawBody); } catch { return invalidInput(c); }
      if (!schema.safeParse(body).success) return invalidInput(c);
    }
    const input = { identity, endpoint, route: c.req.path, rawBody };
    const proof = c.req.header("Payment-Signature"), token = c.req.header("X-ContextKit-Operation-Token");
    if (c.req.header("X-Payment") || c.req.header("X402-Payment") || (proof && token)) return invalidInput(c);
    if (!token && !proof) {
      const quote = service.quote(input);
      c.header("Payment-Required", Buffer.from(JSON.stringify(quote)).toString("base64"));
      return c.json(quote, 402);
    }
    if (proof) {
      const accepted = await service.accept(input, proof);
      const status = operationStatus(accepted.operation);
      operationHeaders(c, status, accepted.token);
      c.header("Retry-After", "30");
      return c.json({ ...status, resumeToken: accepted.token, message: "Check the original operation and resume it with the token. Do not make another payment." }, 202);
    }
    const resumed = await service.resume(input, token!);
    const status = operationStatus(resumed.operation);
    operationHeaders(c, status, token);
    if (!resumed.execute) {
      if ("result" in resumed && resumed.result) return resultResponse(c, resumed.result);
      if (status.status === "completed" || status.status === "credited" || status.status === "needs_review" || status.status === "expired") {
        return c.json({ ...status, message: status.purchaseId ? "Purchase complete. Use /api/skills/access without payment."
          : status.status === "credited" ? "The paid amount is already in your ContextKit credit ledger; do not pay again."
            : "Check the original operation before any further payment." }, 409);
      }
      c.header("Retry-After", "30");
      return c.json({ ...status, message: "The original payment or execution is in progress. Do not pay again." }, 202);
    }

    const operation = resumed.operation;
    if (identity) {
      // This value supplies only a server-generated idempotency key. The actual
      // credit middleware still requires and charges the authenticated owner.
      if (operation.ownerId !== identity.ownerId || !operation.executionKey || c.get("apiKey")?.ownerId !== identity.ownerId) {
        throw new NativeOperationError("account_required", 403, "Payment operation belongs to another account.");
      }
      c.set("nativeAccountOperation", { ownerId: identity.ownerId, executionKey: operation.executionKey });
      const response = await nativeCreditPaymentRequired(endpoint)(c, next);
      if (response instanceof Response) c.res = response;
      const final = await service.finishAccount(operation, identity, !c.res.ok);
      operationHeaders(c, operationStatus(final), token);
      return;
    }

    // Anonymous payment entitles the holder of the private, server-issued token
    // to Core/Search only. No account identity is set and no credit is granted.
    if (operation.ownerId !== null || !operation.txHash) throw new NativeOperationError("native_x402_pending", 409, "No confirmed payment is available.");
    c.set("nativeAnonymousOperation", true);
    c.set("payment", { route: c.req.path, amountUsd: operation.amountUsd, paymentId: operation.id, payer: operation.authorization.payer });
    await next();
    const known = c.get("nativeAnonymousResult");
    const response = known ?? { status: c.res.status, body: await c.res.clone().text(), contentType: c.res.headers.get("content-type") ?? "application/json" };
    const final = await service.finishAnonymous(operation, response);
    operationHeaders(c, operationStatus(final), token);
    return resultResponse(c, response);
  } catch (error) {
    if (error instanceof NativeOperationError) return c.json({ error: { code: error.code, message: error.message, requestId: c.get("requestId") } }, error.status);
    throw error;
  }
}

export function operationIdentity(c: Context<AppBindings>): NativeOperationIdentity {
  const key = c.get("apiKey");
  if (!key) return null;
  if (key.environment !== "live" || !key.ownerId) throw new NativeOperationError("account_required", 403, "Use a live account-owned API key for x402 account execution.");
  return { ownerId: key.ownerId, apiKeyId: key.id };
}

export function operationHeaders(c: Context<AppBindings>, status: ReturnType<typeof operationStatus>, token?: string) {
  c.header("Cache-Control", "private, no-store");
  c.header("X-ContextKit-Operation-Id", status.id);
  c.header("X-ContextKit-Operation-Status", status.status);
  if (token) c.header("X-ContextKit-Operation-Token", token);
  if (status.transactionHash) c.header("Payment-Response", Buffer.from(JSON.stringify({ success: true, transaction: status.transactionHash, network: status.network, payer: status.payer })).toString("base64"));
}

function resultResponse(c: Context<AppBindings>, result: { status: number; body: string; contentType: string }) {
  const headers = new Headers(c.res.headers);
  headers.delete("Content-Length");
  headers.delete("Content-Encoding");
  headers.set("Content-Type", result.contentType);
  headers.set("Cache-Control", "private, no-store");
  return new Response(result.body, { status: result.status, headers });
}

function invalidInput(c: Context<AppBindings>) {
  return c.json({ error: { code: "invalid_native_x402_request", message: "Use a valid JSON operation and one x402 payment or resume header.", requestId: c.get("requestId") } }, 400);
}
