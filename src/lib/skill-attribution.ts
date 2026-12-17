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
