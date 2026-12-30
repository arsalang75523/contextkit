import { Hono } from "hono";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { zValidator } from "@hono/zod-validator";
import {
  contextUploadSchema,
  conversationRequestSchema,
  experienceBuySchema,
  experienceConsiderSchema,
  experiencePublishSchema,
  experienceSaveSchema,
  experienceSearchSchema,
  skillAccessSchema,
  skillBundlePushSchema,
  skillEvidenceRepairSchema,
  skillReviewRequestSchema,
  skillReviewStatusSchema,
  skillReviewTargetSchema
} from "@/types/api";
import { sanitizeMessages } from "@/utils/sanitize";
import { estimateTokens } from "@/utils/tokens";
import { ContextService } from "@/services/context-service";
import { ExperienceService } from "@/services/experience-service";
import { AnalyticsService } from "@/services/analytics-service";
import { ApiKeyService } from "@/services/api-key-service";
import { CreditService } from "@/services/credit-service";
import { SkillReviewService } from "@/services/skill-review-service";
import { AppKV } from "@/storage/app-kv";
import { requireApiKey } from "@/middleware/auth";
import { apiKeyRateLimit } from "@/middleware/rate-limit";
import { dispatchWebhook } from "@/webhooks/dispatcher";
import { createId } from "@/utils/id";
import { endpointPricing } from "@/lib/pricing";
import { paymentProvider } from "@/lib/payment-provider";
import { finalizeNativeResult, nativeCreditPaymentRequired, replayLegacyCreditOrder } from "@/middleware/native-credit";
import { acpApiCheckout, acpRequested, acpRequired } from "@/routes/virtuals-acp";
import { NativeCreditExecutionError } from "@/services/native-credit-execution";
import { nativeDirectEnabled, nativeDirectPaymentRequired, nativeDirectRequested } from "@/middleware/native-x402-operation";
import { log } from "@/lib/logger";
import { declaredSkillModel, isPrivateAutoCapture, skillModelInputHint, type SkillModelInput } from "@/lib/skill-attribution";
import { hasDatabaseUrl } from "@/db/client";
import type { AppBindings } from "@/types/bindings";
import type {
  CompressContextResponse,
  ExperienceBuyInput,
  ExperienceConsiderInput,
  ExperiencePublishInput,
  ExperienceSaveInput,
  SkillBundlePushInput,
  ContextEndpoint,
  ConversationMessage,
  ConversationRequest,
  ConversationRequestInput,
  HandoffResponse,
  MemoryEnrichmentResponse,
  ProfileResponse,
  SummarizeResponse
} from "@/types/api";

export const contextRoutes = new Hono<AppBindings>();

function hostedEvidenceRepairToken(c: Context<AppBindings>) {
  return /^Bearer (pub_[a-f0-9]{24})$/.exec(c.req.header("authorization") ?? "")?.[1];
}

const requireEvidenceRepairAccount = requireApiKey("context:write");

function invalidModel(c: Context<AppBindings>, message = skillModelInputHint) {
  return c.json({ error: { code: "invalid_skill_model", message, requestId: c.get("requestId") } }, 400);
}

function modelInput(input: SkillModelInput) {
  try { return { model: declaredSkillModel(input), invalid: false }; }
  catch { return { model: undefined, invalid: true }; }
}

const validateSkillCompile = zValidator("json", experienceConsiderSchema, (result, c: Context<AppBindings>) => {
  if (!result.success && result.error.issues.some(({ path }) => ["llmModel", "creator"].includes(String(path[0])))) return invalidModel(c);
  if (result.success) {
    const { model, invalid } = modelInput(result.data);
    if (invalid || (result.data.autoSave && !model && !isPrivateAutoCapture(result.data.metadata))) {
      return invalidModel(c, skillModelInputHint + " Include llmModel when compiling a new skill; no credits have been charged.");
    }
  }
});

const validateExperiencePublish = zValidator("json", experiencePublishSchema, async (result, c: Context<AppBindings>) => {
  if (!result.success && result.error.issues.some(({ path }) => ["llmModel", "creator"].includes(String(path[0])))) {
    return invalidModel(c);
  }
  if (result.success) {
    try {
      await new ExperienceService(c.env ?? {}).preflightPublishModel(result.data, accountOwnerId(c) ?? "bankr-hosted");
    } catch (error) {
      if (error instanceof Error && ["skill_model_required", "skill_creator_required", "skill_model_conflict"].includes(error.message)) return invalidModel(c, "Use the actual LLM model for this draft. " + skillModelInputHint);
      if (error instanceof Error && ["skill_model_immutable", "skill_creator_immutable"].includes(error.message)) {
        return c.json({ error: { code: error.message, message: "The LLM model is already recorded on this draft or version; reuse it unchanged.", requestId: c.get("requestId") } }, 409);
      }
      await runExperienceWrite(async () => { throw error; });
    }
  }
});

type CachedResults = Record<string, unknown>;
type ResolvedConversationRequest = ConversationRequest & { messages: ConversationMessage[]; cachedResults?: CachedResults };
type StoredContext = {
  messages: ConversationMessage[];
  metadata?: Record<string, unknown>;
  results?: CachedResults;
  createdAt: string;
  expiresAt: string;
};

contextRoutes.post("/context/upload-text", async (c) => {
  const text = (await c.req.text()).trim();
  if (!text) {
    throw new HTTPException(422, { message: "Text body is required." });
  }

  parseContextEndpoint(c.req.query("endpoint") ?? "summarize");
  parseSummaryMode(c.req.query("mode"));
  return createUploadedContext(c, {
    messages: [{ role: "user", content: text }],
    ttlSeconds: 3600
  });
});

contextRoutes.post("/context/upload", zValidator("json", contextUploadSchema), async (c) => {
  return createUploadedContext(c, c.req.valid("json"));
});

