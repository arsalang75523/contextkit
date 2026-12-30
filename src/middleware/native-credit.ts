import { createHash } from "node:crypto";
import type { Context } from "hono";
import { hasDatabaseUrl } from "@/db/client";
import { compileRefundNote } from "@/lib/compile-credit-refunds";
import { log } from "@/lib/logger";
import { NativeCreditExecutionError, NativeCreditExecutionService, type NativeCreditCharge } from "@/services/native-credit-execution";
import { nativeTopUpPath } from "@/services/native-credit-topup-service";
import type { BillableEndpoint } from "@/types/api";
import type { AppBindings } from "@/types/bindings";

export async function replayLegacyCreditOrder(c: Context<AppBindings>) {
  const apiKey = c.get("apiKey"), key = c.req.header("Idempotency-Key");
  if (!apiKey || !key || !/^[A-Za-z0-9_-]{16,128}$/.test(key) || c.env?.CONTEXTKIT_KV || !hasDatabaseUrl()) return null;
  const stored = await new NativeCreditExecutionService(c.env).lookup(
    apiKey.ownerId ?? `api-key:${apiKey.id}`, c.req.path.replace(/^\/api/, ""), key);
  if (!stored) return null;
  if (stored.charge.bodyDigest !== createHash("sha256").update(await c.req.text()).digest("hex")) {
    return nativeCreditError(c, new NativeCreditExecutionError("native_credit_conflict", 409, "That operation ID already belongs to a different request."));
  }
  return stored.result && stored.charge.status !== "reserved" ? creditResponse(stored.charge, stored.result) : replayResponse(c, stored.charge);
}

export function nativeCreditPaymentRequired(endpoint: BillableEndpoint) {
  return async (c: Context<AppBindings>, next: () => Promise<void>) => {
    const apiKey = c.get("apiKey");
    if (!apiKey || (endpoint === "experience-buy" && !apiKey.ownerId)) {
      return c.json({ error: { code: "account_required", message: "Use a ContextKit account-owned API key for this paid operation.", requestId: c.get("requestId") } }, 403);
    }
    const operation = c.get("nativeAccountOperation");
    if (operation && (!apiKey.ownerId || operation.ownerId !== apiKey.ownerId)) {
      return c.json({ error: { code: "account_required", message: "This payment operation belongs to another account.", requestId: c.get("requestId") } }, 403);
    }
    if (!operation && /^xop_[a-f0-9]{32}-\d+$/.test(c.req.header("Idempotency-Key") ?? "")) {
      return nativeCreditError(c, new NativeCreditExecutionError("invalid_idempotency_key", 400, "That idempotency key namespace is reserved."));
    }
    c.header("Cache-Control", "private, no-store");
    const ownerId = apiKey.ownerId ?? `api-key:${apiKey.id}`;
    const service = new NativeCreditExecutionService(c.env);
    const rawBody = await c.req.text();
    let started: Awaited<ReturnType<NativeCreditExecutionService["begin"]>>;
    try {
      started = await service.begin({ ownerId, apiKeyId: apiKey.id, endpoint,
        route: c.req.path.replace(/^\/api/, ""), rawBody, idempotencyKey: operation?.executionKey ?? c.req.header("Idempotency-Key"),
        requiresSavedDraft: endpoint === "skill-compile" && (await c.req.json<{ autoSave?: boolean }>()).autoSave !== false });
    } catch (error) {
      if (error instanceof NativeCreditExecutionError) return nativeCreditError(c, error);
      throw error;
    }
    const { charge } = started;
    c.set("requestId", charge.id);
    c.set("nativeCredit", charge);
    if (!started.created) {
      if (started.result && charge.status !== "reserved") return creditResponse(charge, started.result);
      return replayResponse(c, charge);
    }

    try {
      await next();
    } catch (error) {
      const recovered = await recoverOutcome(c, service, charge, undefined);
      if (recovered) return recovered;
      throw error;
    }
    const recovered = await recoverOutcome(c, service, charge, c.res);
    if (recovered) return recovered;
    const final = c.get("nativeCredit")!;
    for (const [name, value] of paymentHeaders(final)) c.header(name, value);
  };
}

