import { createPublicClient, decodeEventLog, erc20Abi, http, parseAbi, TransactionReceiptNotFoundError, zeroAddress,
  type Hex, type TransactionReceipt
} from "viem";
import { baseSepolia } from "viem/chains";
import { skillSellerShareUsd } from "@/lib/pricing";
import { acpOperationSpec } from "@/lib/virtuals-acp-catalog";
import { acpJobId, acpPreviewChainId, acpWallet } from "@/lib/virtuals-acp-history";

// Base Sepolia deployment and six-decimal test token from @virtuals-protocol/acp-node-v2@0.1.15.
export const acpTestnetContract = "0x0b93793923cd5de81850af8604a233f3f24d461e";
export const acpTestnetToken = "0xecc22a8f6fd62388498fba19813e214605a2bdb3";
const acpTestnetRpc = "https://sepolia.base.org";
export const acpEscrowAbi = parseAbi([
  "function paymentToken() view returns (address)",
  "function getJob(uint256 jobId) view returns ((address client,uint8 status,address provider,uint48 expiredAt,address evaluator,address hook,uint256 budget,string description))",
  "event JobFunded(uint256 indexed jobId,address indexed client,uint256 amount)",
  "event JobSubmitted(uint256 indexed jobId,address indexed provider,bytes32 deliverable)",
  "event JobCompleted(uint256 indexed jobId,address indexed evaluator,bytes32 reason)",
  "event PaymentReleased(uint256 indexed jobId,address indexed provider,uint256 amount)"
]);

export function acpTestnetReader() {
  return createPublicClient({
    chain: baseSepolia,
    transport: http(acpTestnetRpc, { timeout: 8_000, retryCount: 0, fetchOptions: { redirect: "error" } })
  });
}

type Reader = Pick<ReturnType<typeof acpTestnetReader>, "getChainId" | "getBlock" | "readContract" | "getTransactionReceipt">;
type Terms = {
  chainId: number;
  jobId: string;
  operation: string;
  client: string;
  provider: string;
  fundingTxHash: string;
  settlement?: { submitTxHash: string; completeTxHash: string; expectedDeliverableHash: string };
};
type EscrowEvidence =
  | { status: "funded" | "settled"; grossMicros: number; netMicros?: number }
  | { status: "pending" | "unverified" | "rpc-unavailable" };

const hexHash = (value: string): value is Hex => /^0x[a-f0-9]{64}$/i.test(value);
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const position = (a: TransactionReceipt, b: TransactionReceipt) =>
  a.blockNumber < b.blockNumber || (a.blockNumber === b.blockNumber && a.transactionIndex < b.transactionIndex);

export async function readAcpTestnetJob(terms: Pick<Terms, "chainId" | "jobId" | "client" | "provider">, reader: Reader = acpTestnetReader()) {
  const id = acpJobId(terms.jobId), client = acpWallet(terms.client), provider = acpWallet(terms.provider);
  if (terms.chainId !== acpPreviewChainId || !id || !client || !provider || client === provider ||
    await reader.getChainId() !== acpPreviewChainId) return null;
  const safe = await reader.getBlock({ blockTag: "safe" });
  if (safe.number === null || !safe.hash) return null;
  const blockNumber = safe.number;
  const [job, token] = await Promise.all([
    reader.readContract({ address: acpTestnetContract, abi: acpEscrowAbi, functionName: "getJob", args: [BigInt(id)], blockNumber }),
    reader.readContract({ address: acpTestnetContract, abi: acpEscrowAbi, functionName: "paymentToken", blockNumber })
  ]);
  if (!same(token, acpTestnetToken) || !same(job.client, client) || !same(job.provider, provider) ||
    !same(job.evaluator, client) || !same(job.hook, zeroAddress) || (await reader.getBlock({ blockNumber })).hash !== safe.hash) return null;
  const status = (["open", "funded", "submitted", "completed", "rejected", "expired"] as const)[job.status];
  if (!status || (status === "open" || status === "funded") && BigInt(job.expiredAt) <= safe.timestamp) return null;
  return { status: status === "open" && job.budget > 0n ? "budget_set" as const : status, amountMicros: job.budget };
}

function transfers(receipt: TransactionReceipt, from: string, to: string) {
  return receipt.logs.flatMap(log => {
    if (log.removed || !same(log.address, acpTestnetToken) || !same(log.transactionHash, receipt.transactionHash) ||
      log.blockHash !== receipt.blockHash || log.blockNumber !== receipt.blockNumber) return [];
    try {
      const { args } = decodeEventLog({ abi: erc20Abi, eventName: "Transfer", topics: log.topics, data: log.data });
      return same(args.from, from) && same(args.to, to) ? [args.value] : [];
    } catch { return []; }
  });
}

function escrowEvents(receipt: TransactionReceipt) {
  return receipt.logs.flatMap(log => {
    if (log.removed || !same(log.address, acpTestnetContract) || !same(log.transactionHash, receipt.transactionHash) ||
      log.blockHash !== receipt.blockHash || log.blockNumber !== receipt.blockNumber) return [];
    try { return [decodeEventLog({ abi: acpEscrowAbi, topics: log.topics, data: log.data })]; }
    catch { return []; }
  });
}

