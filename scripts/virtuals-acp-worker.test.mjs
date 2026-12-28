import test from "node:test";
import assert from "node:assert/strict";
import { checkOfferings, jobRef, step } from "./virtuals-acp-worker.mjs";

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

test("registry preflight does not serve an offering still advertised as discovery-only", () => {
  const names = ["contextkit-core", "contextkitsearch", "contextkit-compile", "contextkit-write", "contextkit-buy"];
  const expected = names.map(name => ({ name, priceMicros: 50000 }));
  const actual = names.map(name => ({ name: name.replaceAll("-", "_"), priceType: "fixed", priceValue: "0.05", description: "Pays in ACP." }));
  assert.equal(checkOfferings(expected, actual), true);
  actual[0].description = "This listing is discovery only.";
  assert.equal(checkOfferings(expected, actual), false);
});
