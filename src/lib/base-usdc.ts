import { encodeFunctionData, type Address, type Hex } from "viem";

const transferTopic = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const authorizationUsedTopic = "0x98de503528ee59b575ef0c0a2576a82497bfc029a5685b209e9ec333479b10a5";
const word = /^0x[0-9a-f]{64}$/i;

export type SaleAuthorization = { payer: string; nonce: string; fromBlock: string };

export function validSaleAuthorization(a: SaleAuthorization) {
  return isEvmAddress(a.payer) && word.test(a.nonce) && /^0x[0-9a-f]{1,16}$/i.test(a.fromBlock);
}

export async function findAuthorizedSaleTransaction(rpcUrl: string, token: string, a: SaleAuthorization) {
  if (!validSaleAuthorization(a) || !isEvmAddress(token)) return null;
  const head = BigInt(await baseTopUpCheckpoint(rpcUrl));
  const start = BigInt(a.fromBlock);
  if (head < start) return null;
  // The signed checkout is short-lived. Keep historical retries bounded to its original window.
  const end = head < start + 999n ? head : start + 999n;
  const logs = await rpc<{ transactionHash?: string; removed?: boolean }[]>(rpcUrl, "eth_getLogs", [{
    address: token, fromBlock: a.fromBlock, toBlock: "0x" + end.toString(16),
    topics: [authorizationUsedTopic, addressTopic(a.payer), a.nonce]
  }]);
  const matches = (logs ?? []).filter(l => !l.removed && l.transactionHash && word.test(l.transactionHash));
  return matches.length === 1 ? normalizeTxHash(matches[0].transactionHash!) : null;
}

export async function verifyBaseUsdcTransfer(input: {
  rpcUrl: string;
  txHash: string;
  payTo: string;
  tokenContract: string;
  minimumUnits: bigint;
}) {
  const txHash = normalizeTxHash(input.txHash);
  if (!isEvmAddress(input.payTo) || !isEvmAddress(input.tokenContract)) return false;
  const receipt = await rpc<{
    status?: string;
    logs?: Array<{ address?: string; topics?: string[]; data?: string }>;
  }>(input.rpcUrl, "eth_getTransactionReceipt", [txHash]);
  if (!receipt || receipt.status !== "0x1") return false;

  const recipientTopic = addressTopic(input.payTo);
  const token = input.tokenContract.toLowerCase();
  return (receipt.logs ?? []).some((log) => {
    const topics = log.topics ?? [];
    if ((log.address ?? "").toLowerCase() !== token) return false;
    if ((topics[0] ?? "").toLowerCase() !== transferTopic) return false;
    if ((topics[2] ?? "").toLowerCase() !== recipientTopic) return false;
    return BigInt(log.data ?? "0x0") >= input.minimumUnits;
  });
}

export async function chainTopUpCheckpoint(rpcUrl: string, expectedChainId: number) {
  const [chain, block] = await Promise.all([
    rpc<string>(rpcUrl, "eth_chainId", []),
    rpc<string>(rpcUrl, "eth_blockNumber", [])
  ]);
  if (chain !== `0x${expectedChainId.toString(16)}` || !block || !/^0x[a-f0-9]+$/i.test(block)) throw new Error("rpc_request_failed");
  return block;
}

export async function baseTopUpCheckpoint(rpcUrl: string) {
  return chainTopUpCheckpoint(rpcUrl, 8453);
}