async function createUploadedContext(
  c: Context<AppBindings>,
  body: {
    messages: ConversationMessage[];
    metadata?: Record<string, unknown>;
    precompute?: {
      endpoint: ContextEndpoint;
      mode?: ConversationRequestInput["mode"];
    };
    ttlSeconds: number;
  }
) {
  const contextId = createId("ctx");
  const ttlSeconds = body.ttlSeconds;
  const createdAt = new Date();
  const expiresAt = new Date(createdAt.getTime() + ttlSeconds * 1000);
  const messages = sanitizeMessages(body.messages);

  await new AppKV(c.env?.CONTEXTKIT_KV).set(
    `context:${contextId}`,
    {
      messages,
      metadata: body.metadata,
      createdAt: createdAt.toISOString(),
      expiresAt: expiresAt.toISOString()
    } satisfies StoredContext,
    ttlSeconds
  );

  return c.json(
    {
      contextId,
      expiresAt: expiresAt.toISOString(),
      messageCount: messages.length,
      inputTokens: estimateTokens(messages),
      precomputed: null,
      message: "Upload stores input only. Submit contextId to a paid generation endpoint; precompute and endpoint/mode upload hints do not run generation."
    },
    201
  );
}

contextRoutes.post("/summarize", requireApiKey("context:write"), apiKeyRateLimit(), zValidator("json", conversationRequestSchema), apiCreditOrX402PaymentRequired("summarize"), async (c) => {
  const request = await resolveConversationRequest(c, c.req.valid("json"));
  const service = new ContextService({ env: c.env ?? {}, requestId: c.get("requestId") });
  const result = cachedSummaryResult(request) ?? await service.summarize(request);
  await complete(c, "/summarize", request, JSON.stringify(result), c.get("payment")?.paymentId);
  await service.emitCompleted(request, "summarization.completed", result);
  return c.json(result);
});

contextRoutes.post(
  "/compress-context",
  requireApiKey("context:write"),
  apiKeyRateLimit(),
  zValidator("json", conversationRequestSchema),
  apiCreditOrX402PaymentRequired("compress-context"),
  async (c) => {
    const request = await resolveConversationRequest(c, c.req.valid("json"));
    const service = new ContextService({ env: c.env ?? {}, requestId: c.get("requestId") });
    const result = cachedResult<CompressContextResponse>(request, "compress-context") ?? await service.compress(request);
    await complete(c, "/compress-context", request, JSON.stringify(result), c.get("payment")?.paymentId);
    await service.emitCompleted(request, "context.compressed", result);
    return c.json(result);
  }
);

contextRoutes.post("/handoff", requireApiKey("context:write"), apiKeyRateLimit(), zValidator("json", conversationRequestSchema), apiCreditOrX402PaymentRequired("handoff"), async (c) => {
  const request = await resolveConversationRequest(c, c.req.valid("json"));
  const service = new ContextService({ env: c.env ?? {}, requestId: c.get("requestId") });
  const result = cachedResult<HandoffResponse>(request, "handoff") ?? await service.handoff(request);
  await complete(c, "/handoff", request, JSON.stringify(result), c.get("payment")?.paymentId);
  await service.emitCompleted(request, "handoff.generated", result);
  return c.json(result);
});

contextRoutes.post(
  "/extract-profile",
  requireApiKey("context:write"),
  apiKeyRateLimit(),
  zValidator("json", conversationRequestSchema),
  apiCreditOrX402PaymentRequired("extract-profile"),
  async (c) => {
    const request = await resolveConversationRequest(c, c.req.valid("json"));
    const service = new ContextService({ env: c.env ?? {}, requestId: c.get("requestId") });
    const { result, eventType } = await runProfileMode(service, request);
    await complete(c, "/extract-profile", request, JSON.stringify(result), c.get("payment")?.paymentId);
    if (eventType) await service.emitCompleted(request, eventType, result);
    return c.json(result);
  }
);

contextRoutes.post("/memory-enrichment", requireApiKey("context:write"), apiKeyRateLimit(), zValidator("json", conversationRequestSchema), apiCreditOrX402PaymentRequired("memory-enrichment"), async (c) => {
  const request = await resolveConversationRequest(c, c.req.valid("json"));
  const service = new ContextService({ env: c.env ?? {}, requestId: c.get("requestId") });
  const result = cachedResult<MemoryEnrichmentResponse>(request, "memory-enrichment") ?? await service.memoryEnrichment(request);
  await complete(c, "/memory-enrichment", request, JSON.stringify(result), c.get("payment")?.paymentId);
  return c.json(result);
});

contextRoutes.post(
  "/experience/save",
  requireApiKey("context:write"),
  apiKeyRateLimit(),
  zValidator("json", experienceSaveSchema),
  apiCreditOrX402PaymentRequired("experience-save"),
  async (c) => {
    const body = c.req.valid("json");
    const context = await resolveExperienceContext(c, body);
    const result = await runExperienceWrite(() => new ExperienceService(c.env ?? {}).save(body, context));
    await completeOperation(c, "/experience/save", body, JSON.stringify(result), c.get("payment")?.paymentId, 201);
    return c.json(result, 201);
  }
);

contextRoutes.post(
  "/experience/consider",
  requireApiKey("context:write"),
  apiKeyRateLimit(),
  zValidator("json", experienceConsiderSchema),
  apiCreditOrX402PaymentRequired("skill-compile"),
  async (c) => {
    const body = c.req.valid("json");
    const context = await resolveExperienceConsiderContext(c, body);
    const result = await runExperienceWrite(() => new ExperienceService(c.env ?? {}).consider(body, context));
    await completeOperation(c, "/experience/consider", body, JSON.stringify(result), c.get("payment")?.paymentId);
    return c.json(result);
  }
);

