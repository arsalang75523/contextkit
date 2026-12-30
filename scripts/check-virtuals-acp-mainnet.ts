import { nativeX402Chains } from "../src/lib/native-x402-chains";
import { acpExpectedOfferings, acpOperationSpec } from "../src/lib/virtuals-acp-catalog";
import { checkAcpMainnetDeployment, verifyAcpMainnetEscrow, verifyAcpMainnetReturn, type AcpMainnetNetwork } from "../src/lib/virtuals-acp-escrow";
import { acpJobId, acpWallet } from "../src/lib/virtuals-acp-history";

function usage(): never {
  console.error("Usage: npm run acp:mainnet:check -- [base|robinhood]");
  console.error("Receipt: npm run acp:mainnet:check -- NETWORK receipt JOB_ID OPERATION CLIENT PROVIDER FUND_TX [SUBMIT_TX COMPLETE_TX EXPECTED_RESULT_HASH]");
  console.error("Refund: npm run acp:mainnet:check -- NETWORK refund JOB_ID OPERATION CLIENT PROVIDER FUND_TX REFUND_TX");
  process.exit(2);
}

async function main(args: string[]) {
  const [network, mode, ...proof] = args;
  if (network !== undefined && network !== "base" && network !== "robinhood") usage();
  if (!mode) {
    const networks: AcpMainnetNetwork[] = network ? [network] : ["base", "robinhood"];
    const results = await Promise.all(networks.map(chain => checkAcpMainnetDeployment(chain)));
    console.log(JSON.stringify({ mode: "read-only", deployments: results, expectedOfferings: acpExpectedOfferings(),
      startsOrderIntake: false, agentReadinessVerified: false }, null, 2));
    process.exitCode = results.some(result => result.status !== "verified") ? 1 : 0;
    return;
  }
  const refund = mode === "refund";
  if (!network || (refund ? proof.length !== 6 : mode !== "receipt" || ![5, 8].includes(proof.length))) usage();
  const [jobId, operation, client, provider, fundingTxHash, nextTxHash, completeTxHash, expectedDeliverableHash] = proof;
  if (!acpJobId(jobId) || !acpOperationSpec(operation) || !acpWallet(client) || !acpWallet(provider) ||
    proof.slice(4).some(value => !/^0x[a-f0-9]{64}$/i.test(value))) usage();
  const terms = { chainId: nativeX402Chains[network].chainId, jobId, operation, client, provider, fundingTxHash };
  const result = refund ? await verifyAcpMainnetReturn(network, { ...terms, refundTxHash: nextTxHash })
    : await verifyAcpMainnetEscrow(network, {
      ...terms, ...(nextTxHash && { settlement: { submitTxHash: nextTxHash, completeTxHash, expectedDeliverableHash } })
    });
  console.log(JSON.stringify({ mode: "read-only", ...result, creditsDebited: false, entitlementGranted: false }, null, 2));
  process.exitCode = result.status === (refund ? "returned" : nextTxHash ? "settled" : "funded") ? 0 : 1;
}

void main(process.argv.slice(2)).catch(() => {
  console.error("ACP_MAINNET_CHECK_FAILED");
  process.exitCode = 1;
});