export async function verifyAcpTestnetEscrow(terms: Terms, reader: Reader = acpTestnetReader()): Promise<EscrowEvidence> {
  const id = acpJobId(terms.jobId);
  const client = acpWallet(terms.client), provider = acpWallet(terms.provider);
  const spec = acpOperationSpec(terms.operation);
  const payout = terms.settlement;
  if (terms.chainId !== acpPreviewChainId || !id || !client || !provider || client === provider || !spec || !hexHash(terms.fundingTxHash) ||
    (payout && (!hexHash(payout.submitTxHash) || !hexHash(payout.completeTxHash) || !hexHash(payout.expectedDeliverableHash)))) {
    return { status: "unverified" };
  }
  const jobId = BigInt(id), price = BigInt(spec.priceMicros);
  try {
    if (await reader.getChainId() !== acpPreviewChainId) return { status: "unverified" };
    const safe = await reader.getBlock({ blockTag: "safe" });
    if (safe.number === null || !safe.hash) return { status: "rpc-unavailable" };
    const blockNumber = safe.number;
    const [job, token] = await Promise.all([
      reader.readContract({ address: acpTestnetContract, abi: acpEscrowAbi, functionName: "getJob", args: [jobId], blockNumber }),
      reader.readContract({ address: acpTestnetContract, abi: acpEscrowAbi, functionName: "paymentToken", blockNumber })
    ]);
    if (!same(token, acpTestnetToken) || !same(job.client, client) || !same(job.provider, provider) ||
      !same(job.hook, zeroAddress) || job.budget !== price) return { status: "unverified" };
    if (job.status === 0) return { status: "pending" };
    if (job.status !== 1 && job.status !== 2 && job.status !== 3) return { status: "unverified" };
    if (job.status === 1 && BigInt(job.expiredAt) <= safe.timestamp) return { status: "unverified" };

    async function receipt(hash: Hex) {
      const result = await reader.getTransactionReceipt({ hash });
      if (!same(result.transactionHash, hash) || result.status !== "success") return "unverified" as const;
      if (result.blockNumber > blockNumber) return "pending" as const;
      const block = await reader.getBlock({ blockNumber: result.blockNumber });
      return block.number === result.blockNumber && block.hash === result.blockHash ? result : "pending" as const;
    }
    async function pinned() { return (await reader.getBlock({ blockNumber })).hash === safe.hash; }

    const funding = await receipt(terms.fundingTxHash);
    if (typeof funding === "string") return { status: funding };
    const deposits = transfers(funding, client, acpTestnetContract);
    const funded = escrowEvents(funding).filter(event => event.eventName === "JobFunded" && event.args.jobId === jobId);
    const fundEvent = funded[0];
    if (funded.length !== 1 || fundEvent.eventName !== "JobFunded" || !same(fundEvent.args.client, client) ||
      fundEvent.args.amount !== price || deposits.length !== 1 || deposits[0] !== price) return { status: "unverified" };
    if (!payout) return await pinned() ? { status: "funded", grossMicros: spec.priceMicros } : { status: "pending" };
    if (job.status !== 3) return { status: "pending" };

    const submission = await receipt(payout.submitTxHash as Hex);
    if (typeof submission === "string") return { status: submission };
    const settlement = await receipt(payout.completeTxHash as Hex);
    if (typeof settlement === "string") return { status: settlement };
    if (!position(funding, submission) || !position(submission, settlement)) return { status: "unverified" };
    const submitted = escrowEvents(submission).filter(event => event.eventName === "JobSubmitted" && event.args.jobId === jobId);
    const submitEvent = submitted[0];
    if (submitted.length !== 1 || submitEvent.eventName !== "JobSubmitted" || !same(submitEvent.args.provider, provider) ||
      !same(submitEvent.args.deliverable, payout.expectedDeliverableHash)) return { status: "unverified" };
    const paid = escrowEvents(settlement);
    const completed = paid.filter(event => event.eventName === "JobCompleted" && event.args.jobId === jobId);
    const released = paid.filter(event => event.eventName === "PaymentReleased" && event.args.jobId === jobId);
    const completedEvent = completed[0], releaseEvent = released[0];
    if (completed.length !== 1 || completedEvent.eventName !== "JobCompleted" || !same(completedEvent.args.evaluator, job.evaluator) ||
      released.length !== 1 || releaseEvent.eventName !== "PaymentReleased" || !same(releaseEvent.args.provider, provider)) return { status: "unverified" };
    const minimum = spec.group === "buy" ? BigInt(Math.round(skillSellerShareUsd * 1_000_000)) : 1n;
    const net = releaseEvent.args.amount;
    const incoming = transfers(settlement, acpTestnetContract, provider);
    if (net < minimum || net > price || incoming.length !== 1 || incoming[0] !== net) return { status: "unverified" };
    return await pinned() ? { status: "settled", grossMicros: spec.priceMicros, netMicros: Number(net) } : { status: "pending" };
  } catch (error) {
    return { status: error instanceof TransactionReceiptNotFoundError ? "pending" : "rpc-unavailable" };
  }
}