contextRoutes.post(
  "/experience/publish",
  requireApiKey("context:write"),
  apiKeyRateLimit(),
  validateExperiencePublish,
  apiCreditOrX402PaymentRequired("experience-publish"),
  async (c) => {
    const body = c.req.valid("json");
    const context = await resolveExperienceContext(c, body);
    const result = await runExperienceWrite(() => new ExperienceService(c.env ?? {}).publish(body, context));
    await completeOperation(c, "/experience/publish", body, JSON.stringify(result), c.get("payment")?.paymentId, 201);
    return c.json(result, 201);
  }
);

contextRoutes.post(
  "/experience/search",
  requireApiKey("context:write"),
  apiKeyRateLimit(),
  zValidator("json", experienceSearchSchema),
  apiCreditOrX402PaymentRequired("experience-search"),
  async (c) => {
    const body = c.req.valid("json");
    const result = await new ExperienceService(c.env ?? {}).search(body, accountOwnerId(c));
    await completeOperation(c, "/experience/search", body, JSON.stringify(result), c.get("payment")?.paymentId);
    return c.json(result);
  }
);

contextRoutes.post(
  "/experience/buy",
  requireApiKey("context:write"),
  apiKeyRateLimit(),
  zValidator("json", experienceBuySchema),
  purchasePreflight(),
  apiCreditOrX402PaymentRequired("experience-buy"),
  async (c) => {
    const body = c.req.valid("json");
    const result = await runExperienceBuy(c, body);
    await completeOperation(c, "/experience/buy", body, JSON.stringify(result), c.get("payment")?.paymentId);
    return c.json(result);
  }
);

// Verified Skill Registry aliases. Legacy /experience/* paths remain stable for
// deployed MCP and HTTP clients while new integrations use skill terms.
contextRoutes.post(
  "/skills/compile",
  requireApiKey("context:write"),
  apiKeyRateLimit(),
  validateSkillCompile,
  apiCreditOrX402PaymentRequired("skill-compile"),
  async (c) => {
    const body = c.req.valid("json");
    const context = await resolveExperienceConsiderContext(c, body);
    const result = await runExperienceWrite(() => new ExperienceService(c.env ?? {}).consider(body, context));
    await completeOperation(c, "/skills/compile", body, JSON.stringify(result), c.get("payment")?.paymentId);
    return c.json(result);
  }
);

contextRoutes.post(
  "/skills/repair-evidence",
  async (c, next) => {
    if (hostedEvidenceRepairToken(c)) return next();
    return requireEvidenceRepairAccount(c, next);
  },
  apiKeyRateLimit(60),
  zValidator("json", skillEvidenceRepairSchema),
  async (c) => {
    c.header("Cache-Control", "no-store");
    c.header("X-ContextKit-Credit-Charged", "0");
    const hostedToken = hostedEvidenceRepairToken(c);
    const ownerId = accountOwnerId(c) ?? "bankr-hosted";
    try {
      const result = await new ExperienceService(c.env ?? {}).repairEvidence(c.req.valid("json"), {
        ownerId, requestId: c.get("requestId")
      }, hostedToken);
      if (result.repaired) return c.json(result);
      return c.json({ ...result, error: {
        code: "skill_evidence_invalid", message: "The corrected evidence did not pass. The original draft was not changed or charged.", requestId: c.get("requestId")
      } }, 422);
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      const errors = {
        experience_not_found: [404, "The compiled draft was not found."],
        experience_forbidden: [403, "You can only repair your own compiled draft."],
        skill_suspended: [403, "This draft is suspended pending administrator review."],
        skill_evidence_repair_immutable: [409, "Evidence repair is available before the bundle is stored or published. Stored versions are immutable."],
        skill_evidence_repair_requires_compiled_draft: [422, "Evidence repair applies only to an existing compiled skill draft, not a new skill or raw experience."],
        skill_evidence_repair_storage_required: [503, "Evidence repair requires atomic storage on this deployment."]
      } as const;
      if (hostedToken && (error.message === "experience_not_found" || error.message === "experience_forbidden")) {
        return c.json({ creditChargedUsd: 0, error: { code: "experience_forbidden", message: "The draft or its private publishToken is invalid.", requestId: c.get("requestId") } }, 403);
      }
      if (!Object.hasOwn(errors, error.message)) throw error;
      const entry = errors[error.message as keyof typeof errors];
      return c.json({ creditChargedUsd: 0, error: { code: error.message, message: entry[1], requestId: c.get("requestId") } }, entry[0]);
    }
  }
);

contextRoutes.post(
  "/skills/publish",
  requireApiKey("context:write"),
  apiKeyRateLimit(),
  validateExperiencePublish,
  apiCreditOrX402PaymentRequired("experience-publish"),
  async (c) => {
    const body = c.req.valid("json");
    const context = await resolveExperienceContext(c, body);
    const result = await runExperienceWrite(() => new ExperienceService(c.env ?? {}).publish(body, context));
    await completeOperation(c, "/skills/publish", body, JSON.stringify(result), c.get("payment")?.paymentId, 201);
    return c.json(result, 201);
  }
);

contextRoutes.post("/skills/validate", requireApiKey("context:write"), apiKeyRateLimit(), zValidator("json", skillBundlePushSchema), async (c) => {
  const body = { ...c.req.valid("json"), mode: "skill-validate" as const };
  return c.json(await runExperienceWrite(() => new ExperienceService(c.env ?? {}).pushBundle(body, skillBundleContext(c, body))));
});

