import { encodeFunctionData, type Address, type Hex } from "viem";
import { nativeAuthorizationMethod, nativePermit2Address, nativeX402Chains, type NativeAuthorization, type NativeX402Chain } from "@/lib/native-x402";

const transferTopic = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const usedTopic = "0x98de503528ee59b575ef0c0a2576a82497bfc029a5685b209e9ec333479b10a5";
const permit2NonceTopic = "0x3704902f963766a4e561bbaab6e6cdc1b1dd12f6e9e99648da8843b3f46b918d";
const word = /^0x[a-f0-9]{64}$/i;
const quantity = /^0x(0|[1-9a-f][a-f0-9]*)$/i;
const address = /^0x(?!0{40}$)[a-f0-9]{40}$/i;
const topic = (value: string) => "0x" + value.toLowerCase().slice(2).padStart(64, "0");
const hex = (value: bigint) => "0x" + value.toString(16);

type Block = { hash: string; number: string; timestamp: string };
type Log = { address: string; topics: string[]; data: string; transactionHash?: string; removed?: boolean };
type Receipt = { transactionHash: string; status: string; blockHash: string; blockNumber: string; logs: Log[] };

export type NativeReceiptInspection =
  | { status: "confirmed"; txHash: string }
  | { status: "pending"; nextBlock: string; txHint?: string }
  | { status: "expired" | "mismatch" };

type Request = { authorization: NativeAuthorization; rpcUrl: string; fetcher?: typeof fetch };

// Pin the original search window before the facilitator is allowed to submit.
export async function checkpointNativeAuthorization(input: Request): Promise<string | null> {
  const { authorization: a } = input;
  const chain = requireAuthorization(a);
  const rpc = nativeRpc(input.rpcUrl, input.fetcher);
  const [chainId, latest, safe] = await Promise.all([
    rpc<string>("eth_chainId", []), rpc<Block>("eth_getBlockByNumber", ["latest", false]),
    rpc<Block>("eth_getBlockByNumber", ["safe", false])
  ]);
  if (chainId !== hex(BigInt(chain.chainId)) || !validBlock(latest) || !validBlock(safe) ||
      BigInt(safe.number) > BigInt(latest.number)) throw new Error("native_rpc_unavailable");
  if (nativeAuthorizationMethod(a) === "permit2") {
    const nonce = BigInt(a.nonce);
    const bitmap = await rpc<string>("eth_call", [{ to: nativePermit2Address, data: encodeFunctionData({
      abi: [{ type: "function", name: "nonceBitmap", stateMutability: "view",
        inputs: [{ name: "owner", type: "address" }, { name: "wordPos", type: "uint256" }],
        outputs: [{ name: "", type: "uint256" }] }],
      args: [a.payer as Address, nonce >> 8n]
    }) }, latest.number]);
    if (typeof bitmap !== "string" || !word.test(bitmap)) throw new Error("native_rpc_unavailable");
    if (((BigInt(bitmap) >> (nonce & 255n)) & 1n) === 1n) return null;
    const allowance = await rpc<string>("eth_call", [{ to: chain.asset, data: encodeFunctionData({
      abi: [{ type: "function", name: "allowance", stateMutability: "view",
        inputs: [{ name: "owner", type: "address" }, { name: "spender", type: "address" }],
        outputs: [{ name: "", type: "uint256" }] }],
      args: [a.payer as Address, nativePermit2Address]
    }) }, latest.number]);
    if (typeof allowance !== "string" || !word.test(allowance)) throw new Error("native_rpc_unavailable");
    if (BigInt(allowance) < BigInt(a.amount)) throw new Error("native_permit2_allowance_required");
    return safe.number;
  }
  const data = encodeFunctionData({
    abi: [{ type: "function", name: "authorizationState", stateMutability: "view",
      inputs: [{ name: "authorizer", type: "address" }, { name: "nonce", type: "bytes32" }],
      outputs: [{ name: "", type: "bool" }] }],
    args: [a.payer as Address, a.nonce as Hex]
  });
  const used = await rpc<string>("eth_call", [{ to: chain.asset, data }, latest.number]);
  if (typeof used !== "string" || !word.test(used) || BigInt(used) > 1n) throw new Error("native_rpc_unavailable");
  return BigInt(used) === 0n ? safe.number : null;
}

