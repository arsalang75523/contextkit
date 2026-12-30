import { acpOperationSpec, type AcpOperation } from "@/lib/virtuals-acp-catalog";
import { ApiKeyService } from "@/services/api-key-service";
import { ContextService } from "@/services/context-service";
import { ExperienceService } from "@/services/experience-service";
import { conversationRequestSchema, experienceSearchSchema } from "@/types/api";
import type { AppBindings } from "@/types/bindings";
import type { AcpPreviewExecution } from "./virtuals-acp-preview";

export function acpStageDatabase(value: string) {
  const fail = () => new Error("ACP_TESTNET_REQUIRES_ISOLATED_DATABASE");
  let parsed: URL;
  try { parsed = new URL(value); }
  catch { throw fail(); }
  const name = parsed.pathname.slice(1);
  if (!["postgres:", "postgresql:"].includes(parsed.protocol) || !["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname) ||
    !/^contextkit_acp_test_[a-z0-9]{8,24}$/.test(name) || parsed.username !== name || !parsed.password || parsed.search || parsed.hash) {
    throw fail();
  }
  return parsed.href;
}

const needsInference = new Set<AcpOperation>(["summarize", "compress-context", "handoff", "extract-profile", "memory-enrichment", "skill-compile"]);

function successful(data: unknown, status = 200, charged?: string | null) {
  return { fulfilled: true as const, data: { data, status, ...(charged && { charged }) } };
}
const declined = { fulfilled: false } as const;

export function acpStagingExecutor(env: AppBindings["Bindings"], privateApiKey?: string) {
  const keys = new ApiKeyService(env);
  async function canExecute(operation: AcpOperation, owner?: AcpPreviewExecution["owner"]) {
    if (needsInference.has(operation) && !env.VIRTUALS_API_KEY) return false;
    if (!acpOperationSpec(operation)?.accountRequired) return !owner;
    if (!privateApiKey || !owner) return false;
    const key = await keys.authenticate(privateApiKey);
    return key?.ownerId === owner.id && key.id === owner.keyId && key.environment === "live" && key.scopes.includes("context:write");
  }
  async function execute(input: AcpPreviewExecution) {
    const { body, operation, owner } = input;
    const spec = acpOperationSpec(operation);
    if (!spec || spec.route !== input.route || !await canExecute(operation, owner)) return declined;
    if (operation === "skill-search" || operation === "skill-inspect") {
      const request = experienceSearchSchema.parse({ ...body, mode: operation, verifiedOnly: true, includePrivate: false });
      return successful(await new ExperienceService(env).search(request));
    }
    if (spec.group === "core") {
      const request = conversationRequestSchema.parse(body);
      if (!request.messages) return declined;
      const core = { messages: request.messages, mode: request.mode };
      const service = new ContextService({ env, requestId: input.idempotencyKey });
      switch (operation) {
        case "summarize": return successful(await service.summarize(core));
        case "compress-context": return successful(await service.compress(core));
        case "handoff": return successful(await service.handoff(core));
        case "extract-profile": return successful(await service.profile(core));
        case "memory-enrichment": return successful(await service.memoryEnrichment(core));
      }
    }
    if (!spec.accountRequired || !privateApiKey) return declined;
    const { app } = await import("@/app-api");
    const response = await app.request(spec.route, { method: "POST", headers: {
      Authorization: "Bearer " + privateApiKey, "Content-Type": "application/json", "Idempotency-Key": input.idempotencyKey,
      "X-ContextKit-Payment-Mode": "credit"
    }, body: JSON.stringify(body) }, env);
    if (!response.ok) return declined;
    const data = await response.json() as { experience?: { id?: string }; stored?: boolean };
    if ((operation === "skill-compile" && !data.experience?.id) ||
      (operation === "skill-push" && data.stored !== true)) return declined;
    return successful(data, response.status, response.headers.get("X-ContextKit-Credit-Charged"));
  }
  return { canExecute, execute };
}