export async function verifyCreditTopUp(input: {
  rpcUrl: string; txHash: string; payTo: string; tokenContract: string; payer: string;
  amountUnits: bigint; authorizedAt: string; authorizedAfterBlock: string; expiresAt: string; chainId: number;
}) {
  const txHash = normalizeTxHash(input.txHash);
  const earliest = Math.floor(Date.parse(input.authorizedAt) / 1000);
  const latest = Math.floor(Date.parse(input.expiresAt) / 1000);
  if (![input.payTo, input.tokenContract, input.payer].every(isEvmAddress)
    || !Number.isFinite(earliest) || !Number.isFinite(latest) || earliest > latest
    || !/^0x[a-f0-9]+$/i.test(input.authorizedAfterBlock) || input.amountUnits <= 0n
    || !Number.isInteger(input.chainId) || input.chainId <= 0) return false;
  const [chain, receipt] = await Promise.all([
    rpc<string>(input.rpcUrl, "eth_chainId", []),
    rpc<{ status?: string; transactionHash?: string; blockHash?: string; blockNumber?: string; logs?: Array<{ address?: string; topics?: string[]; data?: string }> }>(
      input.rpcUrl, "eth_getTransactionReceipt", [txHash]
    )
  ]);
  if (chain !== `0x${input.chainId.toString(16)}` || receipt?.status !== "0x1" || receipt.transactionHash?.toLowerCase() !== txHash
    || !receipt.blockHash || !/^0x[a-f0-9]{64}$/i.test(receipt.blockHash)
    || !receipt.blockNumber || !/^0x[a-f0-9]+$/i.test(receipt.blockNumber)
    || BigInt(receipt.blockNumber) <= BigInt(input.authorizedAfterBlock)) return false;
  const block = await rpc<{ timestamp?: string }>(input.rpcUrl, "eth_getBlockByHash", [receipt.blockHash, false]);
  if (!block?.timestamp || !/^0x[a-f0-9]+$/i.test(block.timestamp)) return false;
  const timestamp = BigInt(block.timestamp);
  if (timestamp < BigInt(earliest) || timestamp > BigInt(latest)) return false;

  const payer = addressTopic(input.payer);
  const recipient = addressTopic(input.payTo);
  return (receipt.logs ?? []).some(({ address, topics, data }) =>
    address?.toLowerCase() === input.tokenContract.toLowerCase()
    && topics?.[0]?.toLowerCase() === transferTopic
    && topics[1]?.toLowerCase() === payer
    && topics[2]?.toLowerCase() === recipient
    && typeof data === "string" && /^0x[a-f0-9]{64}$/i.test(data) && BigInt(data) === input.amountUnits
  );
}

export async function verifyBaseUsdcTopUp(input: {
  rpcUrl: string; txHash: string; payTo: string; tokenContract: string; payer: string;
  amountUnits: bigint; authorizedAt: string; authorizedAfterBlock: string; expiresAt: string;
}) {
  return verifyCreditTopUp({ ...input, chainId: 8453 });
}

