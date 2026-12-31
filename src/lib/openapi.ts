import { OpenAPIRegistry, OpenApiGeneratorV31, extendZodWithOpenApi } from "@asteasolutions/zod-to-openapi";
import { z } from "zod";
import {
  contextUploadSchema,
  conversationRequestSchema,
  createApiKeySchema,
  experienceBuySchema,
  experienceConsiderSchema,
  experiencePublishSchema,
  experienceSearchSchema,
  loginSchema,
  payoutAdminActionSchema,
  payoutRequestSchema,
  payoutWalletChallengeSchema,
  payoutWalletVerifySchema,
  revokeApiKeySchema,
  sellerBetaAccessSchema,
  signupSchema,
  skillAccessSchema,
  skillBundlePushSchema,
  skillEvidenceRepairSchema,
  skillLifecycleSchema,
  skillModerationSchema,
  skillReviewRequestSchema,
  skillReviewStatusSchema,
  skillReviewTargetSchema,
  tokenEstimateSchema,
  webhookRegistrationSchema,
  webhookReplaySchema
} from "@/types/api";
import { endpointPricing, usdcQuantum } from "@/lib/pricing";
import { GUIDE_CHAT_MAX_ANSWER_HISTORY_CHARS, GUIDE_CHAT_MAX_HISTORY, GUIDE_CHAT_MAX_QUESTION_CHARS } from "@/lib/guide-chat";
import { llmOutputIssues } from "@/lib/llm-response";
import { skillCreatorSchema, skillLlmModelSchema } from "@/lib/skill-attribution";
import {
  agentTopUpIdempotencyKeySchema, agentTopUpIdSchema, agentTopUpRoute, agentTopUpStatusSchema, agentTopUpWalletSchema
} from "@/lib/agent-credit-topup";
import { skillPreCompileGate, skillPublishingGuideUrl, skillPublishingSteps } from "@/content/skill-publishing";

extendZodWithOpenApi(z);

const registry = new OpenAPIRegistry();

registry.registerComponent("securitySchemes", "ApiKeyAuth", {
  type: "http",
  scheme: "bearer",
  bearerFormat: "ContextKit API key"
});

registry.registerComponent("securitySchemes", "HostedDraftToken", {
  type: "http",
  scheme: "bearer",
  bearerFormat: "ContextKit private publishToken",
  description: "A private capability from a legacy compiled draft. Keep it private."
});

registry.registerComponent("securitySchemes", "X402Payment", {
  type: "apiKey",
  in: "header",
  name: "X-Payment",
  description: "x402 payment payload returned from a prior HTTP 402 response."
});

registry.registerComponent("securitySchemes", "DashboardSession", {
  type: "apiKey",
  in: "cookie",
  name: "ck_session",
  description: "Dashboard session cookie created by the dashboard login flow."
});

registry.registerComponent("securitySchemes", "AdminToken", {
  type: "http",
  scheme: "bearer",
  bearerFormat: "ContextKit admin token",
  description: "Server-side administration token. Never expose this credential to browsers, MCP clients, or public agents."
});

const errorSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    requestId: z.string(),
    reason: z.enum([...llmOutputIssues, "inference_deadline"]).optional(),
    details: z.unknown().optional()
  })
});

const nativeNetwork = z.enum(["eip155:8453", "eip155:4663"]);
const nativeChain = z.enum(["base", "robinhood"]);
const nativeAsset = z.enum(["USDC", "USDG"]);
const nativeRequirement = z.object({
  scheme: z.literal("exact"), network: nativeNetwork, asset: agentTopUpWalletSchema,
  amount: z.string().regex(/^[1-9]\d*$/), payTo: agentTopUpWalletSchema, maxTimeoutSeconds: z.number().int().positive(),
  extra: z.object({ name: z.string(), version: z.string(), assetTransferMethod: z.literal("eip3009") })
});
const nativeQuote = z.object({
  x402Version: z.literal(2), resource: z.object({ url: z.string().url(), description: z.string(), mimeType: z.string() }),
  accepts: z.array(nativeRequirement)
});
const nativeOperationId = z.string().regex(/^xop_[a-f0-9]{32}$/);
const nativeOperationToken = z.string().min(1).max(4096);
const nativeOperationQuote = nativeQuote.extend({ extensions: z.object({ "contextkit-operation": z.object({ info: z.object({
  id: nativeOperationId, token: nativeOperationToken, statusPath: z.string()
}) }) }) });
const nativeOperationStatus = z.object({
  id: nativeOperationId, status: z.enum(["pending", "funded", "executing", "completed", "credited", "expired", "needs_review"]),
  network: nativeNetwork, asset: nativeAsset, amountUsd: z.number(), payer: agentTopUpWalletSchema,
  transactionHash: z.string().optional(), purchaseId: z.string().optional(), reconciliationRequired: z.literal(true).optional(),
  statusPath: z.string(), resultAvailable: z.boolean().optional(), resumeToken: nativeOperationToken.optional(), message: z.string()
});
const nativeDirectHeaders = z.object({
  "Payment-Signature": z.string().optional().describe("Base64 x402 v2 authorization. Send only once for a new quoted operation."),
  "X-ContextKit-Operation-Token": nativeOperationToken.optional().describe("Private token for resuming the unchanged body; never combine with a new payment."),
  "X-ContextKit-Payment-Mode": z.enum(["credit", "x402", "acp", "acp-credit"]).optional()
    .describe("Choose account credit, direct x402, or ACP wallet checkout. ACP credit funding is not currently available."),
  "Idempotency-Key": z.string().optional().describe("For account-credit execution, reuse the original key when retrying the same body.")
});
const nativeInvoiceId = z.string().regex(/^ntop_[a-f0-9]{32}$/);
const nativeInvoiceNonce = z.string().regex(/^0x[a-f0-9]{64}$/i);
const nativeInvoiceAmount = z.union([z.literal(5), z.literal(10)]);
const nativeInvoice = z.object({
  id: nativeInvoiceId, status: z.enum(["awaiting_payment", "pending", "credited", "expired"]), chain: nativeChain, network: nativeNetwork,
  asset: nativeAsset, amountUsd: nativeInvoiceAmount, creditUsd: nativeInvoiceAmount, expiresAt: z.string(),
  transactionHash: z.string().optional(), creditedAt: z.string().optional(), reconciliationRequired: z.literal(true).optional(),
  paymentUrl: z.string().url().optional(), authorizationNonce: nativeInvoiceNonce.optional(), requirement: nativeRequirement.optional()
});
const nativeInvoiceQuote = nativeQuote.extend({ extensions: z.object({ "contextkit-invoice": z.object({ info: z.object({
  id: nativeInvoiceId, authorizationNonce: nativeInvoiceNonce
}) }) }) });

const healthResponse = z.object({
  name: z.literal("ContextKit"),
  status: z.literal("ok"),
  time: z.string()
});

const readinessResponse = z.object({
  name: z.literal("ContextKit"),
  status: z.enum(["ready", "degraded", "unavailable"]),
  checks: z.object({
    storage: z.object({
      status: z.enum(["ok", "error"]),
      latencyMs: z.number(),
      message: z.string().optional()
    }),
    configuration: z.object({
      compute: z.boolean(),


      webhookSigning: z.boolean(),
      paymentProvider: z.boolean(),


      nativeCreditStorage: z.boolean().optional(),
      nativeDirectX402: z.boolean().optional(),
      nativePayoutNetworks: z.boolean().optional()
    }),
    computeProvider: z.enum(["virtuals", "openrouter", "unconfigured"]),
    paymentProvider: z.enum(["native", "unconfigured"])
  }),
  latencyMs: z.number(),
  time: z.string()
});

