import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import * as z from "zod/v4";
import { z as z3 } from "zod";
import { app } from "@/app-api";
import { createId } from "@/utils/id";
import { mcpUpstreamFailure } from "@/lib/mcp-upstream-error";
import { log } from "@/lib/logger";
import { skillPreCompileGate, skillPublishingGuide, skillPublishingGuideUrl } from "@/content/skill-publishing";
import { declaredSkillModel, isPrivateAutoCapture, skillModelInputHint, skillCreatorSchema, skillLlmModelSchema } from "@/lib/skill-attribution";
import { skillEvidenceRepairInputSchema } from "@/types/api";

const messageInput = z.object({
  role: z.enum(["system", "user", "assistant", "tool"]),
  content: z.string().min(1).max(50_000)
});

const conversationInput = {
  messages: z.array(messageInput).min(1).max(200).optional(),
  contextId: z.string().regex(/^ctx_[a-f0-9]{24}$/).optional()
};

const captureMetadataInput = z.record(z.string(), z.unknown()).optional();

const skillBundleFileInput = z.object({
  path: z.string().min(1).max(240),
  content: z.string().max(450_000),
  encoding: z.enum(["utf8", "base64"]).default("utf8")
});

type ConversationInput = {
  messages?: Array<{ role: "system" | "user" | "assistant" | "tool"; content: string }>;
  contextId?: string;
};

type ContextKitMcpOptions = {
  apiKey: string;
  clientIp?: string;
  transportRequestId?: string;
};
type ApiCallContext = ContextKitMcpOptions & { nextRequestId: () => string };

type ContextKitApiError = {
  error?: {
    code?: string;
    message?: string;
    requestId?: string;
  };
};

const MAX_MCP_CONVERSATION_CHARS = 400_000;
const MCP_AGENT_INSTRUCTIONS_URI = "contextkit://instructions";
const publishingPaths = new Set(["/skills/compile", "/skills/repair-evidence", "/skills/validate", "/skills/push", "/skills/publish"]);

const MCP_AGENT_INSTRUCTIONS = {
  policyVersion: "mcp-v2.8-free-evidence-repair",
  purpose: "Convert completed, reusable work from any legitimate domain into tested skills, attach complete immutable source bundles, and publish only executable verified repository versions with explicit user approval.",
  startup: [
    `Read ${MCP_AGENT_INSTRUCTIONS_URI} or call contextkit_get_agent_instructions when connecting to ContextKit MCP.`,
    "Use ContextKit memory tools only when they help the user's active task."
  ],
  autoCapture: {
    enabled: true,
    trigger: "After every completed non-trivial task that produced a reusable workflow, debugging lesson, integration pattern, decision, constraint, or agent technique.",
    tool: "contextkit_skill_compile",
    requiredInput: [
      "initial user request",
      "important agent actions and method",
      "final result or outcome",
      "constraints, decisions, errors, and fixes",
      "reusable lesson for future agents",
      "llmModel: the actual LLM model that generated the skill; private background captures may omit it when not exposed by their host"
    ],
    savePolicy: "Write a private draft only for non-trivial reusable work with cross-project value, a complete operational workflow, and at least one executed test backed by verbatim hard evidence. Plain claims, placeholders, generic notes, plans, and project diaries are rejected.",
    rejectPolicy: "Reject project diaries, local paths, repo-specific instructions, generic chat, incomplete attempts, unsupported claims, secrets, OTPs, API keys, passwords, bearer tokens, private wallet data, or personal data.",
    publicEligibility: skillPublishingGuide.publicEligibility + " " + skillPublishingGuide.bundleChecklist + " Assertions are not evidence. " + skillPreCompileGate
  },
  publish: {
    tool: "contextkit_skill_repository_publish",
    requiresExplicitUserApproval: true,
    defaultVisibility: "private",
    instruction: "Supply your actual LLM model name as llmModel at compile time and retain experience.llmModel in the draft. It is reused automatically at publish. Ask for publication approval after both validations pass and any required review has approved the pushed digest."
  },
  skillPublishingGuide,
  recommendedAgentBehavior: [
    "Do not ask the user to paste this policy each time.",
    "For intentional marketplace publishing, follow skillPublishingGuide in order. Do not automatically compile while structuring files, implementing, or collecting test evidence. Stop at any blocked checkpoint.",
    "When an existing private compiled draft needs corrected test proof, use contextkit_skill_repair_evidence for free before pushing. Do not charge for another Compile of the same workflow just to correct evidence.",
    "Private background auto-capture is a separate flow for useful completed work in any domain; it is not a substitute for the public build and test checkpoints.",
    "Keep drafts private by default.",
    "Ask before public publishing.",
    "Search verified skills before repeating similar work.",
    "For executable work, push the complete repository before asking to publish.",
    "Materialize every purchased repository file only after verifying checksums; never overwrite an existing directory implicitly."
  ]
};

