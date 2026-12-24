import type { ErrorHandler } from "hono";
import { HTTPException } from "hono/http-exception";
import { ZodError } from "zod";
import { log } from "@/lib/logger";
import { LlmConfigurationError } from "@/lib/compute-config";
import { LlmGatewayError, LlmTimeoutError } from "@/lib/llm-client";
import { LlmOutputError } from "@/lib/llm-response";
import { SkillBundleValidationError } from "@/services/skill-bundle-service";
import { PurchaseSettlementPending } from "@/services/skill-sale-settlement";
import type { AppBindings } from "@/types/bindings";
import { skillPublishingProgress } from "@/content/skill-publishing";
import { NativeCreditExecutionError } from "@/services/native-credit-execution";
import { nativeCreditError } from "@/middleware/native-credit";

export const errorHandler: ErrorHandler<AppBindings> = (error, c) => {
  if (error instanceof NativeCreditExecutionError) return nativeCreditError(c, error);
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
        ? "Fix validation.findings locally and keep the historical draft and its publishToken private. Use the current Skill guide to publish from your account."
        : "Fix validation.findings and validate the corrected files on the same draft for free. Do not recompile for bundle-only errors.", error.checkpoint),
      error: { code: "skill_bundle_invalid", message: error.message, requestId }
    }, 422);
  }
  if (error instanceof LlmOutputError || error instanceof LlmTimeoutError) {
    const timedOut = error instanceof LlmTimeoutError;
    const status = timedOut ? 504 : 502;
    const reason = timedOut ? "inference_deadline" : error.reason;
    log("error", "Model inference failed", { requestId, status, reason });
    return c.json({
      error: { code: timedOut ? "llm_timeout" : "llm_invalid_response", message: error.message, requestId, reason }
    }, status);
  }
  if (error instanceof LlmConfigurationError) {
    return c.json({ error: { code: "llm_not_configured", message: "Inference is not configured on this deployment.", requestId } }, 503);
  }
  if (error instanceof LlmGatewayError) {
    log("error", "Model gateway rejected model usage", {
      requestId,
      provider: error.provider,
      upstreamStatus: error.upstreamStatus,
      upstreamType: error.upstreamType,
      upstreamCode: error.upstreamCode
    });
    const depleted = error.upstreamStatus === 402;
    return c.json({
      error: {
        code: depleted ? "llm_credits_unavailable" : "llm_gateway_unavailable",
        message: depleted ? "The model gateway could not reserve inference credits. Do not pay for the request again."
          : "The inference provider could not complete the request. Check the provider's availability and configuration.",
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