const payoutRecordSchema = z.object({
  id: z.string(),
  ownerId: z.string(),
  destination: z.string(),
  amountUsd: z.number(),
  amountUnits: z.string(),
  status: z.enum(["requested", "approved", "rejected", "paid"]),
  automatic: z.object({ phase: z.enum(["queued", "sending", "confirming", "review", "complete"]),
    afterBlock: z.string().optional(), dispatchedAt: z.string().optional() }).optional(),
  nativeSettlement: z.object({ chain: z.enum(["base", "robinhood"]), asset: z.string(), sender: z.string(), afterBlock: z.string().optional() }).optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
  approvedAt: z.string().optional(),
  rejectedAt: z.string().optional(),
  paidAt: z.string().optional(),
  txHash: z.string().optional(),
  note: z.string().optional()
});

const listingActionResponse = z.object({
  experience: z.record(z.unknown()),
  buyerAccessPreserved: z.literal(true)
});

const launchReadinessResponse = z.object({
  status: z.enum(["closed-beta", "eligible-for-governance-review"]),
  tokenLaunch: z.literal("launched"),
  summary: z.object({
    passed: z.number(),
    total: z.number(),
    progressPercent: z.number()
  }),
  gates: z.array(z.object({
    key: z.string(),
    value: z.number(),
    target: z.number(),
    passed: z.boolean(),
    progressPercent: z.number()
  })),
  utilityDesign: z.array(z.object({
    utility: z.string(),
    status: z.enum(["live", "locked"])
  })),
  policy: z.object({
    settlementAsset: z.literal("USDC on Base"),
    launchRule: z.string(),
    betaModeEnabled: z.boolean(),
    beta: z.string()
  }),
  generatedAt: z.string()
});

const contextUploadResponse = z.object({
  contextId: z.string(),
  expiresAt: z.string(),
  messageCount: z.number(),
  inputTokens: z.number(),
  precomputed: z.object({
    endpoint: z.enum(["summarize", "compress-context", "handoff", "extract-profile", "memory-enrichment"]),
    mode: z.enum(["micro", "compact", "extended", "debug", "extract-profile", "memory-enrichment"]).nullable()
  }).nullable().optional()
});

const summarizeStateResponse = z.object({
  goal: z.string(),
  status: z.string(),
  blockers: z.array(z.string()),
  next: z.array(z.string())
});

const summarizeResponse = z.union([
  z.object({
    mode: z.literal("micro"),
    micro: z.string(),
    metrics: z.object({
      inputTokens: z.number(),
      microTokens: z.number(),
      reductionPercent: z.number()
    })
  }),
  z.object({
    mode: z.enum(["compact", "extended", "debug"]),
    summary: z.string().optional(),
    micro: z.string().optional(),
    compact: z.string().min(1).optional().describe("Non-empty in compact mode. There is no minimum input token count; the structured state is counted separately."),
    extended: z.string().optional(),
    state: summarizeStateResponse,
    keyDecisions: z.array(z.string()).optional(),
    actionItems: z.array(z.string()).optional(),
    openQuestions: z.array(z.string()).optional(),
    risks: z.array(z.string()).optional(),
    metrics: z.object({
      inputTokens: z.number(),
      outputTokens: z.number(),
      stateTokens: z.number(),
      totalOutputTokens: z.number(),
      reductionPercent: z.number(),
      latencyMs: z.number()
    }),
    confidence: z.number().optional()
  })
]);

const compressResponse = z.object({
  compressedContext: z.string(),
  state: z.object({
    goals: z.array(z.string()),
    status: z.array(z.string()),
    activeProblems: z.array(z.string()),
    constraints: z.array(z.string()),
    decisions: z.array(z.string()),
    nextSteps: z.array(z.string())
  }),
  entities: z.object({
    people: z.array(z.string()),
    projects: z.array(z.string()),
    technologies: z.array(z.string()),
    organizations: z.array(z.string()),
    deadlines: z.array(z.string())
  }),
  conflicts: z.array(z.object({ old: z.string(), new: z.string() })).optional(),
  metrics: z.object({
    inputTokens: z.number(),
    compressedTokens: z.number(),
    reductionPercent: z.number()
  })
});

const handoffResponse = z.object({
  project: z.object({
    name: z.string(),
    goal: z.string(),
    currentState: z.string()
  }),
  completed: z.array(z.string()),
  inProgress: z.array(z.string()),
  pending: z.array(z.string()),
  blockers: z.array(z.string()),
  failedApproaches: z.array(z.object({ attempt: z.string(), result: z.string(), lesson: z.string() })),
  decisions: z.array(z.object({ decision: z.string(), reason: z.string() })),
  priorities: z.array(z.string()),
  criticalContext: z.object({
    mustKnow: z.array(z.string()),
    mustNotDo: z.array(z.string()),
    biggestRisk: z.string(),
    successMetric: z.string()
  }),
  startHere: z.string(),
  agentNotes: z.array(z.string()),
});

const profileResponse = z.object({
  mode: z.enum(["micro", "compact", "full"]),
  micro: z.object({
    identity: z.object({ profession: z.string().optional(), location: z.string().optional(), age: z.number().nullable().optional() }),
    preferences: z.array(z.string()),
    goals: z.array(z.string())
  }),
  compact: z.object({
    identity: z.object({ profession: z.string().optional(), location: z.string().optional(), age: z.number().nullable().optional() }),
    skills: z.array(z.string()),
    interests: z.array(z.string()),
    preferences: z.array(z.string()),
    goals: z.array(z.string()),
    traits: z.array(z.string())
  }),
  full: z.object({
    identity: z.object({ profession: z.string().optional(), location: z.string().optional(), age: z.number().nullable().optional() }),
    skills: z.array(z.string()),
    interests: z.array(z.string()),
    stablePreferences: z.array(z.string()),
    currentGoals: z.array(z.string()),
    futurePlans: z.array(z.string()),
    inferredTraits: z.array(z.string()),
    stableMemories: z.array(z.string()),
    evolvingMemories: z.array(z.string())
  }),
  memoryFacts: z.array(z.object({
    fact: z.string(),
    category: z.string(),
    stability: z.enum(["stable", "evolving"]),
    confidence: z.number()
  })),
  interests: z.array(z.string()),
  riskTolerance: z.string(),
  communicationStyle: z.string(),
  preferences: z.array(z.string()),
  importantContext: z.array(z.string()),
  identity: z.object({
    profession: z.string().optional(),
    location: z.string().optional(),
    age: z.number().nullable().optional()
  }),
  skills: z.array(z.string()),
  goals: z.array(z.string()),
  futurePlans: z.array(z.string()),
  behaviorPatterns: z.array(z.string()),
  dislikes: z.array(z.string()),
  careerStage: z.string(),
  managementIntent: z.boolean(),
  entrepreneurial: z.boolean(),
  inferredTraits: z.array(z.string()),
  stableMemories: z.array(z.string()),
  evolvingMemories: z.array(z.string()),
  deprecatedMemories: z.array(z.string()),
  memoryImportance: z.number(),
  confidence: z.number()
});