contextRoutes.post(
  "/skills/push",
  requireApiKey("context:write"),
  apiKeyRateLimit(),
  zValidator("json", skillBundlePushSchema),
  apiCreditOrX402PaymentRequired("experience-save"),
  async (c) => {
    const body = { ...c.req.valid("json"), mode: "skill-push" as const };
    const result = await runExperienceWrite(() => new ExperienceService(c.env ?? {}).pushBundle(body, skillBundleContext(c, body)));
    await completeOperation(c, "/skills/push", body, JSON.stringify(result), c.get("payment")?.paymentId, 201);
    return c.json(result, 201);
  }
);

contextRoutes.post(
  "/skills/review/quote",
  requireApiKey("context:write"),
  apiKeyRateLimit(),
  zValidator("json", skillReviewTargetSchema),
  (c) => handleSkillReview(c, c.req.valid("json").skillId, (service, target) => service.quote(target))
);

contextRoutes.post(
  "/skills/review/status",
  requireApiKey("context:write"),
  apiKeyRateLimit(),
  zValidator("json", skillReviewStatusSchema),
  async (c) => {
    c.header("Cache-Control", "no-store");
    const ownerId = accountOwnerId(c);
    if (!ownerId || c.get("apiKey")?.environment !== "live" || c.env?.CONTEXTKIT_KV || !hasDatabaseUrl()) {
      return c.json({ error: {
        code: "skill_review_unavailable", message: "Review status requires PostgreSQL and a live ContextKit API key.",
        requestId: c.get("requestId")
      } }, 503);
    }
    const result = await new SkillReviewService(c.env ?? {}).statusByDigest(ownerId, c.req.valid("json").digest);
    return c.json(result, result.status === "running" ? 202 : 200);
  }
);

contextRoutes.post(
  "/skills/review",
  requireApiKey("context:write"),
  apiKeyRateLimit(),
  zValidator("json", skillReviewRequestSchema),
  (c) => {
    const body = c.req.valid("json");
    return handleSkillReview(c, body.skillId, (service, target) => service.submit(target, body.expectedDigest));
  }
);

async function handleSkillReview(
  c: Context<AppBindings>,
  skillId: string,
  review: (service: SkillReviewService, target: Parameters<SkillReviewService["status"]>[0]) => Promise<{ status: string }>
) {
  const env = c.env ?? {};
  const apiKey = c.get("apiKey");
  const ownerId = accountOwnerId(c);
  c.header("Cache-Control", "no-store");
  const errorResponse = (status: 409 | 502 | 503, code: string, message: string) =>
    c.json({ error: { code, message, requestId: c.get("requestId") } }, status);
  if (!ownerId || apiKey?.environment !== "live" || !SkillReviewService.available(env)) {
    return errorResponse(503, "skill_review_unavailable", "Public Skill review requires configured durable storage, a review worker, and a live ContextKit API key.");
  }
  try {
    const bundle = await runExperienceWrite(() => new ExperienceService(env).bundleForReview(skillId, ownerId));
    const result = await review(new SkillReviewService(env), { bundle, ownerId, apiKeyId: apiKey.id });
    return c.json(result, result.status === "running" ? 202 : 200);
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    switch (error.message) {
      case "skill_review_digest_changed":
        return errorResponse(409, error.message, "The repository version changed. Check the current pushed digest.");
      case "skill_review_custom_quote_required":
        return errorResponse(409, error.message, "This bundle exceeds the standard review budget. No credits were charged.");
      case "skill_review_worker_failed":
        return errorResponse(502, error.message, "The reviewer did not return a valid result. No review fee was kept.");
      default:
        throw error;
    }
  }
}

contextRoutes.post(
  "/skills/search",
  requireApiKey("context:write"),
  apiKeyRateLimit(),
  zValidator("json", experienceSearchSchema),
  apiCreditOrX402PaymentRequired("experience-search"),
  async (c) => {
    const body = c.req.valid("json");
    const result = await new ExperienceService(c.env ?? {}).search({ ...body, verifiedOnly: true }, accountOwnerId(c));
    await completeOperation(c, "/skills/search", body, JSON.stringify(result), c.get("payment")?.paymentId);
    return c.json(result);
  }
);

contextRoutes.post(
  "/skills/inspect",
  requireApiKey("context:write"),
  apiKeyRateLimit(),
  zValidator("json", experienceSearchSchema),
  apiCreditOrX402PaymentRequired("experience-search"),
  async (c) => {
    const body = { ...c.req.valid("json"), mode: "skill-inspect" as const };
    const result = await new ExperienceService(c.env ?? {}).search({ ...body, verifiedOnly: true }, accountOwnerId(c));
    await completeOperation(c, "/skills/inspect", body, JSON.stringify(result), c.get("payment")?.paymentId);
    return c.json(result);
  }
);

contextRoutes.post(
  "/skills/buy",
  requireApiKey("context:write"),
  apiKeyRateLimit(),
  zValidator("json", experienceBuySchema),
  purchasePreflight(),
  apiCreditOrX402PaymentRequired("experience-buy"),
  async (c) => {
    const body = c.req.valid("json");
    const result = await runExperienceBuy(c, body);
    await completeOperation(c, "/skills/buy", body, JSON.stringify(result), c.get("payment")?.paymentId);
    return c.json(result);
  }
);

contextRoutes.post(
  "/skills/clone",
  requireApiKey("context:write"),
  apiKeyRateLimit(),
  zValidator("json", experienceBuySchema),
  purchasePreflight(),
  apiCreditOrX402PaymentRequired("experience-buy"),
  async (c) => {
    const body = { ...c.req.valid("json"), mode: "skill-clone" as const };
    const result = await runExperienceBuy(c, body);
    await completeOperation(c, "/skills/clone", body, JSON.stringify(result), c.get("payment")?.paymentId);
    return c.json(result);
  }
);

