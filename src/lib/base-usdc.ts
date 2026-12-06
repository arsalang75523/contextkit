const transferTopic = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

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

export async function baseTopUpCheckpoint(rpcUrl: string) {
  const [chain, block] = await Promise.all([
    rpc<string>(rpcUrl, "eth_chainId", []),
    rpc<string>(rpcUrl, "eth_blockNumber", [])
  ]);
  if (chain !== "0x2105" || !block || !/^0x[a-f0-9]+$/i.test(block)) throw new Error("rpc_request_failed");
  return block;
}

export async function verifyBaseUsdcTopUp(input: {
  rpcUrl: string; txHash: string; payTo: string; tokenContract: string; payer: string;
  amountUnits: bigint; authorizedAt: string; authorizedAfterBlock: string; expiresAt: string;
}) {
  const txHash = normalizeTxHash(input.txHash);
  const earliest = Math.floor(Date.parse(input.authorizedAt) / 1000);
  const latest = Math.floor(Date.parse(input.expiresAt) / 1000);
  if (![input.payTo, input.tokenContract, input.payer].every(isEvmAddress)
    || !Number.isFinite(earliest) || !Number.isFinite(latest) || earliest > latest
    || !/^0x[a-f0-9]+$/i.test(input.authorizedAfterBlock) || input.amountUnits <= 0n) return false;
  const [chain, receipt] = await Promise.all([
    rpc<string>(input.rpcUrl, "eth_chainId", []),
    rpc<{ status?: string; transactionHash?: string; blockHash?: string; blockNumber?: string; logs?: Array<{ address?: string; topics?: string[]; data?: string }> }>(
      input.rpcUrl, "eth_getTransactionReceipt", [txHash]
    )
  ]);
  if (chain !== "0x2105" || receipt?.status !== "0x1" || receipt.transactionHash?.toLowerCase() !== txHash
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

export async function verifyBankrSkillPayment(input: {
  rpcUrl: string; tokenContract: string; txHash: string; payer: string; payTo: string; router: string;
  totalUnits: bigint; earliestTime: string;
}) {
  const { rpcUrl, tokenContract, payer, payTo, router, totalUnits } = input;
  if (![tokenContract, payer, payTo, router].every(isEvmAddress) || payer.toLowerCase() === payTo.toLowerCase()) {
    throw new Error("sale_settlement_not_configured");
  }
  const [chain, receipt] = await Promise.all([
    rpc<string>(rpcUrl, "eth_chainId", []),
    rpc<{ status: string; to: string; blockHash: string; logs: Array<{ address: string; topics: string[]; data: string }> }>(
      rpcUrl, "eth_getTransactionReceipt", [normalizeTxHash(input.txHash)]
    )
  ]);
  if (chain !== "0x2105" || receipt?.status !== "0x1" || receipt.to?.toLowerCase() !== router.toLowerCase() || !receipt.blockHash) return false;
  const block = await rpc<{ timestamp: string }>(rpcUrl, "eth_getBlockByHash", [receipt.blockHash, false]);
  // Tolerate a small clock difference, not unrelated historical receipts.
  if (!block || Number(BigInt(block.timestamp)) * 1000 < Date.parse(input.earliestTime) - 30_000) return false;
  const payerTopic = addressTopic(payer);
  const payToTopic = addressTopic(payTo);
  const routerTopic = addressTopic(router);
  let paid = 0n;
  let received = 0n;
  for (const log of receipt.logs ?? []) {
    if (log.address.toLowerCase() !== tokenContract.toLowerCase() || log.topics[0]?.toLowerCase() !== transferTopic) continue;
    if (!/^0x[0-9a-f]{64}$/i.test(log.data)) continue;
    const units = BigInt(log.data);
    const from = log.topics[1]?.toLowerCase();
    if (from === payerTopic) paid += units;
    if (log.topics[2]?.toLowerCase() === payToTopic && (from === payerTopic || from === routerTopic)) received += units;
  }
  return paid === totalUnits && received >= totalUnits * 95n / 100n && received <= totalUnits;
}

export function isEvmAddress(value: string) {
  return /^0x[a-fA-F0-9]{40}$/.test(value);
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