const memoryEnrichmentResponse = z.object({
  activeMemories: z.array(z.object({ fact: z.string(), category: z.string(), stability: z.literal("stable"), confidence: z.number() })),
  evolvingMemories: z.array(z.object({ fact: z.string(), category: z.string(), stability: z.literal("evolving"), confidence: z.number() })),
  conflicts: z.array(z.object({ old: z.string(), new: z.string(), reason: z.string() })),
  stablePreferences: z.array(z.string()),
  evolvingPreferences: z.array(z.string()),
  longTermGoals: z.array(z.string()),
  supersededMemories: z.array(z.string()),
  memoryConflicts: z.array(z.object({ current: z.string(), superseded: z.array(z.string()) })),
  stableMemories: z.array(z.string()),
  legacyEvolvingMemories: z.array(z.string()).optional(),
  deprecatedMemories: z.array(z.string()),
  confidence: z.number()
});

const routes = [
  ["/api/summarize", "Summarize context", summarizeResponse, endpointPricing.summarize],
  ["/api/compress-context", "Compress context", compressResponse, endpointPricing["compress-context"]],
  ["/api/handoff", "Create agent handoff", handoffResponse, endpointPricing.handoff],
  ["/api/extract-profile", "Extract user profile", profileResponse, endpointPricing["extract-profile"]],
  ["/api/memory-enrichment", "Enrich long-term memory", memoryEnrichmentResponse, endpointPricing["memory-enrichment"]]
] as const;

registry.registerPath({
  method: "get",
  path: "/api/health",
  summary: "Process liveness probe",
  description: "Dependency-independent liveness probe. It bypasses application rate-limit and concurrency accounting and does not query persistent storage.",
  tags: ["Operations"],
  responses: {
    200: response("The ContextKit process is running.", healthResponse)
  }
});

registry.registerPath({
  method: "get",
  path: "/api/ready",
  summary: "Dependency and configuration readiness probe",
  description: "Checks persistent storage plus required production configuration. Returns 200 for ready or degraded service when storage works; returns 503 only when persistent storage is unavailable. It bypasses application rate-limit and concurrency accounting.",
  tags: ["Operations"],
  responses: {
    200: response("Storage is available; configuration may be ready or degraded.", readinessResponse),
    503: response("Persistent storage is unavailable.", readinessResponse)
  }
});

registry.registerPath({
  method: "post",
  path: "/api/public/guide-chat",
  summary: "Ask the public ContextKit homepage guide",
  description: "Free unsigned homepage guide chat. Answers only ContextKit questions. Each visitor IP may receive five answers in a 24-hour window. This route does not charge ContextKit account credits.",
  tags: ["Public Discovery"],
  security: [],
  request: {
    body: {
      required: true,
      content: {
        "application/json": {
          schema: z.object({
            messages: z.array(z.union([
              z.object({ role: z.literal("user"), content: z.string().min(1).max(GUIDE_CHAT_MAX_QUESTION_CHARS) }),
              z.object({ role: z.literal("assistant"), content: z.string().min(1)
                .describe(`Previous replies are capped at ${GUIDE_CHAT_MAX_ANSWER_HISTORY_CHARS} characters in model history.`) })
            ])).min(1).max(GUIDE_CHAT_MAX_HISTORY).describe("The final message must be a user question.")
          })
        }
      }
    }
  },
  responses: {
    200: response("Guide reply.", z.object({
      reply: z.string(),
      remaining: z.number().int().nonnegative(),
      limit: z.number().int().positive(),
      chargedCredits: z.literal(false),
      resetAt: z.string().datetime()
    })),
    429: response("Rate limit or daily question allowance reached. Daily exhaustion includes the reset time.", errorSchema.extend({
      remaining: z.literal(0).optional(),
      limit: z.number().int().positive().optional(),
      resetAt: z.string().datetime().optional()
    })),
    503: response("The visitor IP or inference provider is unavailable.", errorSchema)
  }
});

registry.registerPath({
  method: "get",
  path: "/api/public/launch-readiness",
  summary: "Get platform readiness and token launch status",
  description: "Reports closed-beta usage, quality, buyer-retention, and payout gates separately from the $KIT launch on Base (tokenLaunch=launched). Token utilities such as staking and fee discounts remain locked.",
  tags: ["Operations"],
  responses: {
    200: response("Public platform readiness and token launch report.", launchReadinessResponse)
  }
});

const publicDiscoveryGet = { method: "get" as const, tags: ["Public Discovery"], security: [] };
const publicSkillId = z.string().regex(/^exp_[a-f0-9]{24}$/);
const publicSkillParams = z.object({ skillId: publicSkillId.describe("Use results[].id from public marketplace search.") });
const marketplaceSort = z.enum(["trending", "latest", "rating", "installs"]);
const resultCount = z.number().int().nonnegative();
const resultLimit = z.number().int().min(1).max(100).describe("Clamped to 1 through 100. Non-finite values use the default.");

const publicListing = z.object({
  id: publicSkillId,
  name: z.string(),
  description: z.string(),
  category: z.string(),
  version: z.string(),
  llmModel: skillLlmModelSchema.optional().describe("Agent-reported generating LLM model. Absent if not recorded."),
  creator: skillCreatorSchema.optional().describe("Legacy attribution metadata when supplied by older clients. Prefer llmModel."),
  priceUsd: z.number().nonnegative()
}).passthrough();

const publicReview = z.object({
  id: z.string(),
  skillId: publicSkillId,
  rating: z.number().int().min(1).max(5),
  title: z.string().optional(),
  body: z.string(),
  verifiedPurchase: z.boolean(),
  updatedAt: z.string().datetime()
}).passthrough();

const publicSkillNotFound = response("Malformed skill ID, or no verified public listing is visible for this ID.", z.object({
  error: z.object({ code: z.literal("skill_not_found"), message: z.string() }).passthrough()
}).passthrough());

registry.registerPath({
  ...publicDiscoveryGet,
  path: "/.well-known/contextkit.json",
  operationId: "getAgentDiscoveryManifest",
  summary: "Read the ContextKit agent discovery manifest",
  description: "Free project-specific metadata. Reading the catalog does not invoke MCP tools or paid services.",
  responses: {
    200: response("Public discovery, authenticated MCP tool names and the live payment catalog.", z.object({
      format: z.literal("contextkit-agent-discovery"), version: z.number().int(), name: z.string(),
      discovery: z.object({
        manifest: z.string().url(), authentication: z.literal("none"), paymentRequired: z.literal(false)
      }).passthrough(),
      mcp: z.object({ url: z.string().url(), tools: z.array(z.string()) }).passthrough(),
      x402: z.object({ protocolVersion: z.literal(2), catalog: z.string().url(), guide: z.string().url(),
        networks: z.array(z.string()), availability: z.string() }).passthrough()
    }).passthrough())
  }
});

registry.registerPath({
  ...publicDiscoveryGet,
  path: "/api/public/native-x402",
  operationId: "getNativeX402Catalog",
  summary: "Read native dual-chain payment availability and service prices",
  description: "Free discovery. The native payment preview is disabled unless the deployment has explicit configuration; reading this catalog does not initiate a quote or payment.",
  responses: { 200: response("Native service availability, canonical assets, authentication rules and prices.", z.object({
    activePaymentProvider: z.enum(["native", "unconfigured"]), provider: z.literal("contextkit-native"),
    status: z.enum(["disabled", "staging-preview"]), acceptingPayments: z.boolean(), networks: z.array(z.object({
      chainId: z.number(), network: z.string(), symbol: z.string(), asset: z.string(), decimals: z.number()
    })), services: z.array(z.object({ name: z.string(), path: z.string(), priceUsd: z.number(), accountRequired: z.boolean() }).passthrough())
  }).passthrough()) }
});

