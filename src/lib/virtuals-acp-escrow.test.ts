import test from "node:test";
import assert from "node:assert/strict";
import { createPublicClient, custom, encodeAbiParameters, encodeEventTopics, encodeFunctionResult, erc20Abi, parseAbiParameters,
  toHex, zeroAddress, type Address, type EIP1193RequestFn, type Hex
} from "viem";
import { baseSepolia } from "viem/chains";
import { acpEscrowAbi, acpTestnetContract, acpTestnetToken, readAcpTestnetJob, verifyAcpTestnetEscrow } from "./virtuals-acp-escrow";

const jobId = 42n;
const price = 990_000n;
const net = 900_000n;
const buyer = "0x1111111111111111111111111111111111111111";
const seller = "0x2222222222222222222222222222222222222222";
const hash = (n: number) => toHex(n, { size: 32 });
const expectedDeliverableHash = hash(17);
const fundingTxHash = hash(51), submitTxHash = hash(52), completeTxHash = hash(53);
const terms = { chainId: baseSepolia.id, jobId: String(jobId), operation: "skill-buy", client: buyer, provider: seller, fundingTxHash };
const settlement = { submitTxHash, completeTxHash, expectedDeliverableHash };
const amountData = (n: bigint) => encodeAbiParameters(parseAbiParameters("uint256"), [n]);
const defaultJob: { client: Address; provider: Address; evaluator: Address; status: number; hook: Address;
  expiredAt: number; budget: bigint; description: string } = {
  client: buyer, provider: seller, evaluator: buyer, status: 3, hook: zeroAddress, expiredAt: 9_000,
  budget: price, description: "buyer description is ignored" };
type TestLog = { address: Address; topics: readonly (Hex | Hex[] | null)[]; data: Hex; removed?: boolean };

function transfer(from: Address, to: Address, value: bigint, address: Address = acpTestnetToken): TestLog {
  return { address, topics: encodeEventTopics({ abi: erc20Abi, eventName: "Transfer", args: { from, to } }), data: amountData(value) };
}

function funded(id = jobId, value = price, address: Address = acpTestnetContract): TestLog {
  return { address, topics: encodeEventTopics({ abi: acpEscrowAbi, eventName: "JobFunded", args: { client: buyer, jobId: id } }), data: amountData(value) };
}

function released(value = net): TestLog {
  return { address: acpTestnetContract, topics: encodeEventTopics({ abi: acpEscrowAbi, eventName: "PaymentReleased", args: { provider: seller, jobId } }),
    data: amountData(value) };
}

const submitted: TestLog = { address: acpTestnetContract,
  topics: encodeEventTopics({ abi: acpEscrowAbi, eventName: "JobSubmitted", args: { provider: seller, jobId } }), data: expectedDeliverableHash };
const completed: TestLog = { address: acpTestnetContract,
  topics: encodeEventTopics({ abi: acpEscrowAbi, eventName: "JobCompleted", args: { evaluator: buyer, jobId } }), data: hash(1) };

function fixture(options: {
  job?: Partial<typeof defaultJob>; chainId?: number; token?: Address; safe?: number; reorg?: number;
  fundingLogs?: readonly TestLog[]; submissionLogs?: readonly TestLog[]; settlementLogs?: readonly TestLog[]; fundingStatus?: Hex; fundingMissing?: boolean;
} = {}) {
  const calls: string[] = [];
  const reply = (block: number, tx: Hex, logs: readonly TestLog[], status: Hex = "0x1") => ({
    blockHash: hash(block), blockNumber: toHex(block), transactionHash: tx, transactionIndex: "0x0", status,
    logs: logs.map((log, index) => ({ ...log, blockHash: hash(block), blockNumber: toHex(block),
      transactionHash: tx, transactionIndex: "0x0", logIndex: toHex(index), removed: log.removed ?? false }))
  });
  const request = (async ({ method, params = [] }: { method: string; params?: unknown[] }) => {
    calls.push(method);
    switch (method) {
      case "eth_chainId": return toHex(options.chainId ?? 84532);
      case "eth_getBlockByNumber": {
        const n = params[0] === "safe" ? options.safe ?? 100 : Number(params[0]);
        return { hash: hash(n === options.reorg ? n + 1 : n), number: toHex(n), timestamp: toHex(100) };
      }
      case "eth_call": {
        assert.equal(params[1], toHex(options.safe ?? 100));
        const { data, to } = params[0] as { data: Hex; to: Address };
        assert.equal(to.toLowerCase(), acpTestnetContract);
        return data.length === 10
          ? encodeFunctionResult({ abi: acpEscrowAbi, functionName: "paymentToken", result: options.token ?? acpTestnetToken })
          : encodeFunctionResult({ abi: acpEscrowAbi, functionName: "getJob", result: { ...defaultJob, ...options.job } });
      }
      case "eth_getTransactionReceipt": {
        if (params[0] === fundingTxHash) return options.fundingMissing ? null :
          reply(50, fundingTxHash, options.fundingLogs ?? [funded(), transfer(buyer, acpTestnetContract, price)], options.fundingStatus);
        if (params[0] === submitTxHash) return reply(60, submitTxHash, options.submissionLogs ?? [submitted]);
        if (params[0] === completeTxHash) return reply(70, completeTxHash,
          options.settlementLogs ?? [completed, released(), transfer(acpTestnetContract, seller, net)]);
        throw new Error("unexpected transaction");
      }
      default: throw new Error("unexpected or mutating RPC: " + method);
    }
  }) as EIP1193RequestFn;
  const reader = createPublicClient({ chain: baseSepolia, transport: custom({ request }, { retryCount: 0 }) });
  return { reader, calls };
}

