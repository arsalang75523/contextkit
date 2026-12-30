import { createPublicClient, decodeEventLog, erc20Abi, http, parseAbi, toEventSelector, toHex, TransactionReceiptNotFoundError, zeroAddress,
  type Address, type Hex, type PublicClient, type TransactionReceipt
} from "viem";
import { baseSepolia } from "viem/chains";
import { nativeX402Chains, type NativeX402Chain } from "@/lib/native-x402-chains";
import { skillSellerShareUsd } from "@/lib/pricing";
import { acpOperationSpec } from "@/lib/virtuals-acp-catalog";
import { acpJobId, acpPreviewChainId, acpWallet } from "@/lib/virtuals-acp-history";

// Base Sepolia deployment and six-decimal test token from @virtuals-protocol/acp-node-v2@0.1.15.
export const acpTestnetContract = "0x0b93793923cd5de81850af8604a233f3f24d461e";
export const acpTestnetToken = "0xecc22a8f6fd62388498fba19813e214605a2bdb3";
const acpTestnetRpc = "https://sepolia.base.org";
// The SDK pins the same ACP v2 address on both mainnets, but different assets.
export const acpMainnetContract = "0x238e541bfefd82238730d00a2208e5497f1832e0";
export type AcpMainnetNetwork = NativeX402Chain;
const mainnetProfile = (network: AcpMainnetNetwork) => ({ ...nativeX402Chains[network], contract: acpMainnetContract, mainnet: true } as const);

export const acpEscrowAbi = parseAbi([
  "function paymentToken() view returns (address)",
  "function platformFeeBP() view returns (uint256)",
  "function evaluatorFeeBP() view returns (uint256)",
  "function getJob(uint256 jobId) view returns ((address client,uint8 status,address provider,uint48 expiredAt,address evaluator,address hook,uint256 budget,string description))",
  "event JobFunded(uint256 indexed jobId,address indexed client,uint256 amount)",
  "event JobSubmitted(uint256 indexed jobId,address indexed provider,bytes32 deliverable)",
  "event JobCompleted(uint256 indexed jobId,address indexed evaluator,bytes32 reason)",
  "event JobRejected(uint256 indexed jobId,address indexed rejector,bytes32 reason)",
  "event JobExpired(uint256 indexed jobId)",
  "event Refunded(uint256 indexed jobId,address indexed client,uint256 amount)",
  "event PaymentReleased(uint256 indexed jobId,address indexed provider,uint256 amount)"
]);

export function acpTestnetReader() {
  return createPublicClient({
    chain: baseSepolia,
    transport: http(acpTestnetRpc, { timeout: 8_000, retryCount: 0, fetchOptions: { redirect: "error" } })
  });
}

function acpMainnetReader(network: AcpMainnetNetwork) {
  return createPublicClient({
    transport: http(mainnetProfile(network).rpcUrl, { timeout: 8_000, retryCount: 0, fetchOptions: { redirect: "error" } })
  });
}

type Receipt = Pick<TransactionReceipt, "blockHash" | "blockNumber" | "logs" | "status" | "transactionHash" | "transactionIndex">;
type Reader = Pick<PublicClient, "getChainId" | "readContract"> & {
  getBlock(args: { blockTag: "safe" } | { blockNumber: bigint }): Promise<{ number: bigint | null; hash: Hex | null; timestamp: bigint }>;
  getTransactionReceipt(args: { hash: Hex }): Promise<Receipt>;
};
type EscrowNetwork = { chainId: number; contract: Address; asset: Address; mainnet: boolean };
type Terms = {
  chainId: number;
  jobId: string;
  operation: string;
  client: string;
  provider: string;
  fundingTxHash: string;
  settlement?: { submitTxHash: string; completeTxHash: string; expectedDeliverableHash: string };
};
type UnconfirmedEvidence = { status: "pending" | "unverified" | "rpc-unavailable" };
type EscrowEvidence =
  | { status: "funded"; grossMicros: number }
  | { status: "settled"; grossMicros: number; netMicros: number }
  | UnconfirmedEvidence;
