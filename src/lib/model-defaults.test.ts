import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { readEnv } from "./env";

test("Bankr model defaults agree across the runtime and deploy configurations", () => {
  const config = readEnv({ env: { BANKR_LLM_MODEL: "", BANKR_SKILL_LLM_MODEL: "" } });
  const expected = { BANKR_LLM_MODEL: "gemini-3.8-flash", BANKR_SKILL_LLM_MODEL: "claude-sonnet-4.6" };
  assert.equal(config.bankrLlmModel, expected.BANKR_LLM_MODEL);
  assert.equal(config.bankrSkillLlmModel, expected.BANKR_SKILL_LLM_MODEL);
  const lines = (name: string) => readFileSync(new URL(`../../${name}`, import.meta.url), "utf8")
    .split(/\r?\n/).map(line => line.trim());
  const sample = lines(".env.example"), compose = lines("docker-compose.yml"), pages = lines("wrangler.toml");
  for (const [key, model] of Object.entries(expected)) {
    assert.ok(sample.includes(`${key}=${model}`), key);
    assert.ok(compose.includes(`${key}: \${${key}:-${model}}`), key);
    assert.ok(pages.includes(`${key} = "${model}"`), key);
  }
});

test("general and skill model overrides are independent", () => {
  const custom = readEnv({ env: { BANKR_LLM_MODEL: "custom-core", BANKR_SKILL_LLM_MODEL: "custom-skill" } });
  assert.equal(custom.bankrLlmModel, "custom-core");
  assert.equal(custom.bankrSkillLlmModel, "custom-skill");
  const coreOnly = readEnv({ env: { BANKR_LLM_MODEL: "custom-core", BANKR_SKILL_LLM_MODEL: " " } });
  assert.equal(coreOnly.bankrSkillLlmModel, "claude-sonnet-4.6");
});