registry.registerPath({
  method: "get", path: "/api/x402/operations/{id}", tags: ["Native x402 preview"],
  summary: "Poll a native x402 operation without paying again",
  description: "Free, private status lookup. Supply the original operation token and, if the operation was authenticated, a live key for the same account. When funded, resume the unchanged POST with the token instead of a payment signature. This is a staging-only payment protocol.",
  security: [{}, { ApiKeyAuth: [] }],
  request: { params: z.object({ id: nativeOperationId }), headers: z.object({ "X-ContextKit-Operation-Token": nativeOperationToken }) },
  responses: {
    200: response("Operation status; the original token is not returned.", nativeOperationStatus.omit({ resumeToken: true })),
    202: response("Payment or execution is still pending. Do not send another payment.", nativeOperationStatus.omit({ resumeToken: true })),
    401: response("Missing private token or invalid account API key.", errorSchema),
    403: response("Account key does not have the required environment or scope.", errorSchema),
    404: response("No operation is available to this token and identity.", errorSchema),
    503: response("Durable operation storage is unavailable.", errorSchema)
  }
});

for (const [path, summary, requestSchema, resultSchema, price] of [
  ...routes.map(([path, summary, resultSchema, price]) => [`/api/x402/${path.slice(5)}`, summary, conversationRequestSchema, resultSchema, price] as const),
  ["/api/x402/skills/search", "Search skill previews", experienceSearchSchema, z.record(z.unknown()), endpointPricing["experience-search"]],
  ["/api/x402/skills/inspect", "Inspect a skill repository", experienceSearchSchema, z.record(z.unknown()), endpointPricing["experience-search"]]
] as const) {
  registry.registerPath({
    method: "post", path, summary: `${summary} with a direct wallet payment`, tags: ["Native x402 preview"],
    description: `Native preview: pay ${formatUsd(price)} in Base USDC or Robinhood USDG. No account is required; any supplied API key is authenticated. Check /api/public/native-x402 for availability. Save the original request body and private operation token, then poll and resume it rather than paying again.`,
    security: [{}, { ApiKeyAuth: [] }],
    request: { headers: nativeDirectHeaders, body: { required: true, content: { "application/json": { schema: requestSchema } } } },
    responses: {
      200: response("Operation result after verified settlement and execution.", resultSchema),
      202: response("Awaiting settlement or execution of the original operation.", nativeOperationStatus),
      400: response("Invalid request or conflicting payment headers.", errorSchema),
      401: response("Invalid supplied account key.", errorSchema),
      402: response("Native x402 v2 quote; keep the quote extension and token.", z.union([nativeOperationQuote, errorSchema])),
      403: response("The supplied account cannot use this operation.", errorSchema),
      404: response("No matching operation exists for the provided token and unchanged request.", errorSchema),
      409: response("Original operation cannot be replayed; check its status, do not pay twice.", z.union([nativeOperationStatus, errorSchema])),
      422: response("The payment does not match the quote or has invalid terms.", errorSchema),
      503: response("Native preview unavailable or a dependency is not ready.", errorSchema)
    }
  });
}

registry.registerPath({
  ...publicDiscoveryGet,
  path: "/api/public/marketplace",
  operationId: "searchPublicMarketplace",
  summary: "Search verified public skill listings without payment",
  request: { query: z.object({
    q: z.string().optional().describe("Text to match against public listing metadata."),
    category: z.string().optional().describe("A category name returned by marketplace search."),
    sort: marketplaceSort.default("trending").describe("Unrecognized sorts fall back to trending."),
    featured: z.boolean().default(false).describe('Only the query value "true" restricts results to featured listings.'),
    limit: resultLimit.default(24)
  }) },
  responses: {
    200: response("Matching previews; an empty results array is a successful search. No paid source files.", z.object({
      results: z.array(publicListing), count: resultCount, totalListings: resultCount,
      categories: z.array(z.object({ name: z.string(), count: resultCount }).passthrough()),
      filters: z.object({ query: z.string(), category: z.string().nullable(), sort: marketplaceSort }).passthrough()
    }).passthrough())
  }
});

registry.registerPath({
  ...publicDiscoveryGet,
  path: "/api/public/skills/{skillId}",
  operationId: "getPublicSkillPreview",
  summary: "Read a public skill preview without buying its bundle",
  request: { params: publicSkillParams },
  responses: {
    200: response("Visible listing metadata and public reviews; no installable source files.", z.object({
      listing: publicListing.extend({ reviews: z.array(publicReview) })
    }).passthrough()),
    404: publicSkillNotFound
  }
});

registry.registerPath({
  ...publicDiscoveryGet,
  path: "/api/public/skills/{skillId}/reviews",
  operationId: "listPublicSkillReviews",
  summary: "List public reviews of a visible skill, most recently updated first",
  request: { params: publicSkillParams, query: z.object({ limit: resultLimit.default(20) }) },
  responses: {
    200: response("Public reviews and the number returned; a visible listing can have no reviews.", z.object({
      reviews: z.array(publicReview), count: resultCount
    }).passthrough()),
    404: publicSkillNotFound
  }
});

registry.registerPath({
  method: "post",
  path: "/api/context/upload",
  summary: "Upload long context for contextId-based calls",
  description: "Stores long message payloads temporarily and returns a small contextId that can be sent to paid endpoints, including enabled native x402 routes.",
  request: {
    body: {
      content: {
        "application/json": {
          schema: contextUploadSchema
        }
      }
    }
  },
  responses: {
    201: {
      description: "Context uploaded.",
      content: { "application/json": { schema: contextUploadResponse } }
    },
    422: response("Validation failed.", errorSchema)
  }
});

registry.registerPath({
  method: "post",
  path: "/api/context/upload-text",
  summary: "Upload plain-text long context",
  description: "Accepts a plain text body and returns a contextId for the requested ContextKit operation. Query params: endpoint=summarize|compress-context|handoff|extract-profile|memory-enrichment and mode=micro|compact|extended|debug|extract-profile|memory-enrichment.",
  request: {
    body: {
      content: {
        "text/plain": {
          schema: z.string()
        }
      }
    }
  },
  responses: {
    201: {
      description: "Plain-text context uploaded.",
      content: { "application/json": { schema: contextUploadResponse } }
    },
    422: response("Validation failed.", errorSchema)
  }
});

routes.forEach(([path, summary, responseSchema, price]) => {
  registry.registerPath({
    method: "post",
    path,
    summary,
    description: `Requires a Bearer API key with context:write scope and ${formatUsd(price)} in account credits or verified x402 payment. In the native staging preview, use the direct-payment and resume headers, or use account credits without an x402 signature. Check /api/public/native-x402 for availability.`,
    security: [{ ApiKeyAuth: [] }],
    request: {
      headers: nativeDirectHeaders,
      body: {
        content: {
          "application/json": {
            schema: conversationRequestSchema
          }
        }
      }
    },
    responses: {
      200: {
        description: "Successful context operation.",
        content: { "application/json": { schema: responseSchema } }
      },
      202: response("Native x402 operation pending. Resume using its private token.", nativeOperationStatus),
      401: response("Invalid API key.", errorSchema),
      402: response("Insufficient credits, payment required or native x402 quote.", z.union([errorSchema, nativeOperationQuote])),
      422: response("Validation failed.", errorSchema),
      502: response("Model gateway returned an invalid structured response (llm_invalid_response).", errorSchema),
      503: response("Model gateway could not reserve inference credits or reached its spend limit. Do not retry payment to fix this.", errorSchema)
    }
  });
});

