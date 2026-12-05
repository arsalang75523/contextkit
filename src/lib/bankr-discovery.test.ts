import assert from "node:assert/strict";
import test from "node:test";
import config from "../../bankr.x402.json";
import type { ExperienceService } from "@/services/experience-service";
import { experienceBuySchema, experienceSearchSchema } from "@/types/api";

const search = config.services["contextkit-experience-search"];
const buy = config.services["contextkit-experience-buy"];
const skillId = "exp_1234567890abcdef12345678";

test("Bankr discovery metadata documents a public search and the search-to-clone contract", () => {
  type SearchResult = Awaited<ReturnType<ExperienceService["search"]>>["results"][number];
  type Purchase = Awaited<ReturnType<ExperienceService["buy"]>>;

  const query = {
    mode: "skill-search",
    skillId,
    query: "context compression",
    tags: ["compression"],
    ecosystems: ["automation"],
    compatibility: ["codex"],
    limit: 2,
    verifiedOnly: true,
    includePrivate: false
  };
  assert.deepEqual(experienceSearchSchema.parse(query), query);
  assert.deepEqual(Object.keys(search.schema.input.properties).sort(), Object.keys(query).sort());
  assert.deepEqual(Object.keys(search.schema.output.properties.results.items.properties), [
    "id", "title", "summary", "score", "priceUsd", "skill", "validation", "repository"
  ] satisfies Array<keyof SearchResult>);
  assert.deepEqual(Object.keys(buy.schema.output.properties), [
    "experience", "purchase", "skill", "installBundle", "license"
  ] satisfies Array<keyof Purchase>);
  assert.equal(experienceBuySchema.parse({ mode: "skill-clone", skillId, buyerId: "agent:team-42" }).skillId, skillId);
  assert.match(buy.schema.input.properties.skillId.description, /results\[\]\.id/);
  for (const service of [search, buy]) {
    assert.ok(service.tags.length <= 5);
    assert.ok(service.tags.includes("contextkit"));
  }
});
