export type ComputeProvider = "virtuals" | "openrouter";

export class LlmConfigurationError extends Error {}

export type ComputeConfig = {
  provider: ComputeProvider;
  keyName: "VIRTUALS_API_KEY" | "OPENROUTER_API_KEY";
  apiKey: string;
  baseUrl: string;
  model: string;
  skillModel: string;
};

export function computeConfig(runtimeEnv: Record<string, unknown> = {}): ComputeConfig {
  const processEnv: Record<string, string | undefined> = typeof process !== "undefined" ? process.env : {};
  const get = (key: string) => String(runtimeEnv[key] ?? processEnv[key] ?? "").trim();
  const provider = get("CONTEXTKIT_COMPUTE_PROVIDER") || "virtuals";
  if (provider === "virtuals") {
    return {
      provider,
      keyName: "VIRTUALS_API_KEY",
      apiKey: get("VIRTUALS_API_KEY"),
      baseUrl: "https://compute.virtuals.io/v1",
      model: get("VIRTUALS_LLM_MODEL") || "openai-gpt-54-mini",
      skillModel: get("VIRTUALS_SKILL_LLM_MODEL") || "claude-sonnet-4-6"
    };
  }
  if (provider === "openrouter") {
    const model = get("OPENROUTER_LLM_MODEL");
    return { provider, keyName: "OPENROUTER_API_KEY", apiKey: get("OPENROUTER_API_KEY"), baseUrl: "https://openrouter.ai/api/v1",
      model, skillModel: get("OPENROUTER_SKILL_LLM_MODEL") || model };
  }
  throw new LlmConfigurationError("Select virtuals or openrouter for CONTEXTKIT_COMPUTE_PROVIDER.");
}