test("confirms exact confirmed Base Sepolia escrow and matching release, without signing or sending", async () => {
  const { reader, calls } = fixture();
  assert.deepEqual(await verifyAcpTestnetEscrow(terms, reader), { status: "funded", grossMicros: 990_000 });
  assert.deepEqual(await verifyAcpTestnetEscrow({ ...terms, settlement }, reader), { status: "settled", grossMicros: 990_000, netMicros: 900_000 });
  assert.deepEqual([...new Set(calls)].sort(), ["eth_call", "eth_chainId", "eth_getBlockByNumber", "eth_getTransactionReceipt"]);
});

test("a Base Sepolia quote requires a canonical open job and a plain buyer-evaluated escrow", async () => {
  assert.deepEqual(await readAcpTestnetJob(terms, fixture({ job: { status: 0, budget: 0n } }).reader),
    { status: "open", amountMicros: 0n });
  assert.deepEqual(await readAcpTestnetJob(terms, fixture({ job: { status: 0 } }).reader),
    { status: "budget_set", amountMicros: price });
  assert.equal(await readAcpTestnetJob(terms, fixture({ job: { evaluator: seller } }).reader), null);
  assert.equal(await readAcpTestnetJob(terms, fixture({ job: { status: 1, expiredAt: 99 } }).reader), null);
  assert.equal(await readAcpTestnetJob(terms, fixture({ chainId: 8453 }).reader), null);
});

test("rejects replay across chains/jobs, a different buyer or provider, hooks, wrong tokens, and amount mismatch", async () => {
  for (const [description, values] of [
    ["mainnet RPC", { chainId: 8453 }],
    ["wrong buyer", { job: { client: seller } }],
    ["wrong provider", { job: { provider: buyer } }],
    ["nonzero hook", { job: { hook: buyer } }],
    ["wrong token", { token: seller }],
    ["different budget", { job: { budget: price + 1n } }],
    ["funding different job", { fundingLogs: [funded(jobId + 1n), transfer(buyer, acpTestnetContract, price)] }],
    ["lookalike escrow event", { fundingLogs: [funded(jobId, price, seller), transfer(buyer, acpTestnetContract, price)] }],
    ["wrong funding asset", { fundingLogs: [funded(), transfer(buyer, acpTestnetContract, price, seller)] }],
    ["wrong transfer amount", { fundingLogs: [funded(), transfer(buyer, acpTestnetContract, price - 1n)] }],
    ["reverted transaction", { fundingStatus: "0x0" as const }],
    ["already rejected", { job: { status: 4 } }]
  ] as const) {
    assert.equal((await verifyAcpTestnetEscrow(terms, fixture(values).reader)).status, "unverified", description);
  }
});

test("pending and noncanonical receipts never authorize use", async () => {
  for (const options of [{ safe: 49 }, { fundingMissing: true }, { reorg: 50 }]) {
    assert.equal((await verifyAcpTestnetEscrow(terms, fixture(options).reader)).status, "pending");
  }
});

test("completion needs the correct deliverable and an actual net transfer covering the seller", async () => {
  for (const options of [
    { submissionLogs: [{ ...submitted, data: hash(999) }] },
    { settlementLogs: [completed, released()] },
    { settlementLogs: [completed, released(), transfer(acpTestnetContract, seller, net - 1n)] },
    { settlementLogs: [completed, released(799_999n), transfer(acpTestnetContract, seller, 799_999n)] },
    { settlementLogs: [completed, released(), transfer(acpTestnetContract, seller, net), transfer(acpTestnetContract, seller, net)] }
  ]) {
    assert.equal((await verifyAcpTestnetEscrow({ ...terms, settlement }, fixture(options).reader)).status, "unverified");
  }
  assert.equal((await verifyAcpTestnetEscrow({ ...terms, settlement }, fixture({ job: { status: 2 } }).reader)).status, "pending");
});
