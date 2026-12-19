import { z } from "zod";

const attributionLabel = z.string().trim().min(1).max(80)
  .regex(/^(?!.*:\/\/)[\p{L}\p{N}][\p{L}\p{N}\p{M} ._+():/&-]*$/u, "Use a public name, not a URL, email address, or credential.")
  .refine((value) => !/^(?:unknown|unspecified|undisclosed|not available|not specified|not provided|n\/?a|none|(?:ck_(?:live|test)_|sk-|bk_|ghp_).*)$/i.test(value),
    "Enter the actual name. Ask the creator if it is not known.");

export const skillCreatorSchema = z.object({
  agent: attributionLabel.describe("Agent or app that built the skill, as declared by the publisher."),
  model: attributionLabel.describe("Actual LLM the creator used. This is not the ContextKit compiler model."),
  provider: attributionLabel.describe("Provider or gateway the creator used for that model.")
});

export type SkillCreator = z.infer<typeof skillCreatorSchema>;

export function knownSkillCreator(value: unknown): SkillCreator | undefined {
  const parsed = skillCreatorSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

export const skillLlmModelSchema = attributionLabel.describe("The actual LLM model that generated the skill, reported by the building agent. Not the ContextKit compiler model.");

export type SkillModelInput = { llmModel?: unknown; creator?: unknown };

export function knownLlmModel(value: unknown): string | undefined {
  const parsed = skillLlmModelSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

export function knownSkillModel(input?: SkillModelInput | null) {
  return knownLlmModel(input?.llmModel) ?? knownSkillCreator(input?.creator)?.model;
}

export function declaredSkillModel(input: SkillModelInput) {
  const model = knownLlmModel(input.llmModel);
  const legacy = knownSkillCreator(input.creator);
  if (input.llmModel !== undefined && !model) throw new Error("skill_model_required");
  if (input.creator !== undefined && !legacy) throw new Error("skill_creator_required");
  if (model && legacy && model !== legacy.model) throw new Error("skill_model_conflict");
  return model ?? legacy?.model;
}

export const skillModelInputHint = "Report the actual LLM model name in llmModel from the session that generated the skill. Do not use the ContextKit compiler model, an agent name, or a guessed value.";

export function isPrivateAutoCapture(metadata?: Record<string, unknown>) {
  return typeof metadata?.captureSource === "string" && !!metadata.captureSource.trim() &&
    typeof metadata.fingerprint === "string" && /^[a-f0-9]{64}$/.test(metadata.fingerprint);
}
