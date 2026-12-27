import { randomBytes } from "node:crypto";
import { z } from "zod";
import { closeDatabase } from "../src/db/client";
import { acpOperationSpec } from "../src/lib/virtuals-acp-catalog";
import { acpJobId, acpPreviewChainId, acpWallet } from "../src/lib/virtuals-acp-history";
import { AccountService } from "../src/services/account-service";
import { ApiKeyService } from "../src/services/api-key-service";
import { CreditService } from "../src/services/credit-service";
import { ExperienceService } from "../src/services/experience-service";
import { VirtualsAcpProcessor } from "../src/services/virtuals-acp-preview";
import { acpStageDatabase, acpStagingExecutor } from "../src/services/virtuals-acp-stage";
import { VirtualsAcpTestnetCli } from "../src/services/virtuals-acp-testnet";
import { AppKV } from "../src/storage/app-kv";

const marker = "virtuals-acp-testnet:isolated-database";
const hash = z.string().regex(/^0x[a-f0-9]{64}$/i);
const keyInput = z.string().min(1).max(160).optional();
const prepareSchema = z.object({ operation: z.string(), clientWallet: z.string(), apiKey: keyInput, body: z.record(z.string(), z.unknown()) }).strict();
const stepSchema = z.object({
  jobId: z.string(), apiKey: keyInput, fundingTxHash: hash.optional(), submitTxHash: hash.optional(), completeTxHash: hash.optional()
}).strict().refine(value => acpJobId(value.jobId) === value.jobId && Boolean(value.submitTxHash) === Boolean(value.completeTxHash)
  && (!value.submitTxHash || Boolean(value.fundingTxHash)));
const resultSchema = z.object({ intentId: z.string(), apiKey: keyInput, resultSecret: z.string().optional() }).strict();

async function input() {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    size += bytes.length;
    if (size > 2 * 1024 * 1024) throw new Error("ACP_TESTNET_INPUT_TOO_LARGE");
    chunks.push(bytes);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
}

async function main() {
  const [command, flag, ...extra] = process.argv.slice(2);
  if (extra.length || !["check", "init", "fixture-account", "prepare", "step", "result"].includes(command) ||
    (command === "step" ? flag !== "--apply" : flag !== undefined)) throw new Error("ACP_TESTNET_USAGE");
  const provider = acpWallet(process.env.ACP_TESTNET_PROVIDER);
  if (!provider || process.env.NODE_ENV !== "test") throw new Error("ACP_TESTNET_CONFIGURATION");
  const readOnly = new VirtualsAcpTestnetCli({ provider, allowWrites: false });
  if (command === "check") {
    await readOnly.checkReadiness();
    console.log("ACP_TESTNET_READ_OK");
    return;
  }

  if (process.env.DATABASE_URL) throw new Error("ACP_TESTNET_UNSET_DATABASE_URL");
  const dsn = acpStageDatabase(process.env.ACP_TESTNET_DATABASE_URL ?? "");
  const computeKey = process.env.ACP_TESTNET_COMPUTE_API_KEY;
  // Existing app settings and secrets must not bleed into this process.
  for (const key of Object.keys(process.env)) {
    if (/^(CONTEXTKIT_|VIRTUALS_|BANKR_|X402_|RESEND_)/.test(key)) delete process.env[key];
  }
  process.env.DATABASE_URL = dsn;
  const env = {
    CONTEXTKIT_PAYMENT_PROVIDER: "native", CONTEXTKIT_COMPUTE_PROVIDER: "virtuals", VIRTUALS_API_KEY: computeKey,
    CONTEXTKIT_MARKETPLACE_BETA_MODE: "true", CONTEXTKIT_CREDIT_TOPUPS_PAUSED: "true"
  };
  const store = new AppKV(), keys = new ApiKeyService(env);
  if (command === "init") {
    if ((await store.list("")).length) throw new Error("ACP_TESTNET_DATABASE_NOT_EMPTY");
    await store.withLock(marker, async locked => {
      if (await locked.get(marker)) throw new Error("ACP_TESTNET_DATABASE_NOT_EMPTY");
      await locked.set(marker, { provider, chainId: acpPreviewChainId });
    });
    console.log("ACP_TESTNET_DATABASE_OK");
    return;
  }
  const stage = await store.get<{ provider: string; chainId: number }>(marker);
  if (stage?.provider !== provider || stage.chainId !== acpPreviewChainId) throw new Error("ACP_TESTNET_DATABASE_NOT_INITIALIZED");
  if (command === "fixture-account") {
    const id = randomBytes(12).toString("hex");
    const account = await new AccountService(env).signup({
      name: "ACP staging fixture", email: id + "@example.invalid", password: randomBytes(32).toString("hex")
    });
    await new ExperienceService(env).setSellerBetaAccess(account.id, true, "acp-testnet");
    await new CreditService(env).grant({ ownerId: account.id, amountUsd: 5, note: "Disposable Base Sepolia fixture, not money" });
    const created = await keys.create({ name: "ACP staging fixture", environment: "live", scopes: ["context:write"] }, account.id);
    console.log(JSON.stringify({ apiKey: created.key }));
    return;
  }
  const raw = await input();
  if (command === "step") {
    const { apiKey, jobId, ...hints } = stepSchema.parse(raw);
    const transport = new VirtualsAcpTestnetCli({ provider, allowWrites: true, hints });
    await transport.checkAgent();
    const worker = new VirtualsAcpProcessor({ expectedProvider: provider, store, apiKeys: keys, transport,
      ...acpStagingExecutor(env, apiKey) });
    const outcome = await worker.handle({ chainId: acpPreviewChainId, jobId });
    console.log(JSON.stringify({ outcome }));
    if (outcome === "review") process.exitCode = 1;
    return;
  }
  if (command === "prepare") {
    const args = prepareSchema.parse(raw);
    const spec = acpOperationSpec(args.operation);
    if (!spec || (spec.group === "core" || spec.group === "compile") && !computeKey) throw new Error("ACP_TESTNET_OPERATION_NOT_READY");
    const worker = new VirtualsAcpProcessor({ expectedProvider: provider, store, apiKeys: keys, transport: readOnly,
      ...acpStagingExecutor(env, args.apiKey) });
    console.log(JSON.stringify(await worker.prepare(args)));
    return;
  }
  const args = resultSchema.parse(raw);
  const worker = new VirtualsAcpProcessor({ expectedProvider: provider, store, apiKeys: keys, transport: readOnly,
    ...acpStagingExecutor(env) });
  const result = await worker.result(args.intentId, args);
  if (result === null) throw new Error("ACP_TESTNET_RESULT_NOT_READY");
  console.log(JSON.stringify(result));
}

main().catch(error => {
  const code = error instanceof Error ? error.message : "";
  console.error(/^(ACP_[A-Z_]+|NO_SIGNER|NO_ACTIVE_AGENT|NOT_AUTHENTICATED|acp_account_required|invalid_acp_input)$/.test(code) ? code : "ACP_TESTNET_FAILED");
  process.exitCode = 1;
}).finally(async () => {
  try { await closeDatabase(); }
  catch { console.error("ACP_TESTNET_DATABASE_CLOSE_FAILED"); process.exitCode = 1; }
});