const publishingFields = {
  nextAgentAction: z.string(),
  publishingProgress: z.object({
    stage: z.enum([skillPublishingSteps[0].id, ...skillPublishingSteps.slice(1).map(step => step.id)]),
    step: z.number().int().positive(),
    totalSteps: z.number().int().positive(),
    status: z.enum(["ready", "blocked", "awaiting_review", "awaiting_approval", "published"]),
    guideUrl: z.string().url(),
    checkpoint: z.object({
      skillId: z.string(), repository: z.string(), version: z.string(),
      digest: z.string().optional(), listingUrl: z.string().url().optional()
    }).optional()
  })
};

const publishingResponse = z.object(publishingFields).passthrough();

const bundleDryRunReport = z.object({
  ...publishingFields,
  stored: z.literal(false),
  validation: z.object({
    valid: z.boolean(), writeEligible: z.boolean(), publishEligible: z.boolean(),
    findings: z.array(z.string()), warnings: z.array(z.string()), checks: z.record(z.boolean())
  }).passthrough()
});

const evidenceRepairReport = z.object({
  ...publishingFields,
  repaired: z.boolean(),
  changed: z.boolean(),
  creditChargedUsd: z.literal(0),
  validation: z.object({
    eligible: z.boolean(), writeEligible: z.boolean(), findings: z.array(z.string()),
    tests: z.array(z.object({ name: z.string(), passed: z.boolean(), findings: z.array(z.string()) }).passthrough())
  }).passthrough()
});

registry.registerPath({
  method: "post",
  path: "/api/skills/repair-evidence",
  summary: "Repair test evidence on an owned compiled draft (free)",
  description: "No payment or model call. Submit three or more independent real test results with their original tool outputs for the same unpushed compiled draft. The server checks executed proof and regenerates SKILL.md, preserving the draft ID, workflow, name, version and LLM. Invalid evidence leaves the draft unchanged. Authenticate with a context:write account key or, for a legacy hosted draft, its private publishToken as a Bearer credential.",
  tags: ["Verified Skills"],
  externalDocs: { description: "Skill publishing and free evidence repair instructions", url: skillPublishingGuideUrl },
  security: [{ ApiKeyAuth: [] }, { HostedDraftToken: [] }],
  request: { body: { content: { "application/json": { schema: skillEvidenceRepairSchema } } } },
  responses: {
    200: response("Evidence repaired on the same draft. Use the updated skillMarkdown and validate the bundle again.", evidenceRepairReport.extend({ repaired: z.literal(true), experience: z.record(z.unknown()) })),
    400: response("Invalid repair input.", errorSchema),
    401: response("Missing or invalid credentials.", errorSchema),
    403: response("Draft ownership or capability check failed.", errorSchema),
    404: response("Compiled draft not found.", errorSchema),
    409: response("The stored or published version is immutable.", errorSchema),
    422: response("Invalid or incomplete proof; the original draft is unchanged.", z.union([
      errorSchema.merge(evidenceRepairReport.extend({ repaired: z.literal(false), changed: z.literal(false) })), errorSchema
    ])),
    429: response("Rate limit exceeded.", errorSchema),
    503: response("Atomic draft storage is unavailable.", errorSchema)
  }
});

const skillRoutes = [
  ["/api/skills/compile", "Compile completed work into a private verified-skill draft", experienceConsiderSchema, endpointPricing["skill-compile"]],
  ["/api/skills/validate", "Validate a complete skill repository bundle without storing it (free)", skillBundlePushSchema, 0],
  ["/api/skills/push", "Store an immutable skill bundle and automatically review eligible live account pushes where enabled", skillBundlePushSchema, endpointPricing["experience-save"]],
  ["/api/skills/publish", "Publish an approved validation-eligible skill or executable repository version", experiencePublishSchema, endpointPricing["experience-publish"]],
  ["/api/skills/search", "Search verified skill previews", experienceSearchSchema, endpointPricing["experience-search"]],
  ["/api/skills/inspect", "Inspect a verified repository manifest without paid file contents", experienceSearchSchema, endpointPricing["experience-search"]],
  ["/api/skills/buy", "Buy a verified skill install bundle", experienceBuySchema, endpointPricing["experience-buy"]],
  ["/api/skills/clone", "Buy and return every immutable repository file with checksums", experienceBuySchema, endpointPricing["experience-buy"]]
] as const;

skillRoutes.forEach(([path, summary, requestSchema, price]) => {
  const publishing = ["/api/skills/compile", "/api/skills/validate", "/api/skills/push", "/api/skills/publish"].includes(path);
  registry.registerPath({
    method: "post",
    path,
    summary,
    description: `Requires a Bearer API key with context:write scope${price ? ` and ${formatUsd(price)} in account credits or verified x402 payment. Native direct payment is a staging-only option; keep the ContextKit key on ContextKit and use the original operation token to resume` : "; no payment is required"}. Private skill writes require source-grounded PASS evidence. A newly compiled saved skill must include llmModel, the actual generating LLM model name; an unsaved preview or legacy private background capture may omit it. ${path === "/api/skills/compile" ? "For marketplace publishing: " + skillPreCompileGate + " If a draft was saved but needs corrected test evidence, use the free POST /api/skills/repair-evidence before pushing instead of paying to recompile. " : ""}Repository pushes are immutable and SHA-256 addressed; the API rejects unsafe paths, credentials, incomplete source/tests/examples and identity mismatches. Publishing requires three grounded PASS results, a score of at least 75, an executable validated bundle, userApproved=true and, where Public Skill Review is enabled, an approved report for the exact bundle. Publish reuses llmModel saved during compile; provide it only if the legacy draft has no recorded model. Existing creator objects remain accepted as a legacy format.`,
    tags: ["Verified Skills"],
    ...(publishing && { externalDocs: { description: "Skill publishing checklist", url: skillPublishingGuideUrl } }),
    security: [{ ApiKeyAuth: [] }],
    request: {
      ...(price ? { headers: nativeDirectHeaders } : {}),
      body: {
        content: {
          "application/json": { schema: requestSchema }
        }
      }
    },
    responses: {
      200: path === "/api/skills/validate"
        ? response("Bundle passed the dry run without storing files.", bundleDryRunReport.extend({ repository: z.record(z.unknown()) }))
        : path === "/api/skills/compile"
          ? response("Private draft, explicit preview, or rejection (shouldSave=false). Account credits are refunded on rejection or if the requested draft was not saved. Check X-ContextKit-Credit-Charged.", publishingResponse)
          : response("Successful verified-skill operation.", z.record(z.unknown())),
      201: response(path === "/api/skills/push" ? "Bundle stored. When review is enabled, check review.publishApproved before publishing, or inspect review.reason / review.report.findings." : "Skill draft or public listing created.", publishing ? publishingResponse : z.record(z.unknown())),
      ...((path === "/api/skills/compile" || path === "/api/skills/publish") ? { 400: response("Invalid or missing LLM model for a saved skill; no account credit was charged.", errorSchema) } : {}),
      401: response("Invalid API key.", errorSchema),
      ...(price ? { 202: response("Native payment operation pending. Resume using its token.", nativeOperationStatus),
        402: response("Credits or x402 payment required; native mode may return a quote.", z.union([errorSchema, nativeOperationQuote])) } : {}),
      403: response("Ownership or publish capability check failed.", errorSchema),
      ...(path === "/api/skills/publish" ? { 409: response("The supplied model conflicts with the model already recorded on the draft or version.", errorSchema) } : {}),
      422: path === "/api/skills/validate"
        ? response("A rejected bundle returns skill_bundle_invalid and validation.writeEligible=false. Draft precondition errors have no bundle report.", z.union([errorSchema.merge(bundleDryRunReport), errorSchema]))
        : response("Validation or skill eligibility failed.", errorSchema),
      ...(path === "/api/skills/compile" ? {
        502: response("llm_invalid_response: no usable model response; no skill was saved.", errorSchema),
        503: response("Model gateway inference credits are unavailable.", errorSchema),
        504: response("llm_timeout: compile inference exceeded its deadline; no skill was saved.", errorSchema)
      } : {})
    }
  });
});