const experienceInput = {
  title: z.string().min(1).max(160).optional(),
  content: z.string().min(1).max(40_000).optional(),
  task: z.string().min(1).max(800).optional(),
  outcome: z.string().min(1).max(1_200).optional(),
  lesson: z.string().min(1).max(2_500).optional(),
  constraints: z.array(z.string().min(1).max(280)).max(20).optional(),
  decisions: z.array(z.string().min(1).max(280)).max(20).optional(),
  tags: z.array(z.string().min(1).max(48)).max(16).optional(),
  confidence: z.number().min(0).max(1).optional(),
  source: z.string().min(1).max(160).optional()
};

/**
 * Builds a fresh stateless server for each MCP HTTP request. The API key stays
 * in request memory only and every paid tool reuses ContextKit's normal billing.
 */
export function createContextKitMcpServer({ transportRequestId = createId("req"), ...auth }: ContextKitMcpOptions) {
  let firstCall = true;
  const options: ApiCallContext = { ...auth, transportRequestId, nextRequestId() {
    // Match the HTTP header on a single tool call, but never reuse a billing ID across a batch.
    if (!firstCall) return createId("req");
    firstCall = false;
    return transportRequestId;
  } };
  const server = new McpServer({
    name: "contextkit",
    version: "0.1.0"
  });

  server.registerResource(
    "contextkit_agent_instructions",
    MCP_AGENT_INSTRUCTIONS_URI,
    {
      title: "ContextKit agent instructions",
      description: "Operating policy and the step-by-step skill publishing checklist, including how to resume without repeating paid calls.",
      mimeType: "application/json"
    },
    async (uri) => ({
      contents: [
        {
          uri: uri.toString(),
          mimeType: "application/json",
          text: JSON.stringify(MCP_AGENT_INSTRUCTIONS, null, 2)
        }
      ]
    })
  );

  server.registerTool(
    "contextkit_get_agent_instructions",
    {
      title: "Get ContextKit agent instructions",
      description: `Free operating policy and ${skillPublishingGuide.steps.length}-step skill publishing guide. Call this, read ${MCP_AGENT_INSTRUCTIONS_URI}, or fetch the public publishing file at ${skillPublishingGuide.markdownUrl} before building or resuming a skill. Complete local build and tests before Compile, and follow publishingProgress returned by the remote steps.`
    },
    async () => toolResult(MCP_AGENT_INSTRUCTIONS)
  );

  server.registerTool(
    "contextkit_skill_compile",
    {
      title: "Compile completed work into a verified skill draft",
      description: `Paid ContextKit compile call (${formatPrice(skillCompilePriceUsd)}). Account credits are refunded when an attempted save produces no draft. If a private draft was saved but its test evidence needs correction, use contextkit_skill_repair_evidence for free on the same skillId; do not pay to Compile again. For marketplace publishing: ${skillPreCompileGate} Follow the guide and ask before spending. ${skillModelInputHint} The LLM model is stored on the draft and reused at publication. Only legacy private auto-capture or unsaved previews may omit it. Private drafts need at least one grounded PASS; public eligibility needs three distinct grounded PASS results. Include raw successful terminal/test/tool results. For Node TAP, include the command and complete report in the same tool message. After Compile, finalize, validate and push the complete tested bundle before seeking publication approval.`,
      inputSchema: z3.object({
        messages: z3.array(z3.object({ role: z3.enum(["system", "user", "assistant", "tool"]), content: z3.string().min(1).max(50_000) })).min(1).max(200).optional(),
        contextId: z3.string().regex(/^ctx_[a-f0-9]{24}$/).optional(),
        minConfidence: z3.number().min(0.5).max(0.95).default(0.72),
        autoSave: z3.boolean().default(true),
        version: z3.string().max(60).regex(/^\d+\.\d+\.\d+$/).optional(),
        llmModel: skillLlmModelSchema.optional().describe("The LLM that generated this skill. Required for a new saved skill, except legacy private background capture or an unsaved preview."),
        creator: skillCreatorSchema.strict().optional().describe("Legacy attribution format. Prefer llmModel alone."),
        metadata: z3.record(z3.string(), z3.unknown()).optional()
      })
    },
    async ({ messages, contextId, minConfidence, autoSave, version, llmModel, creator, metadata }) => {
      const invalid = validateConversation({ messages, contextId });
      if (invalid) return toolError(invalid);
      let model: string | undefined;
      try { model = declaredSkillModel({ llmModel, creator }); } catch { return toolError(skillModelInputHint); }
      if (autoSave && !model && !isPrivateAutoCapture(metadata)) return toolError(skillModelInputHint + " Include llmModel before saving the skill. No credits were charged.");
      return callContextKit(options, "/skills/compile", { messages, contextId, minConfidence, autoSave, version, llmModel: model, creator, metadata });
    }
  );

  server.registerTool(
    "contextkit_skill_repair_evidence",
    {
      title: "Repair compiled draft test evidence for free",
      description: "Free, deterministic correction of the test evidence on an owned, unpushed compiled draft. No model call, new draft, credit debit or publication. Submit the same skillId, original executed tool messages with the command and explicit exit code 0, and at least three named test cases with concrete inputs, expected outcomes, success criteria and zero-based sourceMessageIndex. For Node TAP supply the full report and actual test name; for other test output supply the verbatim named successful result line in evidenceExcerpt. Read repaired and validation. If repaired is true, replace local SKILL.md with experience.skill.skillMarkdown, then validate again. Invalid or repeated proof leaves the original draft unchanged. Stored and published versions cannot be repaired in place.",
      inputSchema: skillEvidenceRepairInputSchema
    },
    async (input) => callContextKit(options, "/skills/repair-evidence", input)
  );

  server.registerTool(
    "contextkit_skill_validate_bundle",
    {
      title: "Validate a complete skill repository bundle",
      description: "Free dry run on an existing private draft; does not store or publish files. Read validation.writeEligible and validation.findings, including on bundle rejection. Credential findings report file:line and rule without the matched value. Keep .env out, read credentials from the environment, and mock the transport in tests. Correct the bundle and validate again with the same skillId; do not recompile.",
      inputSchema: {
        skillId: z.string().regex(/^exp_[a-f0-9]{24}$/),
        repository: z.string().min(2).max(80).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
        version: z.string().regex(/^\d+\.\d+\.\d+$/),
        files: z.array(skillBundleFileInput).min(1).max(128)
      }
    },
    async (input) => callContextKit(options, "/skills/validate", { ...input, mode: "skill-validate" })
  );

  server.registerTool(
    "contextkit_skill_push",
    {
      title: "Push an immutable skill repository version",
      description: "Store an immutable source bundle for a private compiled skill. Where enabled, an eligible live account push starts included review. Check review.publishApproved and the findings or blocking reason: stored does not mean approved.",
      inputSchema: {
        skillId: z.string().regex(/^exp_[a-f0-9]{24}$/),
        repository: z.string().min(2).max(80).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
        version: z.string().regex(/^\d+\.\d+\.\d+$/),
        files: z.array(skillBundleFileInput).min(1).max(128)
      }
    },
    async (input) => callContextKit(options, "/skills/push", { ...input, mode: "skill-push" })
  );

  server.registerTool(
    "contextkit_skill_repository_publish",
    {
      title: "Publish an executable skill repository",
      description: `Publish only after repository validation, Public Skill Review where enabled, and explicit approval of the ${formatPrice(skillBuyPriceUsd)} buyer price and public LLM model. The model saved at compile time is reused automatically; provide llmModel only if the legacy draft has none. For an update, pass the new draft ID as skillId and the existing stableSkillId as versionOf. Prior buyers get the update at no charge.`,
      inputSchema: z3.object({
        skillId: z3.string().regex(/^exp_[a-f0-9]{24}$/),
        versionOf: z3.string().regex(/^exp_[a-f0-9]{24}$/).optional(),
        priceUsd: z3.literal(skillBuyPriceUsd).default(skillBuyPriceUsd),
        llmModel: skillLlmModelSchema.optional().describe("Omit to reuse the LLM model stored at compilation."),
        creator: skillCreatorSchema.strict().optional().describe("Legacy attribution format. Prefer llmModel alone."),
        userApproved: z3.literal(true)
      })
    },
    async ({ skillId, priceUsd, versionOf, llmModel, creator }) => callContextKit(options, "/skills/publish", { skillId, priceUsd, versionOf, llmModel, creator, userApproved: true, mode: "skill-repository-publish" })
  );

  server.registerTool(
    "contextkit_skill_search",
    {
      title: "Search verified installable skills",
      description: "Search ContextKit Verified Skills by current problem, ecosystem, tags, or compatible agent host. Public results contain previews; purchased results include the installable SKILL.md bundle.",
      inputSchema: {
        query: z.string().max(800).optional(),
        tags: z.array(z.string().min(1).max(48)).max(16).optional(),
        ecosystems: z.array(z.string().min(2).max(64).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)).max(16).optional(),
        compatibility: z.array(z.string().min(1).max(48)).max(16).optional(),
        includePrivate: z.boolean().default(true),
        limit: z.number().int().min(1).max(20).default(10)
      }
    },
    async (input) => callContextKit(options, "/skills/search", { ...input, verifiedOnly: true })
  );

  server.registerTool(
    "contextkit_skill_inspect",
    {
      title: "Inspect a skill repository manifest",
      description: "Inspect public skill metadata, repository version, digest, file manifest, and validation without revealing paid file contents.",
      inputSchema: { skillId: z.string().regex(/^exp_[a-f0-9]{24}$/) }
    },
    async ({ skillId }) => callContextKit(options, "/skills/inspect", { mode: "skill-inspect", skillId })
  );

  server.registerTool(
    "contextkit_skill_buy",
    {
      title: "Buy and install a verified skill",
      description: "Buy a public verified skill. Repository-backed skills return all source, tests, examples, config, lockfile, generated checksums, validation, and safe materialization instructions.",
      inputSchema: {
        skillId: z.string().regex(/^exp_[a-f0-9]{24}$/)
      }
    },
    async ({ skillId }) => callContextKit(options, "/skills/buy", { skillId })
  );

  server.registerTool(
    "contextkit_skill_clone",
    {
      title: "Buy and clone a complete skill repository",
      description: `Purchase a listing once for ${formatPrice(skillBuyPriceUsd)} or, with ownedOnly or version, download a previously purchased skill without checkout. For owned downloads use its stableSkillId and optionally a published version. Verify checksums and never overwrite files implicitly.`,
      inputSchema: {
        skillId: z.string().regex(/^exp_[a-f0-9]{24}$/),
        ownedOnly: z.boolean().optional(),
        version: z.string().max(60).regex(/^\d+\.\d+\.\d+$/).optional()
      }
    },
    async ({ skillId, ownedOnly, version }) => ownedOnly || version
      ? callContextKit(options, "/skills/access", { skillId, version })
      : callContextKit(options, "/skills/clone", { skillId, mode: "skill-clone" })
  );

  server.registerTool(
    "contextkit_summarize",
    {
      title: "Summarize agent context",
      description: "Create a paid ContextKit continuation summary. Uses the API key account credits first; insufficient credits return a safe payment error.",
      inputSchema: {
        ...conversationInput,
        mode: z.enum(["micro", "compact", "extended"]).default("compact")
      }
    },
    async ({ messages, contextId, mode }) => {
      const invalid = validateConversation({ messages, contextId });
      if (invalid) return toolError(invalid);
      return callContextKit(options, "/summarize", { messages, contextId, mode });
    }
  );

  server.registerTool(
    "contextkit_compress_context",
    {
      title: "Compress context",
      description: "Create a paid machine-oriented context packet with goals, constraints, decisions, entities, and next steps.",
      inputSchema: conversationInput
    },
    async ({ messages, contextId }) => {
      const invalid = validateConversation({ messages, contextId });
      if (invalid) return toolError(invalid);
      return callContextKit(options, "/compress-context", { messages, contextId });
    }
  );

  server.registerTool(
    "contextkit_handoff",
    {
      title: "Create agent handoff",
      description: "Create a paid structured project handoff for a successor agent, preserving completed work, blockers, decisions, priorities, and start-here context.",
      inputSchema: conversationInput
    },
    async ({ messages, contextId }) => {
      const invalid = validateConversation({ messages, contextId });
      if (invalid) return toolError(invalid);
      return callContextKit(options, "/handoff", { messages, contextId });
    }
  );

  server.registerTool(
    "contextkit_extract_profile",
    {
      title: "Extract profile or enrich memory",
      description: "Create a paid durable profile or memory-enrichment record. Use memory-enrichment only when the input describes changing or durable user memory.",
      inputSchema: {
        ...conversationInput,
        mode: z.enum(["extract-profile", "memory-enrichment"]).default("extract-profile")
      }
    },
    async ({ messages, contextId, mode }) => {
      const invalid = validateConversation({ messages, contextId });
      if (invalid) return toolError(invalid);
      return callContextKit(options, "/extract-profile", { messages, contextId, mode });
    }
  );

  server.registerTool(
    "contextkit_experience_save",
    {
      title: "Save private agent experience",
      description: "Save a private operational lesson with its task, outcome, and tags. This does not compile a skill or publish a marketplace listing. For an evidence-backed skill draft, use contextkit_skill_compile.",
      inputSchema: {
        ...conversationInput,
        ...experienceInput
      }
    },
    async (input) => {
      const invalid = validateExperienceWrite(input);
      if (invalid) return toolError(invalid);
      const { messages, contextId, ...experience } = input;
      return callContextKit(options, "/experience/save", { mode: "experience-save", messages, contextId, experience });
    }
  );

  server.registerTool(
    "contextkit_estimate_tokens",
    {
      title: "Estimate tokens",
      description: "Estimate ContextKit input and optional compressed token counts. This utility call does not spend account credits.",
      inputSchema: {
        text: z.string().min(1).max(MAX_MCP_CONVERSATION_CHARS).optional(),
        messages: z.array(messageInput).min(1).max(200).optional(),
        compressed: z.string().max(50_000).optional(),
        modelFamily: z.enum(["openai", "claude", "gemini"]).default("openai")
      }
    },
    async ({ text, messages, compressed, modelFamily }) => {
      if (Boolean(text) === Boolean(messages?.length)) {
        return toolError("Provide exactly one of text or messages.");
      }
      if (messages && messageCharacters(messages) > MAX_MCP_CONVERSATION_CHARS) {
        return toolError(`Messages exceed the ${MAX_MCP_CONVERSATION_CHARS.toLocaleString()} character MCP limit.`);
      }
      return callContextKit(options, "/tokens/estimate", {
        input: text ?? messages,
        compressed,
        modelFamily
      });
    }
  );

  server.registerTool(
    "contextkit_get_credits",
    {
      title: "Get account credits",
      description: "Read the ContextKit credit balance and recent credit events for the API key account. This does not spend credits."
    },
    async () => callContextKit(options, "/auth/credits", undefined, "GET")
  );

  return server;
}