contextRoutes.post(
  "/skills/access",
  requireApiKey("context:write"),
  apiKeyRateLimit(),
  zValidator("json", skillAccessSchema),
  async (c) => {
    c.header("Cache-Control", "private, no-store");
    const ownerId = accountOwnerId(c);
    if (!ownerId) throw new HTTPException(401, { message: "Authenticated buyer identity is required." });
    try {
      return c.json(await new ExperienceService(c.env ?? {}).access(c.req.valid("json"), ownerId));
    } catch (error) {
      if (error instanceof Error && error.message === "purchase_not_found") {
        throw new HTTPException(404, { message: "No permanent skill access exists for this buyer." });
      }
      if (error instanceof Error && error.message === "skill_version_not_found") {
        throw new HTTPException(404, { message: "That published version does not exist for the purchased skill." });
      }
      if (error instanceof Error && error.message === "skill_bundle_not_found") {
        throw new HTTPException(503, { message: "The purchased skill bundle is temporarily unavailable." });
      }
      throw error;
    }
  }
);

contextRoutes.post("/x402/memory-enrichment", nativeDirectPaymentRequired("memory-enrichment"), zValidator("json", conversationRequestSchema), async (c) => {
  const request = await resolveConversationRequest(c, c.req.valid("json"));
  const service = new ContextService({ env: c.env ?? {}, requestId: c.get("requestId") });
  const result = cachedResult<MemoryEnrichmentResponse>(request, "memory-enrichment") ?? await service.memoryEnrichment(request);
  await complete(c, "/x402/memory-enrichment", request, JSON.stringify(result), c.get("payment")?.paymentId);
  return c.json(result);
});

contextRoutes.post("/x402/summarize", nativeDirectPaymentRequired("summarize"), zValidator("json", conversationRequestSchema), async (c) => {
  const request = await resolveConversationRequest(c, c.req.valid("json"));
  const service = new ContextService({ env: c.env ?? {}, requestId: c.get("requestId") });
  const result = cachedSummaryResult(request) ?? await service.summarize(request);
  await complete(c, "/x402/summarize", request, JSON.stringify(result), c.get("payment")?.paymentId);
  await service.emitCompleted(request, "summarization.completed", result);
  return c.json(result);
});

contextRoutes.post(
  "/x402/compress-context",
  nativeDirectPaymentRequired("compress-context"),
  zValidator("json", conversationRequestSchema),
  async (c) => {
    const request = await resolveConversationRequest(c, c.req.valid("json"));
    const service = new ContextService({ env: c.env ?? {}, requestId: c.get("requestId") });
    const result = cachedResult<CompressContextResponse>(request, "compress-context") ?? await service.compress(request);
    await complete(c, "/x402/compress-context", request, JSON.stringify(result), c.get("payment")?.paymentId);
    await service.emitCompleted(request, "context.compressed", result);
    return c.json(result);
  }
);

contextRoutes.post("/x402/handoff", nativeDirectPaymentRequired("handoff"), zValidator("json", conversationRequestSchema), async (c) => {
  const request = await resolveConversationRequest(c, c.req.valid("json"));
  const service = new ContextService({ env: c.env ?? {}, requestId: c.get("requestId") });
  const result = cachedResult<HandoffResponse>(request, "handoff") ?? await service.handoff(request);
  await complete(c, "/x402/handoff", request, JSON.stringify(result), c.get("payment")?.paymentId);
  await service.emitCompleted(request, "handoff.generated", result);
  return c.json(result);
});

contextRoutes.post(
  "/x402/extract-profile",
  nativeDirectPaymentRequired("extract-profile"),
  zValidator("json", conversationRequestSchema),
  async (c) => {
    const request = await resolveConversationRequest(c, c.req.valid("json"));
    const service = new ContextService({ env: c.env ?? {}, requestId: c.get("requestId") });
    const { result, eventType } = await runProfileMode(service, request);
    await complete(c, "/x402/extract-profile", request, JSON.stringify(result), c.get("payment")?.paymentId);
    if (eventType) await service.emitCompleted(request, eventType, result);
    return c.json(result);
  }
);

contextRoutes.post("/x402/skills/search", nativeDirectPaymentRequired("experience-search"), zValidator("json", experienceSearchSchema), async c => {
  const body = c.req.valid("json");
  const result = await new ExperienceService(c.env ?? {}).search({ ...body, verifiedOnly: true }, accountOwnerId(c));
  await completeOperation(c, "/x402/skills/search", body, JSON.stringify(result), c.get("payment")?.paymentId);
  return c.json(result);
});

contextRoutes.post("/x402/skills/inspect", nativeDirectPaymentRequired("experience-search"), zValidator("json", experienceSearchSchema), async c => {
  const body = { ...c.req.valid("json"), mode: "skill-inspect" as const };
  const result = await new ExperienceService(c.env ?? {}).search({ ...body, verifiedOnly: true }, accountOwnerId(c));
  await completeOperation(c, "/x402/skills/inspect", body, JSON.stringify(result), c.get("payment")?.paymentId);
  return c.json(result);
});

async function resolveExperienceContext(
  c: Context<AppBindings>,
  body: ExperienceSaveInput | ExperiencePublishInput
) {
  const ownerId = accountOwnerId(c) ?? "bankr-hosted";
  if (!body.contextId) {
    return {
      ownerId,
      messages: body.messages ? sanitizeMessages(body.messages) : undefined
    };
  }

  const stored = await new AppKV(c.env?.CONTEXTKIT_KV).get<StoredContext>(`context:${body.contextId}`);
  if (!stored) {
    throw new HTTPException(404, { message: "Context upload was not found or has expired." });
  }

  return {
    ownerId,
    messages: sanitizeMessages(body.messages ?? stored.messages),
    contextMetadata: stored.metadata
  };
}