export async function finalizeNativeResult(c: Context<AppBindings>, body: string, status: number) {
  const charge = c.get("nativeCredit");
  if (!charge) return undefined;
  const result = { body, status, contentType: "application/json" };
  const refundNote = charge.endpoint === "skill-compile" ? compileRefundNote(body, Boolean(charge.requiresSavedDraft)) : undefined;
  const final = await new NativeCreditExecutionService(c.env).finish(charge.id, charge.ownerId, result, refundNote);
  c.set("nativeCredit", final);
  c.set("nativeCreditResult", result);
  return final.status === "completed" ? final.amountUsd : 0;
}

async function recoverOutcome(c: Context<AppBindings>, service: NativeCreditExecutionService, original: NativeCreditCharge, response?: Response) {
  let final = c.get("nativeCredit") ?? original;
  const known = c.get("nativeCreditResult");
  try {
    if (final.status === "reserved") {
      const result = response && { status: response.status, body: await response.clone().text(),
        contentType: response.headers.get("content-type") ?? "application/json" };
      // Successful handlers explicitly finalize before emitting their response.
      // An unknown outcome must not be reported as a successful purchase or debit.
      if (response?.ok) {
        if (!result) throw new Error("native_credit_result_missing");
        const note = final.endpoint === "skill-compile" ? compileRefundNote(result.body, Boolean(final.requiresSavedDraft)) : undefined;
        final = await service.finish(original.id, original.ownerId, result, note);
      } else {
        final = await service.finish(original.id, original.ownerId, result, "Native operation did not return a successful result.");
      }
      c.set("nativeCredit", final);
    }
  } catch {
    log("warn", "Native credit outcome is awaiting reconciliation", { requestId: original.id });
    return c.json({ error: { code: "native_credit_pending", message: "The original operation requires reconciliation. Do not submit a second paid request.",
      requestId: original.id }, billingId: original.id }, 409);
  }
  if (!response?.ok && known && final.status !== "reserved") return creditResponse(final, known);
  if (!response?.ok && final.status === "completed") return replayResponse(c, final);
  return undefined;
}

function replayResponse(c: Context<AppBindings>, charge: NativeCreditCharge) {
  for (const [name, value] of paymentHeaders(charge)) c.header(name, value);
  return c.json({ error: { code: charge.status === "reserved" ? "native_credit_pending" : "native_credit_already_processed",
    message: charge.status === "reserved" ? "The original paid operation has not finished. Do not pay again."
      : charge.purchaseId ? "The original purchase is complete. Download it through /api/skills/access without payment."
        : "The original operation is already processed. Do not repeat it without checking its result.", requestId: charge.id },
    billingId: charge.id, status: charge.status, ...(charge.purchaseId && { purchaseId: charge.purchaseId, accessPath: "/api/skills/access" }) }, 409);
}

function creditResponse(charge: NativeCreditCharge, result: { status: number; body: string; contentType: string }) {
  const headers = paymentHeaders(charge);
  headers.set("Content-Type", result.contentType);
  return new Response(result.body, { status: result.status, headers });
}

function paymentHeaders(charge: NativeCreditCharge) {
  const headers = new Headers({ "Cache-Control": "private, no-store", "X-ContextKit-Paid-Via": "native-credit", "X-ContextKit-Billing-Id": charge.id });
  if (charge.status !== "reserved") headers.set("X-ContextKit-Credit-Charged", (charge.status === "completed" ? charge.amountUsd : 0).toFixed(6));
  return headers;
}

export function nativeCreditError(c: Context<AppBindings>, error: NativeCreditExecutionError) {
  c.header("Cache-Control", "private, no-store");
  c.header("X-ContextKit-Paid-Via", "native-credit");
  c.header("X-ContextKit-Credit-Charged", "0");
  return c.json({ error: { code: error.code, message: error.message, requestId: c.get("requestId") },
    ...(error.status === 402 && { funding: { method: "POST", path: `/api${nativeTopUpPath}`, chains: ["base", "robinhood"], amountsUsd: [5, 10] } }) }, error.status);
}