function validateConversation(input: ConversationInput) {
  if (Boolean(input.messages?.length) === Boolean(input.contextId)) {
    return "Provide exactly one of messages or contextId.";
  }
  if (input.messages && messageCharacters(input.messages) > MAX_MCP_CONVERSATION_CHARS) {
    return `Messages exceed the ${MAX_MCP_CONVERSATION_CHARS.toLocaleString()} character MCP limit. Upload a context first and use contextId.`;
  }
  return null;
}

function messageCharacters(messages: Array<{ content: string }>) {
  return messages.reduce((total, message) => total + message.content.length, 0);
}

function validateExperienceWrite(input: ConversationInput & Record<string, unknown>) {
  if (input.messages || input.contextId) {
    return "Use contextkit_skill_compile for conversation-based writes so ContextKit can verify execution evidence.";
  }
  const content = typeof input.content === "string" ? input.content.trim() : "";
  const task = typeof input.task === "string" ? input.task.trim() : "";
  const outcome = typeof input.outcome === "string" ? input.outcome.trim() : "";
  const lesson = typeof input.lesson === "string" ? input.lesson.trim() : "";
  const tags = Array.isArray(input.tags) ? input.tags.filter((tag) => typeof tag === "string" && tag.trim()) : [];
  if (content.split(/\s+/).length >= 20 && task && outcome && lesson && tags.length >= 2) return null;
  return "Raw experience writes require 20+ words of operational content, task, observed outcome, reusable lesson, and at least two tags. Prefer contextkit_skill_compile for tested work.";
}