export async function inspectNativeAuthorization(input: Request & { fromBlock: string; nextBlock?: string; txHint?: string }): Promise<NativeReceiptInspection> {
  const { authorization: a } = input;
  const chain = requireAuthorization(a);
  const rpc = nativeRpc(input.rpcUrl, input.fetcher);
  const start = input.nextBlock ?? input.fromBlock;
  if (!quantity.test(input.fromBlock) || !quantity.test(start) || BigInt(start) < BigInt(input.fromBlock)) {
    throw new Error("invalid_native_payment_checkpoint");
  }
  const [chainId, safe] = await Promise.all([
    rpc<string>("eth_chainId", []), rpc<Block>("eth_getBlockByNumber", ["safe", false])
  ]);
  if (chainId !== hex(BigInt(chain.chainId)) || !validBlock(safe)) throw new Error("native_rpc_unavailable");

  const verify = async (hash: string): Promise<"confirmed" | "pending" | "mismatch"> => {
    const txHash = hash.toLowerCase();
    const receipt = await rpc<Receipt>("eth_getTransactionReceipt", [txHash]);
    if (!receipt) return "pending";
    if (receipt.transactionHash?.toLowerCase() !== txHash || receipt.status !== "0x1" ||
      !word.test(receipt.blockHash) || !quantity.test(receipt.blockNumber) || BigInt(receipt.blockNumber) < BigInt(input.fromBlock)) return "mismatch";
    if (BigInt(receipt.blockNumber) > BigInt(safe.number)) return "pending";
    const block = await rpc<Block>("eth_getBlockByNumber", [receipt.blockNumber, false]);
    if (!validBlock(block) || block.hash.toLowerCase() !== receipt.blockHash.toLowerCase() || block.number !== receipt.blockNumber) return "pending";
    const timestamp = BigInt(block.timestamp);
    if (timestamp <= BigInt(a.validAfter) || timestamp >= BigInt(a.validBefore)) return "mismatch";
    if (!Array.isArray(receipt.logs)) return "mismatch";

    const payer = topic(a.payer), recipient = topic(a.recipient);
    const tokenLogs = receipt.logs.filter(l => l.address?.toLowerCase() === chain.asset && !l.removed && Array.isArray(l.topics));
    const transfers = tokenLogs.filter(l => l.topics[0]?.toLowerCase() === transferTopic && l.topics[1]?.toLowerCase() === payer);
    const transferred = transfers.length === 1 && transfers[0].topics[2]?.toLowerCase() === recipient && word.test(transfers[0].data) &&
      BigInt(transfers[0].data) === BigInt(a.amount);
    if (nativeAuthorizationMethod(a) === "permit2") {
      const nonce = BigInt(a.nonce), wordPos = nonce >> 8n, bit = 1n << (nonce & 255n);
      const invalidations = receipt.logs.filter(l => l.address?.toLowerCase() === nativePermit2Address && !l.removed &&
        l.topics?.[0]?.toLowerCase() === permit2NonceTopic && l.topics[1]?.toLowerCase() === payer);
      return transferred && invalidations.length === 1 && permit2NonceUsed(invalidations[0].data, wordPos, bit) ? "confirmed" : "mismatch";
    }
    const authorizations = tokenLogs.filter(l => l.topics[0]?.toLowerCase() === usedTopic && l.topics[1]?.toLowerCase() === payer);
    return authorizations.length === 1 && authorizations[0].topics[2]?.toLowerCase() === a.nonce.toLowerCase() && transferred ? "confirmed" : "mismatch";
  };

  if (input.txHint && word.test(input.txHint) && await verify(input.txHint) === "confirmed") {
    return { status: "confirmed", txHash: input.txHint.toLowerCase() };
  }
  if (BigInt(start) > BigInt(safe.number)) return { status: "pending", nextBlock: start };
  // Robinhood is a fast L2. A fixed 1,000-block lifetime can miss valid
  // authorizations; page the safe range and persist the returned cursor instead.
  const end = BigInt(safe.number) < BigInt(start) + 499n ? BigInt(safe.number) : BigInt(start) + 499n;
  const permit2 = nativeAuthorizationMethod(a) === "permit2";
  const logs = await rpc<Log[]>("eth_getLogs", [permit2
    ? { address: nativePermit2Address, fromBlock: start, toBlock: hex(end), topics: [permit2NonceTopic, topic(a.payer)] }
    : { address: chain.asset, fromBlock: start, toBlock: hex(end), topics: [usedTopic, topic(a.payer), a.nonce.toLowerCase()] }]);
  if (!Array.isArray(logs)) throw new Error("native_rpc_unavailable");
  const nonce = permit2 ? BigInt(a.nonce) : 0n, wordPos = nonce >> 8n, bit = 1n << (nonce & 255n);
  const matches = logs.filter(l => permit2
    ? l.address?.toLowerCase() === nativePermit2Address && !l.removed && l.topics?.[0]?.toLowerCase() === permit2NonceTopic &&
      l.topics[1]?.toLowerCase() === topic(a.payer) && permit2NonceUsed(l.data, wordPos, bit)
    : l.address?.toLowerCase() === chain.asset && !l.removed && l.topics?.[0]?.toLowerCase() === usedTopic &&
      l.topics[1]?.toLowerCase() === topic(a.payer) && l.topics[2]?.toLowerCase() === a.nonce.toLowerCase());
  if (matches.length > 1 || (matches.length === 1 && !word.test(matches[0].transactionHash ?? ""))) return { status: "mismatch" };
  if (matches.length === 1) {
    const txHash = matches[0].transactionHash!.toLowerCase();
    const result = await verify(txHash);
    return result === "confirmed" ? { status: "confirmed", txHash }
      : result === "pending" ? { status: "pending", nextBlock: start, txHint: txHash } : { status: "mismatch" };
  }
  const last = end === BigInt(safe.number) ? safe : await rpc<Block>("eth_getBlockByNumber", [hex(end), false]);
  if (!validBlock(last) || BigInt(last.number) !== end) throw new Error("native_rpc_unavailable");
  // An uncorroborated broadcast hint may still represent a partial/unexpected transfer.
  // Flag it for review rather than tell the payer it is safe to pay a second time.
  if (BigInt(last.timestamp) >= BigInt(a.validBefore)) return { status: input.txHint ? "mismatch" : "expired" };
  return { status: "pending", nextBlock: hex(end + 1n) };
}