function skillBundleContext(c: Context<AppBindings>, body: SkillBundlePushInput) {
  return {
    ownerId: accountOwnerId(c) ?? (body.publishToken ? "bankr-hosted" : "api-key:unknown"),
    reviewKeyId: c.get("apiKey")?.id ?? c.get("delegatedApiKeyId")
  };
}

async function resolveExperienceConsiderContext(c: Context<AppBindings>, body: ExperienceConsiderInput) {
  const ownerId = accountOwnerId(c) ?? "bankr-hosted";
  const requestId = c.get("requestId");
  if (!body.contextId) {
    return {
      ownerId,
      requestId,
      messages: sanitizeMessages(body.messages ?? []),
      contextMetadata: body.metadata
    };
  }

  const stored = await new AppKV(c.env?.CONTEXTKIT_KV).get<StoredContext>(`context:${body.contextId}`);
  if (!stored) {
    throw new HTTPException(404, { message: "Context upload was not found or has expired." });
  }

  return {
    ownerId,
    requestId,
    messages: sanitizeMessages(body.messages ?? stored.messages),
    contextMetadata: {
      ...(stored.metadata ?? {}),
      ...(body.metadata ?? {})
    }
  };
}

async function runExperienceBuy(c: Context<AppBindings>, body: ExperienceBuyInput) {
  try {
    const buyerId = purchaseBuyerId(c);
    const nativeCredit = c.get("nativeCredit");
    if (!nativeCredit) throw new HTTPException(503, { message: "Purchase accounting is unavailable." });
    return await new ExperienceService(c.env ?? {}).buy(body, buyerId, nativeCredit.amountUsd, "account",
      undefined, undefined, undefined, nativeCredit.id);
  } catch (error) {
    if (error instanceof Error && error.message === "insufficient_credits" && c.get("nativeCredit")) {
      throw new NativeCreditExecutionError("insufficient_credits", 402, "Not enough ContextKit credits for this purchase.");
    }
    if (error instanceof Error && error.message === "experience_not_found") {
      throw new HTTPException(404, { message: "Experience record was not found or is not published." });
    }
    if (error instanceof Error && error.message === "skill_bundle_not_found") {
      throw new HTTPException(503, { message: "The published skill bundle is temporarily unavailable. No install response was issued." });
    }
    if (error instanceof Error && error.message === "self_purchase_forbidden") {
      throw new HTTPException(403, { message: "Sellers cannot buy their own skill." });
    }
    if (error instanceof Error && error.message === "already_purchased") {
      throw new HTTPException(409, { message: "This buyer already owns the skill. Use /api/skills/access to download it again without another payment." });
    }
    throw error;
  }
}

function purchasePreflight() {
  return async (c: Context<AppBindings>, next: () => Promise<void>) => {
    const body = await c.req.json<ExperienceBuyInput>();
    await preflightExperienceBuy(c, body);
    await next();
  };
}

async function preflightExperienceBuy(c: Context<AppBindings>, body: ExperienceBuyInput) {
  try {
    await new ExperienceService(c.env ?? {}).preflightBuy(body, purchaseBuyerId(c));
  } catch (error) {
    if (error instanceof HTTPException) throw error;
    if (error instanceof Error && error.message === "experience_not_found") {
      throw new HTTPException(404, { message: "Experience record was not found or is not published." });
    }
    if (error instanceof Error && error.message === "self_purchase_forbidden") {
      throw new HTTPException(403, { message: "Sellers cannot buy their own skill." });
    }
    if (error instanceof Error && error.message === "already_purchased") {
      throw new HTTPException(409, { message: "This buyer already owns the skill. Use /api/skills/access without another payment." });
    }
    if (error instanceof Error && error.message === "skill_bundle_not_found") {
      throw new HTTPException(503, { message: "The published skill bundle is temporarily unavailable." });
    }
    throw error;
  }
}

function purchaseBuyerId(c: Context<AppBindings>) {
  const ownerId = c.get("apiKey")?.ownerId;
  if (!ownerId) throw new HTTPException(403, { message: "Purchases require an account-owned ContextKit API key." });
  return ownerId;
}

