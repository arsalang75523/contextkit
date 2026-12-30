import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { formatUnits, keccak256, stringToHex } from "viem";
import { acpIntentId, acpOperationSpec } from "@/lib/virtuals-acp-catalog";
import { readAcpTestnetJob, verifyAcpTestnetEscrow } from "@/lib/virtuals-acp-escrow";
import { acpJobId, acpPreviewChainId, acpWallet, observeAcpTestnetHistory } from "@/lib/virtuals-acp-history";
import type { AcpFixtureJob, AcpJobRef, AcpJobTerms, AcpTestnetTransport } from "./virtuals-acp-preview";

export type AcpReceiptHints = { fundingTxHash?: string; submitTxHash?: string; completeTxHash?: string };
type Invoke = (args: string[]) => Promise<unknown>;
const execFileAsync = promisify(execFile);
const chain = String(acpPreviewChainId);
const acceptedErrors = new Set(["NO_SIGNER", "NO_ACTIVE_AGENT", "NOT_AUTHENTICATED", "SESSION_NOT_FOUND", "VALIDATION_ERROR"]);

function errorCode(output: unknown) {
  if (!output || typeof output !== "object" || !("error" in output)) return null;
  const code = "code" in output ? String(output.code) : "";
  return acceptedErrors.has(code) ? code : "ACP_TESTNET_COMMAND_FAILED";
}

async function invokeAcpTestnet(args: string[]): Promise<unknown> {
  const { HOME, PATH, ACP_CONFIG_DIR, LANG, DBUS_SESSION_BUS_ADDRESS, XDG_RUNTIME_DIR } = process.env;
  const env = { HOME, PATH, ACP_CONFIG_DIR, LANG, DBUS_SESSION_BUS_ADDRESS, XDG_RUNTIME_DIR,
    NODE_ENV: "production", IS_TESTNET: "true" } as const;
  const execute = await execFileAsync("acp", args, { env, encoding: "utf8", timeout: 25_000, maxBuffer: 512 * 1024 }).catch(error => {
    if (error.code === "ENOENT") throw new Error("ACP_CLI_MISSING");
    try {
      const code = errorCode(JSON.parse(error.stdout ?? ""));
      if (code) return { stdout: JSON.stringify({ error: "acp", code }) };
    } catch { }
    throw new Error("ACP_TESTNET_COMMAND_UNCERTAIN");
  });
  try { return JSON.parse(execute.stdout) as unknown; }
  catch { throw new Error("ACP_TESTNET_COMMAND_UNCERTAIN"); }
}

export class VirtualsAcpTestnetCli implements AcpTestnetTransport {
  readonly mode = "base-sepolia-testnet";
  private readonly provider: string;

  constructor(private readonly options: {
    provider: string;
    allowWrites: boolean;
    hints?: AcpReceiptHints;
    invoke?: Invoke;
    readJob?: typeof readAcpTestnetJob;
    verifyEscrow?: typeof verifyAcpTestnetEscrow;
  }) {
    const provider = acpWallet(options.provider);
    if (!provider || process.env.NODE_ENV !== "test") throw new Error("ACP_TESTNET_CONFIGURATION");
    this.provider = provider;
  }

  async checkAgent() {
    const agent = await this.call(["agent", "whoami", "--json"]);
    if (!agent || typeof agent !== "object" || !("walletAddress" in agent) || acpWallet(agent.walletAddress) !== this.provider) {
      throw new Error("ACP_TESTNET_WRONG_AGENT");
    }
  }

  async checkReadiness() {
    await this.checkAgent();
    const output = await this.call(["job", "list", "--json"]);
    if (!output || typeof output !== "object" || !("jobs" in output) || !Array.isArray(output.jobs)) {
      throw new Error("ACP_TESTNET_HISTORY_UNAVAILABLE");
    }
  }

  async read(ref: AcpJobRef): Promise<AcpFixtureJob | null> {
    if (!this.allowedRef(ref)) return null;
    const history = await this.call(["job", "history", "--job-id", ref.jobId, "--chain-id", chain, "--json"]);
    const observation = observeAcpTestnetHistory(history, { jobId: ref.jobId, provider: this.provider });
    if (observation.status !== "observed") return null;
    return { ...ref, provider: observation.provider, client: observation.client,
      requirement: { intentId: observation.intentId }, status: observation.jobStatus };
  }