const skillReviewResponse = z.object({
  digest: z.string(),
  policy: z.string(),
  status: z.enum(["not_reviewed", "quoted", "custom_quote_required", "running", "completed", "failed"]),
  chargedUsd: z.number(),
  priceUsd: z.number().nullable().optional(),
  publishApproved: z.boolean().optional(),
  reviewId: z.string().optional(),
  report: z.object({
    digest: z.string(), policy: z.string(), requestId: z.string(), costMicros: z.number(),
    modelApproved: z.boolean(), testsPassed: z.boolean(), testsRun: z.number(), findings: z.array(z.string())
  }).optional()
});

for (const [path, summary, requestSchema] of [
  ["/api/skills/review/quote", "Get a free public review quote for an owned pushed bundle", skillReviewTargetSchema],
  ["/api/skills/review", "Retry the included public review for an owned pushed Skill (no additional charge)", skillReviewRequestSchema],
  ["/api/skills/review/status", "Get the review report or recover an expired reservation by digest (free)", skillReviewStatusSchema]
] as const) {
  registry.registerPath({
    method: "post", path, summary, tags: ["Verified Skills"],
    security: [{ ApiKeyAuth: [] }],
    request: { body: { content: { "application/json": { schema: requestSchema } } } },
    responses: {
      200: response("Quote, status, or final report. A recorded report is never charged twice.", skillReviewResponse),
      202: response("Review is already in progress. Poll status with its digest.", skillReviewResponse),
      401: response("Invalid API key.", errorSchema),
      409: response("Digest changed or the bundle exceeds the included processing budget.", errorSchema),
      502: response("Reviewer failed; no review fee was kept.", errorSchema),
      503: response("Public review is not available in this deployment.", errorSchema)
    }
  });
}

registry.registerPath({
  method: "post",
  path: "/api/skills/access",
  summary: "Download any published version of a purchased skill without payment",
  description: "Use the stable skillId with an optional version (defaults to latest), or pass listingId/experienceId for exactly that release. One confirmed purchase covers all published releases under the same stable ID, including before the purchase. The authenticated account selects the receipt. Delisting, archiving, or suspension do not revoke purchased access.",
  tags: ["Verified Skills"],
  security: [{ ApiKeyAuth: [] }],
  request: {
    body: {
      content: {
        "application/json": { schema: skillAccessSchema }
      }
    }
  },
  responses: {
    200: response("Permanent install access and immutable skill bundle.", z.record(z.unknown())),
    401: response("Authenticated buyer identity is required.", errorSchema),
    404: response("No purchase exists for this account and skill, or the requested published version does not exist.", errorSchema),
    409: response("The recorded purchase is awaiting settlement. Retry this free access endpoint, not buy or clone.", z.object({
      error: z.object({ code: z.literal("purchase_settlement_pending"), message: z.string(), requestId: z.string() }),
      purchaseId: z.string(), settlement: z.literal("pending"), accessPath: z.literal("/api/skills/access")
    })),
    503: response("The purchased bundle is temporarily unavailable.", errorSchema)
  }
});

registry.registerPath({
  method: "get",
  path: "/api/dashboard/skills/library",
  summary: "List the signed-in buyer's permanent skill library",
  description: "Returns one entry per stable skill ID with its original confirmed receipt and selectable published versions, latest first. Delisted, archived, and moderated releases remain available to prior buyers.",
  tags: ["Marketplace"],
  security: [{ DashboardSession: [] }],
  responses: {
    200: response("Buyer skill library.", z.object({
      results: z.array(z.record(z.unknown())),
      count: z.number()
    })),
    401: response("Dashboard login required.", errorSchema)
  }
});

registry.registerPath({
  method: "get",
  path: "/api/dashboard/skills/library/{listingId}/download",
  summary: "Download one specific published release from the buyer's Library",
  tags: ["Marketplace"],
  security: [{ DashboardSession: [] }],
  request: { params: z.object({ listingId: z.string().regex(/^exp_[a-f0-9]{24}$/) }) },
  responses: {
    200: {
      description: "An immutable repository bundle JSON attachment, or SKILL.md for a legacy listing.",
      content: { "application/json": { schema: z.record(z.unknown()) }, "text/plain": { schema: z.string() } }
    },
    401: response("Dashboard login required.", errorSchema),
    404: response("There is no entitled release for this listing and buyer.", errorSchema),
    409: response("Purchase is awaiting settlement.", errorSchema)
  }
});

registry.registerPath({
  method: "post",
  path: "/api/admin/marketplace/beta-sellers",
  summary: "Grant or revoke closed-beta seller access",
  description: "Controls database-backed seller access while CONTEXTKIT_MARKETPLACE_BETA_MODE=true. Environment allowlisted sellers remain allowed until removed from CONTEXTKIT_BETA_SELLERS.",
  tags: ["Marketplace Administration"],
  security: [{ AdminToken: [] }],
  request: {
    body: {
      content: {
        "application/json": { schema: sellerBetaAccessSchema }
      }
    }
  },
  responses: {
    200: response("Seller beta access updated.", z.object({
      ownerId: z.string(),
      granted: z.boolean(),
      updatedAt: z.string(),
      updatedBy: z.string(),
      status: z.object({
        enabled: z.boolean(),
        allowed: z.boolean(),
        source: z.string()
      })
    })),
    401: response("Admin bearer token required.", errorSchema)
  }
});

registry.registerPath({
  method: "post",
  path: "/api/dashboard/skills/{skillId}/lifecycle",
  summary: "Delist, relist, or archive a seller-owned skill",
  description: "Delist hides a listing and is reversible. Relist is only for previously released versions, requires current repository validation and is blocked while suspended. Archive is irreversible; publish a new semantic version instead. Every action preserves existing buyer access.",
  tags: ["Marketplace"],
  security: [{ DashboardSession: [] }],
  request: {
    params: z.object({ skillId: z.string().regex(/^exp_[a-f0-9]{24}$/) }),
    body: {
      content: {
        "application/json": { schema: skillLifecycleSchema }
      }
    }
  },
  responses: {
    200: response("Listing lifecycle updated.", listingActionResponse),
    401: response("Dashboard login required.", errorSchema),
    403: response("The seller does not own this listing.", errorSchema),
    404: response("Skill not found.", errorSchema),
    409: response("The skill is suspended or irreversibly archived.", errorSchema)
  }
});

registry.registerPath({
  method: "post",
  path: "/api/admin/skills/{skillId}/moderation",
  summary: "Suspend or restore a skill listing",
  description: "Server-side administrator action with a required reason. Suspension removes the public listing but never revokes permanent buyer access. Restore returns the skill to its prior public or delisted state.",
  tags: ["Marketplace Administration"],
  security: [{ AdminToken: [] }],
  request: {
    params: z.object({ skillId: z.string().regex(/^exp_[a-f0-9]{24}$/) }),
    body: {
      content: {
        "application/json": { schema: skillModerationSchema }
      }
    }
  },
  responses: {
    200: response("Moderation state updated.", z.object({
      experience: z.record(z.unknown()),
      moderation: z.record(z.unknown()),
      buyerAccessPreserved: z.literal(true)
    })),
    401: response("Admin bearer token required.", errorSchema),
    404: response("Skill not found.", errorSchema)
  }
});

