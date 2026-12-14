import type { ErrorHandler } from "hono";
import { HTTPException } from "hono/http-exception";
import { ZodError } from "zod";
import { log } from "@/lib/logger";
import { BankrLlmGatewayError, BankrLlmTimeoutError } from "@/lib/bankr-llm";
import { BankrLlmOutputError } from "@/lib/bankr-response";
import { SkillBundleValidationError } from "@/services/skill-bundle-service";
import { PurchaseSettlementPending } from "@/services/skill-sale-settlement";
import type { AppBindings } from "@/types/bindings";
import { skillPublishingProgress } from "@/content/skill-publishing";

export const errorHandler: ErrorHandler<AppBindings> = (error, c) => {
  const requestId = c.get("requestId") ?? "unknown";
  if (error instanceof PurchaseSettlementPending) {
    c.header("Cache-Control", "no-store");
    return c.json({
      error: {
        code: error.message, requestId,
        message: "This purchase is awaiting settlement. Retry /api/skills/access without payment; do not buy or clone again."
      },
      purchaseId: error.purchaseId, settlement: "pending", accessPath: "/api/skills/access"
    }, 409);
  }
  if (error instanceof SkillBundleValidationError) {
    log("warn", "Skill bundle rejected", { requestId, status: 422, findingCount: error.validation.findings.length });
    return c.json({
      stored: false,
      validation: error.validation,
      ...skillPublishingProgress("validate", "blocked", error.bankrHosted
        ? "Fix validation.findings on the same Bankr-hosted draft. Keep its publishToken private. Check the quote before another hosted validation; do not recompile for file-only errors."
        : "Fix validation.findings and validate the corrected files on the same draft for free. Do not recompile for bundle-only errors.", error.checkpoint),
      error: { code: "skill_bundle_invalid", message: error.message, requestId }
    }, 422);
  }
  if (error instanceof BankrLlmOutputError || error instanceof BankrLlmTimeoutError) {
    const timedOut = error instanceof BankrLlmTimeoutError;
    const status = timedOut ? 504 : 502;
    const reason = timedOut ? "inference_deadline" : error.reason;
    log("error", "Bankr inference failed", { requestId, status, reason });
    return c.json({
      error: { code: timedOut ? "llm_timeout" : "llm_invalid_response", message: error.message, requestId, reason }
    }, status);
  }
  if (error instanceof BankrLlmGatewayError && error.upstreamStatus === 402) {
    log("error", "Bankr LLM Gateway rejected model usage", {
      requestId,
      upstreamStatus: error.upstreamStatus,
      upstreamType: error.upstreamType,
      upstreamCode: error.upstreamCode
    });
    // A client cannot fix an upstream inference credit failure by paying another x402 challenge.
    return c.json({
      error: {
        code: "llm_credits_unavailable",
        message: "The model gateway could not reserve enough credits or reached its spend limit. Retrying payment will not resolve this.",
        requestId
      }
    }, 503);
  }
  const status = error instanceof ZodError ? 400 : error instanceof HTTPException ? error.status : 500;
  const code = error instanceof ZodError ? "validation_failed" : error instanceof HTTPException ? "request_failed" : "internal_error";

  log(status >= 500 ? "error" : "warn", "Request failed", {
    requestId,
    status,
    error: error.message
  });

  return c.json(
    {
      error: {
        code,
        message: status >= 500 ? "ContextKit could not complete the request." : error.message,
        requestId,
        details: error instanceof ZodError ? error.flatten() : undefined
      }
    },
    status
  );
};