function validBlock(block: Block | null): block is Block {
  return !!block && word.test(block.hash) && quantity.test(block.number) && quantity.test(block.timestamp);
}

function requireAuthorization(a: NativeAuthorization) {
  const chain = nativeX402Chains[a.chain];
  const permit2 = nativeAuthorizationMethod(a) === "permit2";
  const nonceOk = permit2 ? /^(0|[1-9]\d{0,77})$/.test(a.nonce) && BigInt(a.nonce) < 2n ** 256n : word.test(a.nonce);
  if (!chain || !address.test(a.payer) || !address.test(a.recipient) || a.payer.toLowerCase() === a.recipient.toLowerCase() ||
    !nonceOk || !/^[1-9]\d{0,15}$/.test(a.amount) || !Number.isSafeInteger(a.validAfter) ||
    !Number.isSafeInteger(a.validBefore) || a.validAfter < 0 || a.validAfter >= a.validBefore) throw new Error("invalid_native_authorization");
  return chain;
}

function permit2NonceUsed(data: string, wordPos: bigint, bit: bigint) {
  if (!/^0x[a-f0-9]{128}$/i.test(data)) return false;
  return BigInt(`0x${data.slice(2, 66)}`) === wordPos && (BigInt(`0x${data.slice(66)}`) & bit) === bit;
}

function nativeRpc(url: string, fetcher = fetch) {
  const endpoint = new URL(url);
  if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password) throw new Error("invalid_native_rpc_url");
  return async <T>(method: string, params: unknown[]): Promise<T | null> => {
    const response = await fetcher(endpoint, { method: "POST", redirect: "error", signal: AbortSignal.timeout(8_000),
      headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
    if (!response.ok) throw new Error("native_rpc_unavailable");
    const body = await response.json() as { error?: unknown; result?: T };
    if (body.error || !Object.hasOwn(body, "result")) throw new Error("native_rpc_unavailable");
    return body.result ?? null;
  };
}

export type NativePayoutTerms = { chain: NativeX402Chain; sender: string; recipient: string; amountUnits: string; afterBlock: string };

export async function nativePayoutCheckpoint(chain: NativeX402Chain, rpcUrl: string, fetcher = fetch) {
  const rpc = nativeRpc(rpcUrl, fetcher);
  const [chainId, latest] = await Promise.all([rpc<string>("eth_chainId", []), rpc<Block>("eth_getBlockByNumber", ["latest", false])]);
  if (chainId !== hex(BigInt(nativeX402Chains[chain].chainId)) || !validBlock(latest)) throw new Error("native_payout_rpc_unavailable");
  return latest.number;
}

export async function verifyNativePayoutReceipt(input: NativePayoutTerms & { rpcUrl: string; txHash: string; fetcher?: typeof fetch }) {
  const chain = nativeX402Chains[input.chain];
  if (!chain || !address.test(input.sender) || !address.test(input.recipient) || input.sender.toLowerCase() === input.recipient.toLowerCase() ||
    !quantity.test(input.afterBlock) || !word.test(input.txHash) || !/^[1-9]\d{0,15}$/.test(input.amountUnits)) return false;
  const rpc = nativeRpc(input.rpcUrl, input.fetcher);
  const txHash = input.txHash.toLowerCase();
  const [chainId, receipt, safe] = await Promise.all([rpc<string>("eth_chainId", []), rpc<Receipt>("eth_getTransactionReceipt", [txHash]),
    rpc<Block>("eth_getBlockByNumber", ["safe", false])]);
  if (chainId !== hex(BigInt(chain.chainId)) || !validBlock(safe) || !receipt || receipt.status !== "0x1" ||
    receipt.transactionHash?.toLowerCase() !== txHash || !word.test(receipt.blockHash) || !quantity.test(receipt.blockNumber) ||
    BigInt(receipt.blockNumber) <= BigInt(input.afterBlock) || BigInt(receipt.blockNumber) > BigInt(safe.number)) return false;
  const block = await rpc<Block>("eth_getBlockByNumber", [receipt.blockNumber, false]);
  if (!validBlock(block) || block.number !== receipt.blockNumber || block.hash.toLowerCase() !== receipt.blockHash.toLowerCase() || !Array.isArray(receipt.logs)) return false;
  const outgoing = receipt.logs.filter(l => !l.removed && l.address?.toLowerCase() === chain.asset &&
    l.topics?.[0]?.toLowerCase() === transferTopic && l.topics[1]?.toLowerCase() === topic(input.sender));
  return outgoing.length === 1 && outgoing[0].topics[2]?.toLowerCase() === topic(input.recipient) &&
    word.test(outgoing[0].data) && BigInt(outgoing[0].data) === BigInt(input.amountUnits);
}