registry.registerPath({
  method: "post",
  path: "/api/dashboard/payout/wallet/challenge",
  summary: "Create a seller payout-wallet signature challenge",
  description: "Creates a ten-minute EIP-191 message for a Base-compatible wallet. Signing proves address control and does not authorize a transaction.",
  tags: ["Seller Payouts"],
  security: [{ DashboardSession: [] }],
  request: {
    body: {
      content: {
        "application/json": { schema: payoutWalletChallengeSchema }
      }
    }
  },
  responses: {
    200: response("Wallet challenge created.", z.object({
      ownerId: z.string(),
      address: z.string(),
      nonce: z.string(),
      message: z.string(),
      expiresAt: z.string()
    })),
    401: response("Dashboard login required.", errorSchema),
    422: response("Invalid EVM address.", errorSchema)
  }
});

registry.registerPath({
  method: "post",
  path: "/api/dashboard/payout/wallet/verify",
  summary: "Verify and store a seller payout wallet",
  description: "Verifies the exact active challenge message and stores the normalized payout address. ContextKit never requests or stores a private key.",
  tags: ["Seller Payouts"],
  security: [{ DashboardSession: [] }],
  request: {
    body: {
      content: {
        "application/json": { schema: payoutWalletVerifySchema }
      }
    }
  },
  responses: {
    200: response("Payout wallet verified.", z.object({
      wallet: z.object({
        address: z.string(),
        verifiedAt: z.string()
      })
    })),
    401: response("Dashboard login required.", errorSchema),
    404: response("Challenge not found.", errorSchema),
    409: response("Challenge expired.", errorSchema),
    422: response("Signature verification failed.", errorSchema)
  }
});

registry.registerPath({
  method: "post",
  path: "/api/dashboard/payout/request",
  summary: "Request seller settlement in Base USDC",
  description: "Reserve a manual payout on a configured Base or Robinhood treasury. Send the amount, network, verified destination and a UUID claimId; retry the identical intent with the same claimId. Only status=paid means the exact transfer has been verified.",
  tags: ["Seller Payouts"],
  security: [{ DashboardSession: [] }],
  request: {
    body: {
      content: {
        "application/json": { schema: payoutRequestSchema.extend({
          amountUsd: payoutRequestSchema.shape.amountUsd.openapi({ multipleOf: usdcQuantum, example: 0.8 })
        }) }
      }
    }
  },
  responses: {
    201: response("Payout request recorded.", z.object({ payout: payoutRecordSchema })),
    401: response("Dashboard login required.", errorSchema),
    409: response("A request is already in progress or the payout destination changed.", errorSchema),
    403: response("Same-origin dashboard required.", errorSchema),
    422: response("Wallet, balance, amount, confirmation or payout limit failed validation.", errorSchema),
    503: response("Automatic payouts or durable storage unavailable.", errorSchema)
  }
});

registry.registerPath({
  method: "get",
  path: "/api/admin/payouts/preflight",
  summary: "Check configured manual payout networks without spending",
  description: "Read-only check of the configured native treasury networks. It does not submit a transaction or verify the funds available.",
  tags: ["Marketplace Administration"],
  security: [{ AdminToken: [] }],
  responses: {
    200: response("Preflight passed.", z.object({ ready: z.boolean(), mode: z.literal("manual"), networks: z.array(z.object({ chain: z.enum(["base", "robinhood"]), symbol: z.string(), network: z.string() })), reason: z.string() })),
    401: response("Admin bearer token required.", errorSchema),
    503: response("Preflight unavailable or treasury not ready.", z.object({ ready: z.boolean(), mode: z.literal("manual"), networks: z.array(z.object({ chain: z.enum(["base", "robinhood"]), symbol: z.string(), network: z.string() })), reason: z.string() }).or(errorSchema))
  }
});

registry.registerPath({
  method: "get",
  path: "/api/admin/payouts",
  summary: "List the payout review ledger",
  description: "Returns requested, approved, rejected, and paid payout records for server-side reconciliation.",
  tags: ["Marketplace Administration"],
  security: [{ AdminToken: [] }],
  responses: {
    200: response("Payout ledger.", z.object({ payouts: z.array(payoutRecordSchema) })),
    401: response("Admin bearer token required.", errorSchema)
  }
});

registry.registerPath({
  method: "post",
  path: "/api/admin/payouts/{payoutId}",
  summary: "Approve, reject, or verify a paid payout",
  description: "Approve/reject apply to manual requests. For automatic claims in review or confirming, mark-paid reconciles an independently attributed transaction hash against an exact, safe Base USDC transfer from the pinned treasury to the original receiver after dispatch. It never submits a transfer.",
  tags: ["Marketplace Administration"],
  security: [{ AdminToken: [] }],
  request: {
    params: z.object({ payoutId: z.string() }),
    body: {
      content: {
        "application/json": { schema: payoutAdminActionSchema }
      }
    }
  },
  responses: {
    200: response("Payout ledger updated.", z.object({ payout: payoutRecordSchema })),
    401: response("Admin bearer token required.", errorSchema),
    404: response("Payout request not found.", errorSchema),
    409: response("Payout status or transaction conflicts with the requested action.", errorSchema),
    422: response("Transaction hash or confirmed Base USDC transfer is invalid.", errorSchema)
  }
});

function formatUsd(price: number) {
  return `$${price.toFixed(3).replace(/0+$/, "").replace(/\.$/, "")}`;
}

registry.registerPath({
  method: "post",
  path: "/api/auth/create-key",
  summary: "Create an API key",
  description: "Requires admin bearer token. Returns the full key once only.",
  security: [{ ApiKeyAuth: [] }],
  request: { body: { content: { "application/json": { schema: createApiKeySchema } } } },
  responses: {
    201: response("API key created.", z.object({ key: z.string(), apiKey: z.record(z.unknown()) })),
    401: response("Unauthorized.", errorSchema)
  }
});

registry.registerPath({
  method: "post",
  path: "/api/dashboard/signup",
  summary: "Create a self-serve dashboard account",
  request: { body: { content: { "application/json": { schema: signupSchema } } } },
  responses: {
    201: response("Account and first API key created.", z.object({ account: z.record(z.unknown()), key: z.string(), apiKey: z.record(z.unknown()) })),
    409: response("Account already exists.", errorSchema)
  }
});

registry.registerPath({
  method: "post",
  path: "/api/dashboard/login",
  summary: "Login to dashboard",
  request: { body: { content: { "application/json": { schema: loginSchema } } } },
  responses: {
    200: response("Dashboard session created.", z.object({ ok: z.boolean(), account: z.record(z.unknown()) })),
    401: response("Invalid login.", errorSchema)
  }
});

registry.registerPath({
  method: "post",
  path: "/api/dashboard/create-key",
  summary: "Create an API key for the current dashboard account",
  request: { body: { content: { "application/json": { schema: createApiKeySchema } } } },
  responses: {
    201: response("API key created.", z.object({ key: z.string(), apiKey: z.record(z.unknown()) })),
    401: response("Dashboard session required.", errorSchema)
  }
});