type ReturnEvidence =
  | { status: "returned"; grossMicros: number; returnMicros: number; terminal: "rejected" | "expired" }
  | UnconfirmedEvidence;

const hexHash = (value: string): value is Hex => /^0x[a-f0-9]{64}$/i.test(value);
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const position = (a: Receipt, b: Receipt) =>
  a.blockNumber < b.blockNumber || (a.blockNumber === b.blockNumber && a.transactionIndex < b.transactionIndex);

export async function checkAcpMainnetDeployment(network: AcpMainnetNetwork, reader: Reader = acpMainnetReader(network)) {
  const { chainId, contract, asset, symbol, decimals } = mainnetProfile(network);
  const expected = { network, chainId, contract, asset, symbol };
  try {
    if (await reader.getChainId() !== chainId) return { ...expected, status: "unverified" } as const;
    const safe = await reader.getBlock({ blockTag: "safe" });
    if (safe.number === null || !safe.hash) return { ...expected, status: "rpc-unavailable" } as const;
    const blockNumber = safe.number;
    const [token, units, platformFee, evaluatorFee] = await Promise.all([
      reader.readContract({ address: contract, abi: acpEscrowAbi, functionName: "paymentToken", blockNumber }),
      reader.readContract({ address: asset, abi: erc20Abi, functionName: "decimals", blockNumber }),
      reader.readContract({ address: contract, abi: acpEscrowAbi, functionName: "platformFeeBP", blockNumber }),
      reader.readContract({ address: contract, abi: acpEscrowAbi, functionName: "evaluatorFeeBP", blockNumber })
    ]);
    if (!same(token, asset) || units !== decimals || platformFee + evaluatorFee >= 10_000n) {
      return { ...expected, status: "unverified" } as const;
    }
    if ((await reader.getBlock({ blockNumber })).hash !== safe.hash) return { ...expected, status: "rpc-unavailable" } as const;
    return { ...expected, status: "verified", decimals, safeBlock: String(blockNumber),
      platformFeeBps: Number(platformFee), evaluatorFeeBps: Number(evaluatorFee) } as const;
  } catch {
    return { ...expected, status: "rpc-unavailable" } as const;
  }
}

export async function readAcpTestnetJob(terms: Pick<Terms, "chainId" | "jobId" | "client" | "provider">, reader: Reader = acpTestnetReader()) {
  const job = await readAcpJob(terms, { chainId: acpPreviewChainId, contract: acpTestnetContract, asset: acpTestnetToken, mainnet: false }, reader);
  return job && { status: job.status, amountMicros: job.amountMicros };
}

export function readAcpMainnetJob(network: AcpMainnetNetwork, terms: Pick<Terms, "chainId" | "jobId" | "client" | "provider">,
  reader: Reader = acpMainnetReader(network)) {
  return readAcpJob(terms, mainnetProfile(network), reader);
}

async function readAcpJob(terms: Pick<Terms, "chainId" | "jobId" | "client" | "provider">, profile: EscrowNetwork, reader: Reader) {
  const id = acpJobId(terms.jobId), client = acpWallet(terms.client), provider = acpWallet(terms.provider);
  if (terms.chainId !== profile.chainId || !id || !client || !provider || client === provider ||
    await reader.getChainId() !== profile.chainId) return null;
  const safe = await reader.getBlock({ blockTag: "safe" });
  if (safe.number === null || !safe.hash) return null;
  const blockNumber = safe.number;
  const [job, token] = await Promise.all([
    reader.readContract({ address: profile.contract, abi: acpEscrowAbi, functionName: "getJob", args: [BigInt(id)], blockNumber }),
    reader.readContract({ address: profile.contract, abi: acpEscrowAbi, functionName: "paymentToken", blockNumber })
  ]);
  if (!same(token, profile.asset) || !same(job.client, client) || !same(job.provider, provider) ||
    !same(job.evaluator, client) || !same(job.hook, zeroAddress) || (await reader.getBlock({ blockNumber })).hash !== safe.hash) return null;
  const status = (["open", "funded", "submitted", "completed", "rejected", "expired"] as const)[job.status];
  if (!status) return null;
  if ((status === "open" || status === "funded") && BigInt(job.expiredAt) <= safe.timestamp) {
    if (profile.mainnet && status === "open") return { status: "expired" as const, amountMicros: job.budget, blockNumber, expiresAt: Number(job.expiredAt) };
    return null;
  }
  return { status: status === "open" && job.budget > 0n ? "budget_set" as const : status,
    amountMicros: job.budget, blockNumber, expiresAt: Number(job.expiredAt) };
}

