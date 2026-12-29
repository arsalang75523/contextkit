import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";

const script = readFileSync(new URL("deploy-virtuals-acp.sh", import.meta.url), "utf8");
const canaryCheck = script.match(/docker exec "\$1" node -e '([\s\S]*?)' "\$buyer" "\$provider" "\$2"/)?.[1];
const envCheck = script.match(/--entrypoint node app -e '([\s\S]*?)' "\$mode"/)?.[1];
assert(canaryCheck && envCheck);

const buyer = "0x" + "ab".repeat(20), provider = "0x" + "cd".repeat(20);
const flag = "CONTEXTKIT_ACP_ROBINHOOD_SEARCH_PILOT_ENABLED";
const token = "9".repeat(64);
const before = {
  CONTEXTKIT_ACP_MAINNET_ENABLED: "true", CONTEXTKIT_ACP_REQUIRED: "false",
  CONTEXTKIT_ACP_MAINNET_BUYER: buyer, CONTEXTKIT_ACP_MAINNET_PROVIDER: provider,
  CONTEXTKIT_ACP_WORKER_TOKEN: token,
};
const bridge = {
  scope: "one-live-canary-order", buyers: [buyer], buyer, provider, pendingJobs: [],
  expectedOfferings: [{ name: "contextkit_search", priceMicros: 50000, operations: ["skill-search", "skill-inspect"] },
    ...["core", "compile", "write", "buy"].map(name => ({ name: "contextkit_" + name }))],
};

function compare(mode, oldEnv, env) {
  const linuxFixture = "delete process.env.__CF_USER_TEXT_ENCODING;\n";
  return spawnSync(process.execPath, ["-e", linuxFixture + envCheck, mode], {
    env, encoding: "utf8", input: JSON.stringify(Object.entries(oldEnv).map(([k, v]) => k + "=" + v)),
  });
}

function check(stage, env, data) {
  const fetchMock = `globalThis.fetch = async (url, opts) => {
    if (url !== "http://127.0.0.1:3000/api/virtuals-acp/worker" ||
        opts.headers.Authorization !== "Bearer " + process.env.CONTEXTKIT_ACP_WORKER_TOKEN ||
        opts.method || opts.body) throw Error();
    return { ok: true, json: async () => (${JSON.stringify(data)}) };
  };\n`;
  return spawnSync(process.execPath, ["-e", fetchMock + canaryCheck, buyer, provider, stage], { env, encoding: "utf8" });
}

test("pilot deploy only allows its isolated flag to change", () => {
  const good = compare("pilot", before, { ...before, [flag]: "true" });
  assert.equal(good.status, 0, good.stderr);
  assert.match(good.stdout, /GLOBAL_ACP_OFF/);
  for (const changed of [{ CONTEXTKIT_ACP_REQUIRED: "true" }, { CONTEXTKIT_ACP_WORKER_TOKEN: "8".repeat(64) },
    { CONTEXTKIT_ACP_MAINNET_BUYER: provider }, { [flag]: "false" }]) {
    const bad = compare("pilot", before, { ...before, [flag]: "true", ...changed });
    assert.equal(bad.status, 1);
    assert(!bad.stderr.includes(token));
  }
});

test("the original ACP-off mode still rejects a live canary", () => {
  assert.equal(compare("off", before, before).status, 1);
  const inactive = { CONTEXTKIT_ACP_MAINNET_ENABLED: "false", CONTEXTKIT_ACP_REQUIRED: "false" };
  assert.equal(compare("off", inactive, inactive).status, 0);
});

test("bridge must be idle and scoped to the expected buyer before and after deploy", () => {
  assert.equal(check("before", before, bridge).status, 0);
  assert.equal(check("after", { ...before, [flag]: "true" }, bridge).status, 0);
  assert.equal(check("after", before, bridge).status, 1);
  assert.equal(check("before", before, { ...bridge, pendingJobs: [{ chainId: 4663, jobId: "5" }] }).status, 1);
  assert.equal(check("before", before, { ...bridge, buyer: provider }).status, 1);
  assert.equal(check("before", { ...before, CONTEXTKIT_ACP_REQUIRED: "true" }, bridge).status, 1);
});