registry.registerPath({
  method: "post",
  path: "/api/auth/revoke-key",
  summary: "Revoke an API key",
  security: [{ ApiKeyAuth: [] }],
  request: { body: { content: { "application/json": { schema: revokeApiKeySchema } } } },
  responses: { 200: response("Revocation result.", z.object({ revoked: z.boolean() })) }
});

registry.registerPath({
  method: "post",
  path: `/api${agentTopUpRoute}`,
  tags: ["Authentication"],
  summary: "Retired credit invoice creation route",
  description: "Use POST /api/auth/credits/native-top-ups for new invoices. Historical invoice status is still available.",
  security: [{ ApiKeyAuth: [] }],
  responses: { 410: response("Use the native funding endpoint.", errorSchema.passthrough()) }
});

registry.registerPath({
  method: "get",
  path: `/api${agentTopUpRoute}/{id}`,
  tags: ["Authentication"],
  summary: "Check an agent credit top-up",
  description: "Free, owner-only status. While pending, poll this URL instead of paying again. Only credited means the confirmed Base payment has been applied to the account's existing credit ledger.",
  security: [{ ApiKeyAuth: [] }],
  request: { params: z.object({ id: agentTopUpIdSchema }) },
  responses: {
    200: response("Current invoice status. No payment token is returned.", agentTopUpStatusSchema),
    401: response("Invalid API key.", errorSchema),
    403: response("A scoped, account-owned live key is required.", errorSchema),
    404: response("Invoice not found for this account.", errorSchema),
    503: response("PostgreSQL storage is not available.", errorSchema)
  }
});

const nativeTopUpPath = "/api/auth/credits/native-top-ups";
const nativeFundingErrors = {
  401: response("Invalid API key.", errorSchema),
  403: response("A live account-owned key with credits:fund scope is required.", errorSchema),
  503: response("Native funding preview or durable storage is unavailable.", errorSchema)
};

registry.registerPath({
  method: "post", path: nativeTopUpPath, tags: ["Native x402 preview"],
  summary: "Create a native five or ten dollar credit invoice",
  description: "Free, staging-only, idempotent creation. Choose Base USDC or Robinhood USDG. The same account owns the invoice and receives the credits. A normal random-nonce x402 client cannot pay this invoice; it must sign the returned authorizationNonce exactly. Never forward the account key or another credential to the facilitator.",
  security: [{ ApiKeyAuth: [] }],
  request: { headers: z.object({ "Idempotency-Key": agentTopUpIdempotencyKeySchema }), body: { required: true,
    content: { "application/json": { schema: z.object({ chain: nativeChain, payer: agentTopUpWalletSchema, amountUsd: nativeInvoiceAmount }).strict() } } } },
  responses: {
    200: response("Existing invoice with the same terms. Payment details appear only while awaiting payment.", nativeInvoice),
    201: response("Created unpaid invoice.", nativeInvoice),
    400: response("Invalid invoice request or idempotency key.", errorSchema),
    409: response("The idempotency key belongs to a different invoice.", errorSchema),
    ...nativeFundingErrors
  }
});

registry.registerPath({
  method: "post", path: `${nativeTopUpPath}/{id}/pay`, tags: ["Native x402 preview"],
  summary: "Quote or pay the original native credit invoice",
  description: "Send no Payment-Signature to obtain the invoice-specific 402 quote. Sign exactly the quoted chain, asset, amount, payer, recipient and authorizationNonce, then return the proof once. The initial result is normally pending. Only a verified canonical receipt credits the account. Poll instead of paying again.",
  security: [{ ApiKeyAuth: [] }],
  request: { params: z.object({ id: nativeInvoiceId }), headers: z.object({ "Payment-Signature": z.string().optional() }) },
  responses: {
    200: response("The original invoice has been credited.", nativeInvoice),
    202: response("The original settlement is being reconciled.", nativeInvoice),
    402: response("Invoice-specific x402 v2 quote.", nativeInvoiceQuote),
    404: response("No invoice for this account.", errorSchema),
    409: response("The invoice payment has already started. Do not send another payment.", errorSchema),
    410: response("Invoice expired.", errorSchema),
    422: response("Authorization does not match the invoice or is invalid.", errorSchema),
    ...nativeFundingErrors
  }
});

registry.registerPath({
  method: "get", path: `${nativeTopUpPath}/{id}`, tags: ["Native x402 preview"],
  summary: "Check the original native credit invoice",
  description: "Owner-only status. Do not pay again while pending. The credited state means the account's USD credit ledger was funded exactly once after settlement. This status remains available while new native invoices are disabled.",
  security: [{ ApiKeyAuth: [] }],
  request: { params: z.object({ id: nativeInvoiceId }) },
  responses: {
    200: response("Invoice status. Nonce and payment URL appear only while awaiting payment.", nativeInvoice),
    404: response("No invoice for this account.", errorSchema),
    ...nativeFundingErrors
  }
});

registry.registerPath({
  method: "get",
  path: "/api/analytics/overview",
  summary: "Get real aggregated analytics",
  security: [{ ApiKeyAuth: [] }],
  responses: { 200: response("Analytics overview.", z.record(z.unknown())) }
});

registry.registerPath({
  method: "post",
  path: "/api/tokens/estimate",
  summary: "Estimate token counts and reduction",
  security: [{ ApiKeyAuth: [] }],
  request: { body: { content: { "application/json": { schema: tokenEstimateSchema } } } },
  responses: { 200: response("Token estimate.", z.object({ inputTokens: z.number(), compressedTokens: z.number(), reductionPercent: z.number() })) }
});

registry.registerPath({
  method: "post",
  path: "/api/webhooks/register",
  summary: "Register webhook endpoint",
  security: [{ ApiKeyAuth: [] }],
  request: { body: { content: { "application/json": { schema: webhookRegistrationSchema } } } },
  responses: { 201: response("Webhook registered.", z.object({ id: z.string(), secret: z.string(), status: z.string() })) }
});

registry.registerPath({
  method: "post",
  path: "/api/webhooks/replay",
  summary: "Replay a webhook event",
  security: [{ ApiKeyAuth: [] }],
  request: { body: { content: { "application/json": { schema: webhookReplaySchema } } } },
  responses: { 200: response("Webhook replay queued.", z.object({ replayed: z.boolean(), eventId: z.string() })) }
});

export function createOpenApiDocument() {
  return new OpenApiGeneratorV31(registry.definitions).generateDocument({
    openapi: "3.1.0",
    info: {
      title: "ContextKit API",
      version: "0.1.0",
      description: "Context Infrastructure and Verified Skill Registry for AI Agents. Context operations, portable SKILL.md compilation, validation, search, and purchase with account credits or x402. Native dual-chain charges are available only in explicitly configured deployments."
    },
    servers: [{ url: "https://contextkit.pro" }, { url: "http://localhost:3000" }],
    tags: [
      { name: "Public Discovery" },
      { name: "Context" },
      { name: "Verified Skills" },
      { name: "Marketplace" },
      { name: "Seller Payouts" },
      { name: "Marketplace Administration" },
      { name: "Authentication" },
      { name: "Native x402 preview" },
      { name: "Analytics" },
      { name: "Operations" },
      { name: "Tokens" },
      { name: "Webhooks" }
    ],
    externalDocs: {
      description: "ContextKit developer documentation",
      url: "https://contextkit.pro/docs"
    }
  });
}

function response(description: string, schema: z.ZodTypeAny) {
  return {
    description,
    content: {
      "application/json": {
        schema
      }
    }
  };
}