export type AcpMainnetReceiptHints = { fundingTxHash?: Hex; submitTxHash?: Hex; completeTxHash?: Hex };
const receiptTopics = {
  fundingTxHash: toEventSelector("JobFunded(uint256,address,uint256)"),
  submitTxHash: toEventSelector("JobSubmitted(uint256,address,bytes32)"),
  completeTxHash: toEventSelector("JobCompleted(uint256,address,bytes32)")
} as const;

// Logs only locate receipts. The settlement verifier still checks each full canonical receipt.
export async function findAcpMainnetReceipts(network: AcpMainnetNetwork, jobId: string, fromBlock: bigint, safeBlock: bigint,
  want: "funded" | "completed", reader = acpMainnetReader(network)): Promise<AcpMainnetReceiptHints | null> {
  if (!acpJobId(jobId) || fromBlock < 0n || fromBlock > safeBlock || safeBlock - fromBlock > 12_000n) return null;
  const wanted = want === "funded" ? [receiptTopics.fundingTxHash] : Object.values(receiptTopics);
  const found: AcpMainnetReceiptHints = {};
  for (let end = safeBlock; end >= fromBlock;) {
    const start = end - 999n > fromBlock ? end - 999n : fromBlock;
    const logs = await reader.request({ method: "eth_getLogs", params: [{
      address: acpMainnetContract, fromBlock: toHex(start), toBlock: toHex(end),
      topics: [wanted, toHex(BigInt(jobId), { size: 32 })]
    }] });
    for (const log of logs) {
      if (log.removed || !log.transactionHash || !hexHash(log.transactionHash)) continue;
      const key = (Object.keys(receiptTopics) as Array<keyof AcpMainnetReceiptHints>)
        .find(name => receiptTopics[name] === log.topics[0]);
      if (!key) continue;
      if (found[key]) return null;
      found[key] = log.transactionHash;
    }
    if (found.fundingTxHash && (want === "funded" || (found.submitTxHash && found.completeTxHash))) return found;
    end = start - 1n;
  }
  return null;
}

function transfers(receipt: Receipt, token: Address, from: string, to: string) {
  return receipt.logs.flatMap(log => {
    if (log.removed || !same(log.address, token) || !same(log.transactionHash, receipt.transactionHash) ||
      log.blockHash !== receipt.blockHash || log.blockNumber !== receipt.blockNumber) return [];
    try {
      const { args } = decodeEventLog({ abi: erc20Abi, eventName: "Transfer", topics: log.topics, data: log.data });
      return same(args.from, from) && same(args.to, to) ? [args.value] : [];
    } catch { return []; }
  });
}

function escrowEvents(receipt: Receipt, contract: Address) {
  return receipt.logs.flatMap(log => {
    if (log.removed || !same(log.address, contract) || !same(log.transactionHash, receipt.transactionHash) ||
      log.blockHash !== receipt.blockHash || log.blockNumber !== receipt.blockNumber) return [];
    try { return [decodeEventLog({ abi: acpEscrowAbi, topics: log.topics, data: log.data })]; }
    catch { return []; }
  });
}

export async function verifyAcpTestnetEscrow(terms: Terms, reader: Reader = acpTestnetReader()): Promise<EscrowEvidence> {
  return verifyAcpEscrow(terms, { chainId: acpPreviewChainId, contract: acpTestnetContract, asset: acpTestnetToken, mainnet: false }, reader);
}