async function runExperienceWrite<T>(operation: () => Promise<T>) {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof Error && error.message === "experience_content_required") {
      throw new HTTPException(422, { message: "Experience content is required. Provide content, lesson, summary, task, outcome, messages, or contextId." });
    }
    if (error instanceof Error && error.message === "experience_not_reusable") {
      throw new HTTPException(422, { message: "Raw experience writes require a concrete task, observed outcome, reusable lesson, at least two tags, and enough operational detail. Use skill-compile for tested agent work." });
    }
    if (error instanceof Error && error.message === "experience_not_found") {
      throw new HTTPException(404, { message: "Experience record was not found." });
    }
    if (error instanceof Error && error.message === "experience_forbidden") {
      throw new HTTPException(403, { message: "You can only publish your own skill draft. Legacy drafts also require the private publishToken returned during compilation." });
    }
    if (error instanceof Error && error.message === "skill_required_for_publish") {
      throw new HTTPException(422, { message: "Public listings must contain a compiled ContextKit Verified Skill. Run experience-consider or contextkit_skill_compile first." });
    }
    if (error instanceof Error && ["skill_model_required", "skill_creator_required", "skill_model_conflict"].includes(error.message)) {
      throw new HTTPException(422, { message: skillModelInputHint });
    }
    if (error instanceof Error && ["skill_model_immutable", "skill_creator_immutable"].includes(error.message)) {
      throw new HTTPException(409, { message: "The LLM model is already recorded on this draft or version. Reuse it unchanged." });
    }
    if (error instanceof Error && error.message === "skill_required_for_bundle") {
      throw new HTTPException(422, { message: "Compile a verified private skill before validating or pushing repository files." });
    }
    if (error instanceof Error && error.message === "skill_bundle_required_for_publish") {
      throw new HTTPException(422, { message: "Every new public skill requires a pushed executable bundle that passes the skill-repository-v1 policy. Legacy SKILL.md-only listings remain readable but cannot be newly published." });
    }
    if (error instanceof Error && error.message === "skill_bundle_not_found") {
      throw new HTTPException(503, { message: "The stored skill bundle is temporarily unavailable." });
    }
    if (error instanceof Error && error.message === "skill_review_required") {
      throw new HTTPException(409, { message: "The exact repository must pass Public Skill Review before publishing." });
    }
    if (error instanceof Error && error.message === "skill_review_immutable_publish") {
      throw new HTTPException(422, { message: "Publish the reviewed draft by ID without replacing its reviewed content." });
    }
    if (error instanceof Error && error.message === "skill_review_published_update_disabled") {
      throw new HTTPException(409, { message: "Reviewed publishing does not yet support replacing the bundle of a published listing." });
    }
    if (error instanceof Error && error.message === "skill_review_record_changed") {
      throw new HTTPException(409, { message: "The skill changed during this operation. Reload the draft and retry." });
    }
    if (error instanceof Error && error.message === "skill_archived") {
      throw new HTTPException(409, { message: "Archived skills cannot be republished. Create a new semantic version instead." });
    }
    if (error instanceof Error && error.message === "skill_suspended") {
      throw new HTTPException(403, { message: "This skill is suspended pending administrator review." });
    }
    if (error instanceof Error && error.message === "skill_duplicate") {
      throw new HTTPException(409, { message: "An identical skill repository is already published." });
    }
    if (error instanceof Error && error.message === "skill_name_taken") {
      throw new HTTPException(409, { message: "That public skill name is reserved. To publish a new version of your skill, pass versionOf with its stable skill ID." });
    }
    if (error instanceof Error && error.message === "skill_version_parent_required") {
      throw new HTTPException(422, { message: "versionOf must identify an already published skill's stable ID." });
    }
    if (error instanceof Error && error.message === "skill_lineage_immutable") {
      throw new HTTPException(409, { message: "A published listing cannot move to another skill. Compile and publish a new version instead." });
    }
    if (error instanceof Error && error.message === "skill_version_storage_required") {
      throw new HTTPException(503, { message: "Versioned publishing requires atomic storage on this deployment." });
    }
    if (error instanceof Error && error.message === "skill_publish_quota_exceeded") {
      throw new HTTPException(429, { message: "Daily publish limit reached. Each creator can publish up to three new skills per UTC day." });
    }
    if (error instanceof Error && error.message === "seller_beta_access_required") {
      throw new HTTPException(403, { message: "Marketplace closed beta is active. This seller needs an administrator invite before publishing." });
    }
    if (error instanceof Error && error.message === "skill_version_immutable") {
      throw new HTTPException(409, { message: "A published version is immutable. Compile a new version and link it with versionOf instead of overwriting this listing." });
    }
    if (error instanceof Error && error.message.startsWith("skill_not_writeable:")) {
      throw new HTTPException(422, { message: error.message.slice("skill_not_writeable:".length) });
    }
    if (error instanceof Error && error.message.startsWith("skill_not_publishable:")) {
      throw new HTTPException(422, { message: error.message.slice("skill_not_publishable:".length) });
    }
    throw error;
  }
}

function accountOwnerId(c: Context<AppBindings>) {
  const apiKey = c.get("apiKey");
  return apiKey?.ownerId ?? (apiKey ? `api-key:${apiKey.id}` : undefined);
}

async function resolveConversationRequest(
  c: Context<AppBindings>,
  body: ConversationRequestInput
): Promise<ResolvedConversationRequest> {
  if (!body.contextId) {
    return { ...body, messages: sanitizeMessages(body.messages ?? []) };
  }

  const stored = await new AppKV(c.env?.CONTEXTKIT_KV).get<StoredContext>(`context:${body.contextId}`);
  if (!stored) {
    throw new HTTPException(404, { message: "Context upload was not found or has expired." });
  }

  return {
    ...stored,
    ...body,
    metadata: {
      ...(stored.metadata ?? {}),
      ...(body.metadata ?? {})
    },
    messages: sanitizeMessages(body.messages ?? stored.messages),
    cachedResults: stored.results
  };
}

function resultCacheKey(endpoint: ContextEndpoint, mode?: ConversationRequestInput["mode"]) {
  return endpoint === "summarize" ? `${endpoint}:${mode ?? "compact"}` : endpoint;
}

function cachedResult<T>(request: ResolvedConversationRequest, endpoint: ContextEndpoint): T | undefined {
  return request.cachedResults?.[resultCacheKey(endpoint, request.mode)] as T | undefined;
}

function cachedSummaryResult(request: ResolvedConversationRequest) {
  const result = cachedResult<SummarizeResponse>(request, "summarize");
  if ((result?.mode === "compact" || result?.mode === "debug") &&
    (typeof result.compact !== "string" || !result.compact.trim())) return undefined;
  return result;
}

async function runProfileMode(service: ContextService, request: ResolvedConversationRequest) {
  if (request.mode === "memory-enrichment") {
    const result = cachedResult<MemoryEnrichmentResponse>(request, "memory-enrichment") ?? await service.memoryEnrichment(request);
    return { result, eventType: undefined };
  }

  const result = cachedResult<ProfileResponse>(request, "extract-profile") ?? await service.profile(request);
  return { result, eventType: "profile.extracted" as const };
}

function parseContextEndpoint(value: string): ContextEndpoint {
  const endpoints: ContextEndpoint[] = ["summarize", "compress-context", "handoff", "extract-profile", "memory-enrichment"];
  if (endpoints.includes(value as ContextEndpoint)) return value as ContextEndpoint;
  throw new HTTPException(422, { message: "Invalid endpoint query parameter." });
}

