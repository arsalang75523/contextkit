import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { computeConfig } from "./compute-config";

test("Virtuals runtime defaults agree with Compose and the environment example", () => {
  const defaults = computeConfig({ CONTEXTKIT_COMPUTE_PROVIDER: "virtuals", VIRTUALS_LLM_MODEL: "", VIRTUALS_SKILL_LLM_MODEL: "" });
  for (const [key, value] of Object.entries({ VIRTUALS_LLM_MODEL: defaults.model, VIRTUALS_SKILL_LLM_MODEL: defaults.skillModel })) {
    assert.ok(readFileSync(".env.example", "utf8").includes(key + "=" + value));
    assert.ok(readFileSync("docker-compose.yml", "utf8").includes(key + ":-" + value));
  }
});