// Evidence only. Terms must come from the provider's bound intent, not the ACP job description.
export async function verifyAcpMainnetEscrow(network: AcpMainnetNetwork, terms: Terms, reader: Reader = acpMainnetReader(network)) {
  const profile = mainnetProfile(network);
  const evidence = await verifyAcpEscrow(terms, profile, reader);
  if (evidence.status !== "funded" && evidence.status !== "settled") return evidence;
  return { ...evidence, network, chainId: profile.chainId, asset: profile.asset, symbol: profile.symbol,
    paymentRef: `acp:${profile.chainId}:${profile.contract}:${terms.jobId}` };
}

// Read-only proof: a terminal status or an expired clock cannot release a credit hold.
export async function verifyAcpMainnetReturn(network: AcpMainnetNetwork,
  terms: Omit<Terms, "settlement"> & { refundTxHash: string }, reader: Reader = acpMainnetReader(network)) {
  if (typeof terms.refundTxHash !== "string" || !hexHash(terms.refundTxHash)) return { status: "unverified" } as const;
  const profile = mainnetProfile(network);
  const evidence = await verifyAcpEscrow(terms, profile, reader, terms.refundTxHash);
  if (evidence.status !== "returned") return evidence;
  return { ...evidence, network, chainId: profile.chainId, asset: profile.asset, symbol: profile.symbol,
    paymentRef: `acp:${profile.chainId}:${profile.contract}:${terms.jobId}` };
}

