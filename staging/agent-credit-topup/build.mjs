import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export async function buildAgentTopUpBankrProject() {
  const config = await readFile(new URL("bankr.x402.json", import.meta.url), "utf8");
  const source = await readFile(new URL("handler.ts", import.meta.url), "utf8");
  const { services, network, currency } = JSON.parse(config);
  const tiers = [5, 10].map(amount => ({ amount, name: `contextkit-credit-topup-${amount}` }));
  if (network !== "base" || currency !== "USDC" || Object.keys(services).length !== tiers.length ||
      tiers.some(({ amount, name }) => services[name]?.price !== amount.toFixed(2) || services[name]?.paymentScheme !== "exact")) {
    throw new Error("The staging Bankr prices must match the two exact top-up tiers.");
  }

  const project = await mkdtemp(join(tmpdir(), "contextkit-topup-bankr-"));
  await writeFile(join(project, "bankr.x402.json"), config);
  for (const { amount, name } of tiers) {
    // Bankr bundles each service separately; keep its handler self-contained.
    const directory = join(project, "x402", name);
    await mkdir(directory, { recursive: true });
    await writeFile(join(directory, "index.ts"), `${source}\nexport default createBankrTopUpHandler(${amount});\n`);
  }
  return project;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(await buildAgentTopUpBankrProject());
}
