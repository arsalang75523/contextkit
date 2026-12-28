import { z } from "zod";
import { nativeServices } from "@/lib/native-x402-catalog";
import { endpointPricing } from "@/lib/pricing";
import {
  experienceBuySchema, experienceConsiderSchema, experiencePublishSchema, experienceSaveSchema, experienceSearchSchema, messageSchema,
  operationModeSchema, skillBundlePushSchema
} from "@/types/api";

const conversation = z.object({
  messages: z.array(messageSchema).min(1).max(200),
  mode: operationModeSchema.optional()
}).strict();
const skillId = z.string().regex(/^exp_[a-f0-9]{24}$/);

const schemas = {
  summarize: conversation,
  "compress-context": conversation,
  handoff: conversation,
  "extract-profile": conversation,
  "memory-enrichment": conversation,
  "skill-search": experienceSearchSchema,
  "skill-inspect": z.object({ skillId }).strict(),
  "skill-compile": experienceConsiderSchema,
  "skill-push": skillBundlePushSchema,
  "experience-save": experienceSaveSchema,
  "skill-publish": z.object({
    skillId,
    userApproved: z.literal(true),
    versionOf: skillId.optional()
  }).strict().pipe(experiencePublishSchema),
  "skill-buy": z.object({ skillId }).strict().pipe(experienceBuySchema),
  "skill-clone": z.object({ skillId }).strict().pipe(experienceBuySchema)
} satisfies Record<string, z.ZodType>;

export type AcpOperation = keyof typeof schemas;
export type AcpGroup = "core" | "search" | "compile" | "write" | "buy";
export const acpOfferingNames = {
  core: "contextkit_core",
  search: "contextkit_search",
  compile: "contextkit_compile",
  write: "contextkit_write",
  buy: "contextkit_buy"
} as const satisfies Record<AcpGroup, string>;

const intentPattern = "^aci_[a-f0-9]{48}$";
export const acpIntentId = z.string().regex(new RegExp(intentPattern));
export const acpRequirementSchema = z.object({ intentId: acpIntentId }).strict();
const registryRequirements = {
  type: "object",
  properties: { intentId: { type: "string", pattern: intentPattern } },
  required: ["intentId"],
  additionalProperties: false
};

const summaries = {
  core: "Summarize, compress, or hand off agent context, or extract a profile or memory.",
  search: "Search or inspect verified public ContextKit skills.",
  compile: "Compile a completed workflow into a private skill draft.",
  write: "Save or push a skill, or publish it with explicit approval.",
  buy: "Buy or clone a published skill into your ContextKit library."
} satisfies Record<AcpGroup, string>;

export function acpOperationSpec(name: string) {
  if (!Object.hasOwn(schemas, name)) return null;
  const service = nativeServices.find(item => item.name === name);
  if (!service) throw new Error("acp_catalog_mismatch");
  return {
    operation: name as AcpOperation,
    group: service.group as AcpGroup,
    route: service.path,
    accountRequired: service.accountRequired,
    priceMicros: Math.round(endpointPricing[service.endpoint] * 1_000_000)
  };
}

export function acpExpectedOfferings() {
  const specs = Object.keys(schemas).map(operation => acpOperationSpec(operation)!);
  return (Object.keys(acpOfferingNames) as AcpGroup[]).map(group => {
    const operations = specs.filter(spec => spec.group === group);
    const first = operations[0];
    if (!first || operations.some(spec => spec.priceMicros !== first.priceMicros || spec.accountRequired !== first.accountRequired)) {
      throw new Error("acp_fixed_offering_mismatch");
    }
    const operationNames = operations.map(spec => spec.operation);
    return { group, name: acpOfferingNames[group], priceMicros: first.priceMicros,
      accountRequired: first.accountRequired, operations: operationNames,
      registry: {
        description: summaries[group] + " Prepare an intent at https://contextkit.pro/api/virtuals-acp/intents before ordering. " +
          "Send only the intentId in ACP; pay once through ACP and retrieve the private result after settlement." +
          (first.accountRequired ? " A ContextKit account and API key are required on ContextKit, not in ACP." : ""),
        priceType: "fixed",
        priceValue: first.priceMicros / 1_000_000,
        slaMinutes: 10,
        requiredFunds: false,
        requirements: registryRequirements,
        deliverable: {
          type: "object",
          properties: {
            type: { const: "contextkit-acp-result" },
            intentId: { type: "string", pattern: intentPattern },
            operation: { enum: operationNames },
            note: { type: "string" }
          },
          required: ["type", "intentId", "operation", "note"],
          additionalProperties: false
        }
      } };
  });
}

export function parseAcpInput(operation: AcpOperation, input: unknown): Record<string, unknown> {
  const parsed = schemas[operation].safeParse(input);
  if (!parsed.success) throw new Error("invalid_acp_input");
  const body: Record<string, unknown> = { ...parsed.data };
  if (operation === "skill-search") {
    if (body.mode === "skill-inspect" || body.skillId) throw new Error("invalid_acp_input");
    return { ...body, includePrivate: false, verifiedOnly: true };
  }
  if (operation === "skill-inspect") return { ...body, includePrivate: false, verifiedOnly: true };
  if (operation === "skill-compile" && (!body.messages || body.contextId || body.autoSave !== true || !body.llmModel)) {
    throw new Error("invalid_acp_input");
  }
  if (operation === "skill-push" && (body.mode !== "skill-push" || body.publishToken)) {
    throw new Error("invalid_acp_input");
  }
  if (operation === "experience-save" && body.contextId) throw new Error("invalid_acp_input");
  return body;
}
