import { spawnSync } from "node:child_process";
import { acpOperationSpec } from "../src/lib/virtuals-acp-catalog";
import { verifyAcpTestnetEscrow } from "../src/lib/virtuals-acp-escrow";
import { acpJobId, acpPreviewChainId, acpWallet, observeAcpTestnetHistory } from "../src/lib/virtuals-acp-history";

const [jobId, provider, ...proof] = process.argv.slice(2);
const [operation, fundingTxHash, submitTxHash, completeTxHash, expectedDeliverableHash] = proof;
if (!jobId || !acpJobId(jobId) || !acpWallet(provider) || ![0, 2, 5].includes(proof.length)
  || (proof.length && (!acpOperationSpec(operation) || proof.slice(1).some(value => !/^0x[a-f0-9]{64}$/i.test(value))))) {
  console.error("Usage: npm run acp:observe -- JOB_ID PROVIDER [OPERATION FUND_TX [SUBMIT_TX COMPLETE_TX EXPECTED_RESULT_HASH]]");
  process.exit(2);
}

const { HOME, PATH, ACP_CONFIG_DIR, LANG } = process.env;
const checked = spawnSync("acp", ["job", "history", "--job-id", jobId, "--chain-id", String(acpPreviewChainId), "--json"], {
  env: { HOME, PATH, ACP_CONFIG_DIR, LANG, NODE_ENV: "production", IS_TESTNET: "true" },
  stdio: ["ignore", "pipe", "pipe"], encoding: "utf8", timeout: 15_000, maxBuffer: 512 * 1024
});

function json(value: string) {
  try { return JSON.parse(value) as unknown; }
  catch { return null; }
}

if (checked.error || checked.status !== 0) {
  const code = (json(checked.stdout ?? "") ?? json(checked.stderr ?? "")) as { code?: string } | null;
  console.error(checked.error && (checked.error as NodeJS.ErrnoException).code === "ENOENT" ? "ACP_CLI_MISSING"
    : code?.code === "NO_SIGNER" ? "ACP_TESTNET_NO_SIGNER" : "ACP_TESTNET_HISTORY_UNAVAILABLE");
  process.exit(1);
}

const observed = observeAcpTestnetHistory(json(checked.stdout), { jobId, provider });
if (observed.status !== "observed") {
  console.error(observed.status);
  process.exit(1);
}
if (proof.length === 0) {
  console.log("ACP_TESTNET_OBSERVED", observed.jobStatus, "PAYMENT_NOT_VERIFIED");
} else {
  void verifyAcpTestnetEscrow({
    chainId: acpPreviewChainId, jobId, operation, fundingTxHash, client: observed.client, provider: observed.provider,
    ...(proof.length === 5 && { settlement: { submitTxHash, completeTxHash, expectedDeliverableHash } })
  }).then(result => {
    if (result.status !== "funded" && result.status !== "settled") {
      console.error("ACP_TESTNET_ESCROW_NOT_VERIFIED", result.status);
      process.exitCode = 1;
      return;
    }
    console.log("ACP_TESTNET_ESCROW_VERIFIED", result.status, "grossMicros=" + result.grossMicros,
      ...(result.netMicros === undefined ? [] : ["netMicros=" + result.netMicros]));
  });
}