function parseSummaryMode(value?: string): ConversationRequestInput["mode"] {
  if (!value) return undefined;
  const modes: Array<NonNullable<ConversationRequestInput["mode"]>> = ["micro", "compact", "extended", "debug", "extract-profile", "memory-enrichment"];
  if (modes.includes(value as NonNullable<ConversationRequestInput["mode"]>)) {
    return value as ConversationRequestInput["mode"];
  }
  throw new HTTPException(422, { message: "Invalid mode query parameter." });
}

function apiCreditOrX402PaymentRequired(endpoint: keyof typeof endpointPricing) {
  const marketplace = endpoint === "skill-compile" || endpoint === "experience-save" ||
    endpoint === "experience-publish" || endpoint === "experience-buy";
  return async (c: Context<AppBindings>, next: () => Promise<void>) => {
    const key = c.get("apiKey");
    if (marketplace && (!key?.ownerId || key.environment !== "live")) {
      return c.json({ error: { code: "account_required", message: "Use a live ContextKit API key owned by your Marketplace account.", requestId: c.get("requestId") } }, 403);
    }
    if (acpRequested(c) || acpRequired(c.env)) {
      if (!acpRequested(c) && c.req.header("X-ContextKit-Operation-Token")) return nativeDirectPaymentRequired(endpoint)(c, next);
      return await replayLegacyCreditOrder(c) ?? acpApiCheckout(c);
    }
    if (paymentProvider(c.env ?? {}) !== "native") {
      return c.json({ error: { code: "payment_provider_unconfigured", message: "ContextKit credit execution is not enabled on this deployment.", requestId: c.get("requestId") } }, 503);
    }
    if (nativeDirectRequested(c)) return nativeDirectPaymentRequired(endpoint)(c, next);
    if (key && c.req.header("X-ContextKit-Payment-Mode") !== "credit" && nativeDirectEnabled(c.env ?? {}) &&
      !await new CreditService(c.env ?? {}).canDebit(key.ownerId ?? `api-key:${key.id}`, endpointPricing[endpoint])) {
      return nativeDirectPaymentRequired(endpoint)(c, next);
    }
    return nativeCreditPaymentRequired(endpoint)(c, next);
  };
}

async function complete(
  c: Context<AppBindings>,
  route: string,
  request: ConversationRequest,
  output: string,
  paymentId?: string
) {
  const requestId = c.get("requestId");
  const payment = c.get("payment");
  const apiKey = c.get("apiKey");
  const ownerId = apiKey?.ownerId ?? (apiKey ? `api-key:${apiKey.id}` : undefined);
  const nativeAmount = await finalizeNativeResult(c, output, 200);
  if (c.get("nativeAnonymousOperation")) c.set("nativeAnonymousResult", { status: 200, body: output, contentType: "application/json" });
  const actualAmount = nativeAmount ?? payment?.amountUsd;

  await completionSideEffect(c, () => new AnalyticsService(c.env ?? {}).recordRequest({
    requestId,
    route,
    latencyMs: Date.now() - c.get("startedAt"),
    inputTokens: estimateTokens(request.messages as ConversationMessage[]),
    outputTokens: estimateTokens(output),
    paymentId,
    apiKeyId: apiKey?.id,
    ownerId,
    amountUsd: actualAmount,
    status: "success"
  }));

  if (apiKey) {
    await completionSideEffect(c, () => new ApiKeyService(c.env ?? {}).recordUsage(apiKey.hash, route, actualAmount ?? 0));
  }

  if (payment) {
    await completionSideEffect(c, () => dispatchWebhook({
      url: request.webhookUrl,
      context: { env: c.env ?? {} },
      event: {
        id: createId("evt"),
        type: "payment.received",
        createdAt: new Date().toISOString(),
        requestId,
        data: payment
      }
    }));
  }

  await completionSideEffect(c, () => dispatchWebhook({
    url: request.webhookUrl,
    context: { env: c.env ?? {} },
    event: {
      id: createId("evt"),
      type: "request.completed",
      createdAt: new Date().toISOString(),
      requestId,
      data: { route, paymentId }
    }
  }));
}

async function completeOperation(
  c: Context<AppBindings>,
  route: string,
  input: unknown,
  output: string,
  paymentId?: string,
  responseStatus = 200
) {
  const requestId = c.get("requestId");
  const payment = c.get("payment");
  const apiKey = c.get("apiKey");
  const ownerId = accountOwnerId(c);
  const nativeAmount = await finalizeNativeResult(c, output, responseStatus);
  if (c.get("nativeAnonymousOperation")) c.set("nativeAnonymousResult", { status: responseStatus, body: output, contentType: "application/json" });
  const actualAmount = nativeAmount ?? payment?.amountUsd;


  await completionSideEffect(c, () => new AnalyticsService(c.env ?? {}).recordRequest({
    requestId,
    route,
    latencyMs: Date.now() - c.get("startedAt"),
    inputTokens: estimateTokens(JSON.stringify(input)),
    outputTokens: estimateTokens(output),
    paymentId,
    apiKeyId: apiKey?.id,
    ownerId,
    amountUsd: actualAmount,
    status: "success"
  }));

  if (apiKey) {
    await completionSideEffect(c, () => new ApiKeyService(c.env ?? {}).recordUsage(apiKey.hash, route, actualAmount ?? 0));
  }
}

async function completionSideEffect(c: Context<AppBindings>, action: () => Promise<unknown>) {
  if (!c.get("nativeCredit") && !c.get("nativeAnonymousOperation")) return action();
  try { return await action(); }
  catch { log("warn", "Completed native operation could not record auxiliary telemetry", { requestId: c.get("requestId") }); }
}