function verifyAcpEscrow(terms: Terms, network: EscrowNetwork, reader: Reader): Promise<EscrowEvidence>;
function verifyAcpEscrow(terms: Terms, network: EscrowNetwork, reader: Reader, refundTxHash: string): Promise<ReturnEvidence>;
async function verifyAcpEscrow(terms: Terms, network: EscrowNetwork, reader: Reader,
  refundTxHash?: string): Promise<EscrowEvidence | ReturnEvidence> {
  const { chainId, contract, asset, mainnet } = network;
  const id = acpJobId(terms.jobId);
  const client = acpWallet(terms.client), provider = acpWallet(terms.provider);
  const spec = acpOperationSpec(terms.operation);
  const payout = terms.settlement;
  const verifyReturn = refundTxHash !== undefined;
  if (terms.chainId !== chainId || !id || !client || !provider || client === provider || !spec || !hexHash(terms.fundingTxHash) ||
    (verifyReturn && (!mainnet || payout || !hexHash(refundTxHash))) ||
    (payout && (!hexHash(payout.submitTxHash) || !hexHash(payout.completeTxHash) || !hexHash(payout.expectedDeliverableHash)))) {
    return { status: "unverified" };
  }
  const jobId = BigInt(id), price = BigInt(spec.priceMicros);
  try {
    if (await reader.getChainId() !== chainId) return { status: "unverified" };
    const safe = await reader.getBlock({ blockTag: "safe" });
    if (safe.number === null || !safe.hash) return { status: "rpc-unavailable" };
    const blockNumber = safe.number;
    const [job, token] = await Promise.all([
      reader.readContract({ address: contract, abi: acpEscrowAbi, functionName: "getJob", args: [jobId], blockNumber }),
      reader.readContract({ address: contract, abi: acpEscrowAbi, functionName: "paymentToken", blockNumber })
    ]);
    if (!same(token, asset) || !same(job.client, client) || !same(job.provider, provider) ||
      !same(job.hook, zeroAddress) || job.budget !== price || (mainnet && !same(job.evaluator, client))) return { status: "unverified" };
    if (verifyReturn) {
      if (job.status === 0 || job.status === 1 || job.status === 2) return { status: "pending" };
      if (job.status !== 4 && job.status !== 5) return { status: "unverified" };
    } else {
      if (job.status === 0) return { status: "pending" };
      if (job.status !== 1 && job.status !== 2 && job.status !== 3) return { status: "unverified" };
      if (job.status === 1 && BigInt(job.expiredAt) <= safe.timestamp) return { status: "unverified" };
    }
    if (mainnet) {
      if (!verifyReturn && !payout && job.status !== 1) return { status: "unverified" };
      if (await reader.readContract({ address: asset, abi: erc20Abi, functionName: "decimals", blockNumber }) !== 6) {
        return { status: "unverified" };
      }
    }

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
    const deposits = transfers(funding, asset, client, contract);
    // Mainnet proof is for a single job per receipt, not a batched transfer.
    const funded = escrowEvents(funding, contract).filter(event => event.eventName === "JobFunded" && (mainnet || event.args.jobId === jobId));
    const fundEvent = funded[0];
    if (funded.length !== 1 || fundEvent.eventName !== "JobFunded" || fundEvent.args.jobId !== jobId || !same(fundEvent.args.client, client) ||
      fundEvent.args.amount !== price || deposits.length !== 1 || deposits[0] !== price) return { status: "unverified" };
    if (verifyReturn) {
      const returned = await receipt(refundTxHash as Hex);
      if (typeof returned === "string") return { status: returned };
      if (!position(funding, returned)) return { status: "unverified" };
      const events = escrowEvents(returned, contract);
      const final = events.filter(event => event.eventName === "JobRejected" || event.eventName === "JobExpired");
      const refunds = events.filter(event => event.eventName === "Refunded");
      const done = final[0], refund = refunds[0];
      const terminal = job.status === 4 ? "rejected" : "expired";
      if (final.length !== 1 || done.args.jobId !== jobId ||
        (terminal === "rejected" ? done.eventName !== "JobRejected" || !same(done.args.rejector, client) : done.eventName !== "JobExpired") ||
        refunds.length !== 1 || refund.args.jobId !== jobId || !same(refund.args.client, client) || refund.args.amount !== price ||
        events.some(event => event.eventName === "JobCompleted" || event.eventName === "PaymentReleased")) {
        return { status: "unverified" };
      }
      const returnedTokens = transfers(returned, asset, contract, client);
      if (returnedTokens.length !== 1 || returnedTokens[0] !== price) return { status: "unverified" };
      return await pinned() ? { status: "returned", terminal, grossMicros: spec.priceMicros, returnMicros: spec.priceMicros } : { status: "pending" };
    }
    if (!payout) return await pinned() ? { status: "funded", grossMicros: spec.priceMicros } : { status: "pending" };
    if (job.status !== 3) return { status: "pending" };

    const submission = await receipt(payout.submitTxHash as Hex);
    if (typeof submission === "string") return { status: submission };
    const settlement = await receipt(payout.completeTxHash as Hex);
    if (typeof settlement === "string") return { status: settlement };
    if (!position(funding, submission) || !position(submission, settlement)) return { status: "unverified" };
    const submitted = escrowEvents(submission, contract).filter(event => event.eventName === "JobSubmitted" && (mainnet || event.args.jobId === jobId));
    const submitEvent = submitted[0];
    if (submitted.length !== 1 || submitEvent.eventName !== "JobSubmitted" || submitEvent.args.jobId !== jobId || !same(submitEvent.args.provider, provider) ||
      !same(submitEvent.args.deliverable, payout.expectedDeliverableHash)) return { status: "unverified" };
    const paid = escrowEvents(settlement, contract);
    const completed = paid.filter(event => event.eventName === "JobCompleted" && (mainnet || event.args.jobId === jobId));
    const released = paid.filter(event => event.eventName === "PaymentReleased" && (mainnet || event.args.jobId === jobId));
    const completedEvent = completed[0], releaseEvent = released[0];
    if (completed.length !== 1 || completedEvent.eventName !== "JobCompleted" || completedEvent.args.jobId !== jobId ||
      !same(completedEvent.args.evaluator, job.evaluator) || released.length !== 1 || releaseEvent.eventName !== "PaymentReleased" ||
      releaseEvent.args.jobId !== jobId || !same(releaseEvent.args.provider, provider)) return { status: "unverified" };
    const minimum = spec.group === "buy" ? BigInt(Math.round(skillSellerShareUsd * 1_000_000)) : 1n;
    const net = releaseEvent.args.amount;
    const incoming = transfers(settlement, asset, contract, provider);
    if (net < minimum || net > price || incoming.length !== 1 || incoming[0] !== net) return { status: "unverified" };
    return await pinned() ? { status: "settled", grossMicros: spec.priceMicros, netMicros: Number(net) } : { status: "pending" };
  } catch (error) {
    return { status: error instanceof TransactionReceiptNotFoundError ? "pending" : "rpc-unavailable" };
  }
}
