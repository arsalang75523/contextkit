// Read-only preflight: lists model IDs for the configured key, never runs inference.
const providers = {
  virtuals: { base: "https://compute.virtuals.io/v1", key: "VIRTUALS_API_KEY", core: "VIRTUALS_LLM_MODEL",
    skill: "VIRTUALS_SKILL_LLM_MODEL", defaults: ["openai-gpt-54-mini", "claude-sonnet-4-6"] },
  openrouter: { base: "https://openrouter.ai/api/v1", key: "OPENROUTER_API_KEY", core: "OPENROUTER_LLM_MODEL",
    skill: "OPENROUTER_SKILL_LLM_MODEL", defaults: ["", ""] }
};

async function check() {
  const get = name => process.env[name]?.trim() ?? "";
  const name = get("CONTEXTKIT_COMPUTE_PROVIDER") || "virtuals";
  if (!Object.hasOwn(providers, name)) throw new Error("Select virtuals or openrouter.");
  const config = providers[name];
  const key = get(config.key);
  const core = get(config.core) || config.defaults[0];
  const skill = get(config.skill) || config.defaults[1] || core;
  if (!key || !core || !skill) throw new Error(`Configure ${config.key} and the required model IDs in the server environment.`);
  const response = await fetch(config.base + "/models", {
    headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(10000), redirect: "error"
  }).catch(() => null);
  if (!response) throw new Error("The inference provider could not be reached.");
  if (!response.ok) throw new Error(`The model catalog returned HTTP ${response.status}.`);
  const body = await response.json().catch(() => null);
  const ids = new Set(Array.isArray(body?.data) ? body.data.map(model => model?.id) : []);
  if (!ids.has(core) || !ids.has(skill)) throw new Error("A configured model is missing from the provider catalog.");
  console.log(`COMPUTE_MODELS_OK ${name} | core=${core} | compile=${skill}`);
}

check().catch(error => {
  console.error("COMPUTE_CHECK_FAILED:", error.message);
  process.exitCode = 1;
});