export async function verifyBankrSkillPayment(input: {
  rpcUrl: string; tokenContract: string; txHash: string; payer: string; payTo: string; router: string;
  totalUnits: bigint; earliestTime: string; authorization?: SaleAuthorization;
}) {
  const { rpcUrl, tokenContract, payer, payTo, router, totalUnits } = input;
  if (![tokenContract, payer, payTo, router].every(isEvmAddress) || payer.toLowerCase() === payTo.toLowerCase()) {
    throw new Error("sale_settlement_not_configured");
  }
  const txHash = normalizeTxHash(input.txHash);
  const earliest = Date.parse(input.earliestTime);
  const auth = input.authorization;
  if (!Number.isFinite(earliest) || totalUnits <= 0n || (auth &&
      (!validSaleAuthorization(auth) || auth.payer.toLowerCase() !== payer.toLowerCase()))) return false;
  const [chain, receipt] = await Promise.all([
    rpc<string>(rpcUrl, "eth_chainId", []),
    rpc<{ status: string; to: string; transactionHash: string; blockHash: string; blockNumber: string;
      logs: Array<{ address: string; topics: string[]; data: string; removed?: boolean }> }>(
      rpcUrl, "eth_getTransactionReceipt", [txHash]
    )
  ]);
  if (chain !== "0x2105" || receipt?.status !== "0x1" || receipt.transactionHash?.toLowerCase() !== txHash ||
      receipt.to?.toLowerCase() !== router.toLowerCase() || !word.test(receipt.blockHash) ||
      !/^0x[0-9a-f]+$/i.test(receipt.blockNumber) || (auth && BigInt(receipt.blockNumber) < BigInt(auth.fromBlock))) return false;
  const block = await rpc<{ timestamp: string; hash: string }>(rpcUrl, "eth_getBlockByNumber", [receipt.blockNumber, false]);
  // Tolerate a small clock difference, not unrelated historical receipts.
  if (!block || block.hash?.toLowerCase() !== receipt.blockHash.toLowerCase() || !/^0x[0-9a-f]+$/i.test(block.timestamp)
    || Number(BigInt(block.timestamp)) * 1000 < earliest - 30_000) return false;
  const payerTopic = addressTopic(payer);
  const payToTopic = addressTopic(payTo);
  const routerTopic = addressTopic(router);
  let paid = 0n;
  let received = 0n;
  let usedAuthorization = !auth;
  for (const log of receipt.logs ?? []) {
    if (log.removed || log.address.toLowerCase() !== tokenContract.toLowerCase()) continue;
    if (auth && log.topics[0]?.toLowerCase() === authorizationUsedTopic && log.topics[1]?.toLowerCase() === payerTopic &&
      log.topics[2]?.toLowerCase() === auth.nonce.toLowerCase()) usedAuthorization = true;
    if (log.topics[0]?.toLowerCase() !== transferTopic) continue;
    if (!/^0x[0-9a-f]{64}$/i.test(log.data)) continue;
    const units = BigInt(log.data);
    const from = log.topics[1]?.toLowerCase();
    if (from === payerTopic) paid += units;
    if (log.topics[2]?.toLowerCase() === payToTopic && (from === payerTopic || from === routerTopic)) received += units;
  }
  return usedAuthorization && paid === totalUnits && received >= totalUnits * 95n / 100n && received <= totalUnits;
}

export async function checkpointUnusedBaseAuthorization(rpcUrl: string, token: string, payer: string, nonce: string) {
  const head = await baseTopUpCheckpoint(rpcUrl);
  const data = encodeFunctionData({
    abi: [{ type: "function", name: "authorizationState", stateMutability: "view",
      inputs: [{ type: "address", name: "authorizer" }, { type: "bytes32", name: "nonce" }],
      outputs: [{ type: "bool" }] }],
    args: [payer as Address, nonce as Hex]
  });
  const used = await rpc<string>(rpcUrl, "eth_call", [{ to: token, data }, head]);
  if (!used || !word.test(used) || BigInt(used) > 1n) throw new Error("rpc_request_failed");
  if (BigInt(used) === 1n) return null;
  return "0x" + (BigInt(head) + 1n).toString(16);
}

type BaseRpcBlock = { number: string; timestamp: string; hash: string };
type BaseRpcLog = { address: string; topics: string[]; data: string; removed?: boolean; transactionHash?: string };
type BaseRpcReceipt = { status: string; to: string; transactionHash: string; blockNumber: string; blockHash: string; logs: BaseRpcLog[] };

export type BankrTopUpSettlement = { status: "pending" | "expired" | "mismatch" } | { status: "confirmed"; txHash: string };

