import assert from "node:assert/strict";
import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { buildAgentTopUpBankrProject } from "../staging/agent-credit-topup/build.mjs";

test("isolated Bankr build packages self-contained handlers for both exact top-up prices", async (t) => {
  const project = await buildAgentTopUpBankrProject();
  t.after(() => rm(project, { recursive: true, force: true }));
  const config = JSON.parse(await readFile(join(project, "bankr.x402.json"), "utf8"));
  assert.deepEqual(Object.keys(config.services).sort(), ["contextkit-credit-topup-10", "contextkit-credit-topup-5"]);
  const production = JSON.parse(await readFile(new URL("../bankr.x402.json", import.meta.url), "utf8"));
  for (const amount of [5, 10]) {
    const name = `contextkit-credit-topup-${amount}`;
    assert.equal(config.services[name].price, amount.toFixed(2));
    assert.equal(config.services[name].paymentScheme, "exact");
    assert.equal(production.services[name], undefined);
    const handler = await readFile(join(project, "x402", name, "index.ts"), "utf8");
    assert.doesNotMatch(handler, /^import /m);
    assert.match(handler, new RegExp(`export default createBankrTopUpHandler\\(${amount}\\);`));
  }
});