  async corroborate(ref: AcpJobRef, terms: AcpJobTerms): Promise<AcpFixtureJob | null> {
    if (!this.allowedRef(ref) || !this.validTerms(terms)) return null;
    const job = await this.read(ref);
    if (!job || job.client !== terms.client || job.provider !== terms.provider ||
      (job.requirement as { intentId: string }).intentId !== terms.intentId) return null;
    const binding = { ...ref, client: terms.client, provider: terms.provider };
    const chainJob = await (this.options.readJob ?? readAcpTestnetJob)(binding);
    if (!chainJob || chainJob.status !== job.status) return null;
    if (job.status === "expired" || job.status === "rejected") return job;
    if (job.status === "open") return chainJob.amountMicros === 0n ? job : null;
    if (chainJob.amountMicros !== BigInt(terms.budget.amountMicros)) return null;
    const withBudget = { ...job, budget: terms.budget };
    if (job.status === "budget_set") return withBudget;
    const { fundingTxHash, submitTxHash, completeTxHash } = this.options.hints ?? {};
    if (!fundingTxHash || job.status === "submitted" || (job.status === "completed" && (!submitTxHash || !completeTxHash))) return null;
    const escrow = await (this.options.verifyEscrow ?? verifyAcpTestnetEscrow)({
      ...binding, operation: terms.operation, fundingTxHash,
      ...(submitTxHash && completeTxHash && job.status === "completed" && {
        settlement: { submitTxHash, completeTxHash, expectedDeliverableHash: keccak256(stringToHex(terms.deliverable)) }
      })
    });
    if (!("grossMicros" in escrow) || escrow.grossMicros !== terms.budget.amountMicros) return null;
    if (job.status === "funded" && escrow.status === "funded") return { ...withBudget, confirmedFunding: true };
    if (job.status === "completed" && escrow.status === "settled") {
      return { ...withBudget, confirmedFunding: true, confirmedSettlement: true, deliverable: terms.deliverable };
    }
    return null;
  }

  async quote(ref: AcpJobRef, budget: AcpJobTerms["budget"], terms: AcpJobTerms) {
    if (budget.asset !== terms.budget.asset || budget.amountMicros !== terms.budget.amountMicros) throw new Error("ACP_TESTNET_BAD_QUOTE");
    await this.effect(ref, terms, "open", "set-budget", ["--amount", formatUnits(BigInt(budget.amountMicros), 6)]);
  }

  async submit(ref: AcpJobRef, deliverable: string, terms: AcpJobTerms) {
    if (deliverable !== terms.deliverable) throw new Error("ACP_TESTNET_BAD_DELIVERABLE");
    await this.effect(ref, terms, "funded", "submit", ["--deliverable", deliverable]);
  }

  private async effect(ref: AcpJobRef, terms: AcpJobTerms, status: "open" | "funded",
    action: "set-budget" | "submit", args: string[]) {
    if (!this.options.allowWrites || !this.allowedRef(ref) || !this.validTerms(terms)) throw new Error("ACP_TESTNET_WRITE_DISABLED");
    await this.checkAgent();
    const current = await this.corroborate(ref, terms);
    if (!current || current.status !== status || (status === "funded" && current.confirmedFunding !== true)) {
      throw new Error("ACP_TESTNET_STATE_UNVERIFIED");
    }
    const output = await this.call(["provider", action, "--job-id", ref.jobId, "--chain-id", chain, ...args, "--json"]);
    if (!output || typeof output !== "object" || !("success" in output) || output.success !== true ||
      !("action" in output) || output.action !== action || !("jobId" in output) || acpJobId(output.jobId) !== ref.jobId) {
      throw new Error("ACP_TESTNET_COMMAND_UNCERTAIN");
    }
  }

  private allowedRef(ref: AcpJobRef) {
    return ref.chainId === acpPreviewChainId && acpJobId(ref.jobId) === ref.jobId;
  }

  private validTerms(terms: AcpJobTerms) {
    const operation = acpOperationSpec(terms.operation);
    return terms.provider === this.provider && acpWallet(terms.client) === terms.client && terms.client !== this.provider &&
      acpIntentId.safeParse(terms.intentId).success && operation?.priceMicros === terms.budget.amountMicros &&
      terms.budget.asset === "USDC" && terms.deliverable === JSON.stringify({
        type: "contextkit-testnet-result", intentId: terms.intentId, operation: terms.operation
      });
  }

  private async call(args: string[]) {
    const output = await (this.options.invoke ?? invokeAcpTestnet)(args);
    const code = errorCode(output);
    if (code) throw new Error(code);
    return output;
  }
}
