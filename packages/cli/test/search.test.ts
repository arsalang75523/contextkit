import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));

// Echo the request body instead of contacting the search API.
const mockFetch = "data:text/javascript,globalThis.fetch = async (_, init) => Response.json(JSON.parse(init.body))";

function search(...args: string[]) {
  const result = spawnSync(process.execPath, ["--import", "tsx", "--import", mockFetch, cli, "skill", "search", "demo", ...args], {
    encoding: "utf8",
    env: { ...process.env, CONTEXTKIT_API_KEY: "test" }
  });
  assert.ifError(result.error);
  return result;
}

for (const args of [["--limit", "5cats"], ["--limit=1.9"], ["--limit=5=1"], ["--limit"], ["--limit="], ["--limit", "0"]]) {
  test(`skill search rejects ${args.join(" ")} before sending a request`, () => {
    const result = search(...args);
    assert.equal(result.status, 1);
    assert.deepEqual(JSON.parse(result.stderr), { error: "--limit must be a positive integer." });
  });
}

test("skill search forwards a positive integer and omits an unspecified limit", () => {
  assert.equal(JSON.parse(search("--limit", "5").stdout).limit, 5);
  assert.equal(JSON.parse(search("--limit=10").stdout).limit, 10);
  assert.equal(JSON.parse(search().stdout).limit, undefined);
});
