import test from "node:test";
import assert from "node:assert/strict";
import { acpExpectedOfferings } from "../src/lib/virtuals-acp-catalog.ts";
import { checkOfferings, cliEnv, diagnose, jobRef, listedProviderJobs, offeringIssues, selectNextJob, step, workerConfig } from "./virtuals-acp-worker.mjs";

test("managed ACP keyring settings reach the CLI without bridge secrets or network overrides", () => {
  const keyring = {
    PATH: "/usr/local/bin:/usr/bin",
    HOME: "/home/node",
    TS_KEYRING_BACKEND: "file",
    KEYRING_FILE_MASTER_KEY: "a".repeat(64),
    XDG_CONFIG_HOME: "/home/node/.config",
    XDG_DATA_HOME: "/home/node/.local/share"
  };
  assert.deepEqual(cliEnv({
    ...keyring,
    CONTEXTKIT_ACP_WORKER_TOKEN: "b".repeat(64),
    ACP_WALLET_RPC_URL: "https://rpc.example.test",
    ACP_SERVER_URL: "https://server.example.test",
    NODE_OPTIONS: "--require=./unexpected.js",
    IS_TESTNET: "true",
    NODE_ENV: "development"
  }), { ...keyring, IS_TESTNET: "false", NODE_ENV: "production" });
});

test("worker quotes only one supported, exact-price provider job on its selected mainnet", async () => {
  const provider = "0x" + "ab".repeat(20), ref = jobRef(4663, "19");
  const config = { provider, expectedOfferings: [{ priceMicros: 50000, operations: ["skill-search"] }] };
  const commands = [];
  const invoke = async args => {
    commands.push(args);
    if (args[0] === "job") return { fixture: true };
    if (args[0] === "agent") return { walletAddress: provider };
    return { success: true, action: "set-budget", jobId: 19 };
  };
  assert.equal(await step({ ref, config, invoke, bridge: async () => ({ status: "quote", currency: "USDG", priceMicros: 50000 }) }), "quoted");
  assert.deepEqual(commands.at(-1), ["provider", "set-budget", "--amount", "0.050000", "--job-id", "19", "--chain-id", "4663"]);
  await assert.rejects(step({ ref, config, invoke, bridge: async () => ({ status: "quote", currency: "USDC", priceMicros: 50000 }) }), /WRITE_UNCERTAIN/);
  await assert.rejects(step({ ref, config, invoke, bridge: async () => ({ status: "submit", deliverable: "private result" }) }), /WRITE_UNCERTAIN/);
  assert.equal(commands.filter(args => args[0] === "provider").length, 1);
  assert.equal(jobRef(84532, "19"), null);
});

test("registry preflight requires all five exact names, prices, and schemas with no extra funds", () => {
  const expected = acpExpectedOfferings();
  const actual = expected.map(({ name, registry }) => ({ name, ...structuredClone(registry) }));
  assert.equal(checkOfferings(expected, actual), true);
  actual[0].name = "contextkit-core";
  actual[1].description = "This listing is discovery only.";
  actual[2].requirements = "Any instructions";
  actual[3].requiredFunds = true;
  actual[4].deliverable.properties.operation.enum = ["skill-search"];
  assert.equal(checkOfferings(expected, actual), false);
  assert.deepEqual(offeringIssues(expected, actual), ["contextkit_core: name", "contextkit_search: description",
    "contextkit_compile: requirements", "contextkit_write: requiredFunds", "contextkit_buy: deliverable"]);
});

test("diagnosis only reads one history and returns a fixed safe reason from the private bridge", async () => {
  const ref = jobRef(8453, "83492"), history = { fixture: "not printed" };
  const invoke = async args => {
    assert.deepEqual(args, ["job", "history", "--job-id", "83492", "--chain-id", "8453"]);
    return history;
  };
  const bridge = async (payload, readOnly) => {
    assert.deepEqual(payload, { ref, history });
    assert.equal(readOnly, true);
    return { reason: "job-expired", token: "not printed" };
  };
  assert.equal(await diagnose({ ref, bridge, invoke }), "job-expired");
  await assert.rejects(diagnose({ ref, invoke, bridge: async () => ({ reason: "potentially private content" }) }), /ACP_BRIDGE_FAILED/);
});

test("worker validates its cohort and rotates past waiting jobs without starving intake", () => {
  const provider = "0x" + "ab".repeat(20), buyer = "0x" + "bc".repeat(20), second = "0x" + "cd".repeat(20);
  const base = jobRef(8453, "11"), robinhood = jobRef(4663, "11"), fresh = jobRef(8453, "12");
  const config = { provider, buyer, buyers: [buyer, second], scope: "bounded-buyer-cohort", pendingJobs: [base, robinhood] };
  assert.equal(workerConfig(config, provider), config);
  assert.throws(() => workerConfig({ ...config, buyers: [buyer, provider] }, provider), /ACP_WRONG_AGENT/);
  assert.throws(() => workerConfig({ ...config, pendingJobs: [{}] }, provider), /ACP_WRONG_AGENT/);
  assert.deepEqual(listedProviderJobs([
    { chainId: 8453, onChainJobId: "11", providerAddress: provider, clientAddress: buyer, legacy: false },
    { chainId: 4663, onChainJobId: "11", providerAddress: provider, clientAddress: second, legacy: false },
    { chainId: 4663, onChainJobId: "13", providerAddress: second, clientAddress: buyer, legacy: false }
  ], config), [base, robinhood]);
  const queue = new Map([["8453:11", base], ["8453:12", fresh]]);
  let cursor;
  const served = [];
  for (let i = 0; i < 4; i++) {
    const picked = selectNextJob(config.pendingJobs, queue, cursor);
    served.push(picked.ref);
    cursor = picked.cursor;
  }
  assert.deepEqual(served, [robinhood, fresh, base, fresh]);
});