export async function inspectBankrTopUpSettlement(input: {
  rpcUrl: string; token: string; payer: string; router: string; recipient: string; amount: bigint;
  nonce: string; fromBlock: string; validAfter: number; validBefore: number;
}): Promise<BankrTopUpSettlement> {
  const { rpcUrl, token, payer, router, recipient, amount, nonce, fromBlock } = input;
  const [chain, safe] = await Promise.all([
    rpc<string>(rpcUrl, "eth_chainId", []), rpc<BaseRpcBlock>(rpcUrl, "eth_getBlockByNumber", ["safe", false])
  ]);
  if (chain !== "0x2105" || !safe || !validRpcBlock(safe)) throw new Error("rpc_request_failed");
  const start = BigInt(fromBlock);
  const safeHeight = BigInt(safe.number);
  if (safeHeight < start) return { status: "pending" };
  const end = safeHeight < start + 999n ? safeHeight : start + 999n;
  const endBlock = "0x" + end.toString(16);
  const payerTopic = addressTopic(payer);
  const matchesAuthorization = (log: BaseRpcLog) => log.address?.toLowerCase() === token && !log.removed &&
    log.topics?.[0]?.toLowerCase() === authorizationUsedTopic && log.topics[1]?.toLowerCase() === payerTopic &&
    log.topics[2]?.toLowerCase() === nonce;
  const logs = await rpc<BaseRpcLog[]>(rpcUrl, "eth_getLogs", [{
    address: token, fromBlock, toBlock: endBlock, topics: [authorizationUsedTopic, payerTopic, nonce]
  }]);
  if (!Array.isArray(logs)) throw new Error("rpc_request_failed");
  const hits = logs.filter(matchesAuthorization);
  if (!hits.length) {
    const last = end === safeHeight ? safe : await rpc<BaseRpcBlock>(rpcUrl, "eth_getBlockByNumber", [endBlock, false]);
    if (!last || !validRpcBlock(last) || BigInt(last.number) !== end) throw new Error("rpc_request_failed");
    if (BigInt(last.timestamp) >= BigInt(input.validBefore)) return { status: "expired" };
    return { status: end - start === 999n ? "mismatch" : "pending" };
  }
  if (hits.length !== 1 || !word.test(hits[0].transactionHash ?? "")) return { status: "mismatch" };

  const txHash = normalizeTxHash(hits[0].transactionHash!);
  const receipt = await rpc<BaseRpcReceipt>(rpcUrl, "eth_getTransactionReceipt", [txHash]);
  if (!receipt) return { status: "pending" };
  if (receipt.status !== "0x1" || receipt.transactionHash?.toLowerCase() !== txHash ||
      receipt.to?.toLowerCase() !== router || !word.test(receipt.blockHash) || !/^0x[0-9a-f]+$/i.test(receipt.blockNumber)) {
    return { status: "mismatch" };
  }
  if (BigInt(receipt.blockNumber) < start || BigInt(receipt.blockNumber) > end) return { status: "pending" };
  const block = await rpc<BaseRpcBlock>(rpcUrl, "eth_getBlockByNumber", [receipt.blockNumber, false]);
  if (!block || !validRpcBlock(block) || BigInt(block.number) !== BigInt(receipt.blockNumber) ||
      block.hash.toLowerCase() !== receipt.blockHash.toLowerCase()) return { status: "pending" };
  const timestamp = BigInt(block.timestamp);
  if (timestamp <= BigInt(input.validAfter) || timestamp >= BigInt(input.validBefore)) return { status: "mismatch" };

  const tokenLogs = (receipt.logs ?? []).filter(log => !log.removed && log.address?.toLowerCase() === token);
  const uses = tokenLogs.filter(log => log.topics?.[0]?.toLowerCase() === authorizationUsedTopic);
  const transfers = tokenLogs.filter(log => log.topics?.[0]?.toLowerCase() === transferTopic);
  const routerTopic = addressTopic(router);
  const recipientTopic = addressTopic(recipient);
  const outgoing = transfers.filter(log => log.topics[1]?.toLowerCase() === payerTopic);
  const payout = transfers.filter(log => log.topics[1]?.toLowerCase() === routerTopic && log.topics[2]?.toLowerCase() === recipientTopic);
  if (uses.length !== 1 || !matchesAuthorization(uses[0]) || outgoing.length !== 1 ||
      outgoing[0].topics[2]?.toLowerCase() !== routerTopic || !word.test(outgoing[0].data) || BigInt(outgoing[0].data) !== amount ||
      payout.length !== 1 || !word.test(payout[0].data)) return { status: "mismatch" };
  const received = BigInt(payout[0].data);
  return received >= amount * 95n / 100n && received <= amount ? { status: "confirmed", txHash } : { status: "mismatch" };
}