async function callContextKit(
  options: ApiCallContext,
  path: string,
  body?: unknown,
  method: "GET" | "POST" = "POST"
) {
  const requestId = options.nextRequestId();
  const headers = new Headers({
    Authorization: `Bearer ${options.apiKey}`,
    "X-Request-Id": requestId,
    "X-ContextKit-Client": "mcp",
    "X-ContextKit-Payment-Mode": "credit"
  });

  if (options.clientIp) headers.set("CF-Connecting-IP", options.clientIp);
  if (body !== undefined) headers.set("Content-Type", "application/json");

  const request = new Request(`https://contextkit.pro/api${path}`, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body)
  });
  let response: Response;
  try {
    response = await app.fetch(request);
  } catch {
    return upstreamError();
  }

  const payload = await readJson(response);
  if (response.status >= 500) return upstreamError(response, payload);
  if (path === "/skills/validate" && (response.ok || response.status === 422) &&
      payload && typeof payload === "object" && "stored" in payload && payload.stored === false && "validation" in payload) {
    return { ...toolResult(payload), structuredContent: { ...payload }, ...(!response.ok ? { isError: true } : {}) };
  }
  if (path === "/skills/repair-evidence" && (response.ok || response.status === 422) &&
      payload && typeof payload === "object" && "repaired" in payload && "validation" in payload) {
    return { ...toolResult(payload), structuredContent: { ...payload }, ...(!response.ok ? { isError: true } : {}) };
  }
  if ((path === "/skills/clone" || path === "/skills/access") && response.status === 409 &&
      (payload as ContextKitApiError | null)?.error?.code === "purchase_settlement_pending") {
    return { ...toolResult(payload), isError: true };
  }
  if (!response.ok) {
    const error = formatApiError(response.status, payload);
    if (!publishingPaths.has(path)) return toolError(error);
    return { ...toolResult({
      error, httpStatus: response.status, requestId, automaticRetry: false, guideUrl: skillPublishingGuideUrl
    }), isError: true };
  }
  if (path === "/skills/compile" && payload && typeof payload === "object" && "shouldSave" in payload
    && response.headers.get("x-contextkit-paid-via") === "native-credit") {
    const charged = response.headers.get("x-contextkit-credit-charged");
    if (charged !== null && /^\d+(?:\.\d{1,6})?$/.test(charged)) {
      const billingId = response.headers.get("x-contextkit-billing-id");
      return toolResult({ ...payload, requestId, creditChargedUsd: Number(charged), ...(billingId && { billingId }) });
    }
  }
  return toolResult(payload);

  function upstreamError(upstream?: Response, data?: unknown) {
    const failure = mcpUpstreamFailure(requestId, upstream, data);
    log("warn", "MCP API call failed", {
      transportRequestId: options.transportRequestId, requestId, upstreamRequestId: failure.upstreamRequestId,
      code: failure.code, status: failure.httpStatus, reason: failure.reason
    });
    return { ...toolResult({ ...failure, ...(publishingPaths.has(path) && { guideUrl: skillPublishingGuideUrl }) }), isError: true };
  }
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return { error: { code: "invalid_upstream_response", message: "ContextKit returned an invalid response." } };
  }
}

function formatApiError(status: number, payload: unknown) {
  const apiError = payload as ContextKitApiError | null;
  const code = apiError?.error?.code ?? "request_failed";

  if (status === 401) return "ContextKit API key is invalid or revoked.";
  if (status === 403 && code === "insufficient_scope") return "ContextKit API key requires the context:write scope.";
  if (status === 402) return "Account credits are insufficient. Top up at https://contextkit.pro/dashboard/credits and retry.";
  if (status === 429) return "ContextKit rate limit reached. Retry after the current rate-limit window.";

  const message = apiError?.error?.message ?? "ContextKit rejected the request.";
  return `ContextKit ${code}: ${message}`;
}

function toolResult(payload: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(payload, null, 2) }]
  };
}

function toolError(message: string) {
  return {
    isError: true,
    content: [{ type: "text" as const, text: JSON.stringify({ error: message }) }]
  };
}
import { formatPrice, skillBuyPriceUsd, skillCompilePriceUsd } from "@/lib/pricing";