function validRpcBlock(block: BaseRpcBlock) {
  return word.test(block.hash) && /^0x[0-9a-f]+$/i.test(block.number) && /^0x[0-9a-f]+$/i.test(block.timestamp);
}

export function isEvmAddress(value: string) {
  return /^0x[a-fA-F0-9]{40}$/.test(value);
}

export async function fundedPayoutCheckpoint(url: string, from: string, token: string, units: string) {
  const block = await baseTopUpCheckpoint(url);
  const [usdc, gas] = await Promise.all([
    rpc<string>(url, "eth_call", [{ to: token, data: "0x70a08231" + addressTopic(from).slice(2) }, block]),
    rpc<string>(url, "eth_getBalance", [from, block])
  ]);
  if (!usdc || !word.test(usdc) || !gas || !/^0x[0-9a-f]+$/i.test(gas)) throw new Error("rpc_request_failed");
  if (BigInt(usdc) < BigInt(units) || BigInt(gas) === 0n) throw new Error("payout_treasury_unfunded");
  return block;
}

export async function inspectPayoutReceipt(input: {
  rpcUrl: string; hash: string; from: string; to: string; token: string; units: string; afterBlock: string;
}): Promise<"pending" | "paid" | "reverted" | "mismatch"> {
  const { rpcUrl, afterBlock } = input;
  const hash = normalizeTxHash(input.hash);
  if (![input.from, input.to, input.token].every(isEvmAddress) || !/^0x[0-9a-f]+$/i.test(afterBlock)
      || !/^[1-9]\d*$/.test(input.units)) return "mismatch";
  if (await rpc<string>(rpcUrl, "eth_chainId", []) !== "0x2105") throw new Error("rpc_request_failed");
  const r = await rpc<{ status: string; transactionHash: string; blockNumber: string; blockHash: string;
    logs: Array<{ address: string; topics: string[]; data: string; removed?: boolean }> }>(rpcUrl, "eth_getTransactionReceipt", [hash]);
  if (!r) return "pending";
  if (r.transactionHash?.toLowerCase() !== hash || !word.test(r.blockHash) || !/^0x[0-9a-f]+$/i.test(r.blockNumber)
      || BigInt(r.blockNumber) <= BigInt(afterBlock)) return "mismatch";
  const [block, safe] = await Promise.all([
    rpc<{ hash: string }>(rpcUrl, "eth_getBlockByNumber", [r.blockNumber, false]),
    rpc<{ number: string }>(rpcUrl, "eth_getBlockByNumber", ["safe", false])
  ]);
  if (block?.hash?.toLowerCase() !== r.blockHash.toLowerCase() || !safe || !/^0x[0-9a-f]+$/i.test(safe.number)
    || BigInt(safe.number) < BigInt(r.blockNumber)) return "pending";
  if (r.status === "0x0") return "reverted";
  const outgoing = (r.logs ?? []).filter(l => !l.removed && l.address?.toLowerCase() === input.token.toLowerCase()
    && l.topics?.[0]?.toLowerCase() === transferTopic && l.topics[1]?.toLowerCase() === addressTopic(input.from));
  return r.status === "0x1" && outgoing.length === 1 && outgoing[0].topics[2]?.toLowerCase() === addressTopic(input.to)
    && word.test(outgoing[0].data) && BigInt(outgoing[0].data) === BigInt(input.units) ? "paid" : "mismatch";
}

export function normalizeTxHash(value: string) {
  const txHash = value.trim().toLowerCase();
  if (!/^0x[a-f0-9]{64}$/.test(txHash)) throw new Error("invalid_transaction_hash");
  return txHash;
}

async function rpc<T>(url: string, method: string, params: unknown[]) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(8_000)
  });
  const payload = await response.json() as { result?: T; error?: unknown };
  if (!response.ok || payload.error) throw new Error("rpc_request_failed");
  return payload.result ?? null;
}

function addressTopic(address: string) {
  return `0x${address.toLowerCase().replace(/^0x/, "").padStart(64, "0")}`;
}
