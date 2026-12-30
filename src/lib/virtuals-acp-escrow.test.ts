import test from "node:test";
import assert from "node:assert/strict";
import { createPublicClient, custom, encodeAbiParameters, encodeEventTopics, encodeFunctionData, encodeFunctionResult, erc20Abi, parseAbiParameters,
  toHex, zeroAddress, type Address, type EIP1193RequestFn, type Hex
} from "viem";
import { baseSepolia } from "viem/chains";
import { nativeX402Chains } from "./native-x402-chains";
import { acpExpectedOfferings } from "./virtuals-acp-catalog";
import { acpEscrowAbi, acpMainnetContract, acpTestnetContract, acpTestnetToken, checkAcpMainnetDeployment, readAcpTestnetJob,
  verifyAcpMainnetEscrow, verifyAcpMainnetReturn, verifyAcpTestnetEscrow, type AcpMainnetNetwork
} from "./virtuals-acp-escrow";

const jobId = 42n;
const price = 990_000n;
const net = 900_000n;
const buyer = "0x1111111111111111111111111111111111111111";
const seller = "0x2222222222222222222222222222222222222222";
const hash = (n: number) => toHex(n, { size: 32 });
const expectedDeliverableHash = hash(17);
const fundingTxHash = hash(51), submitTxHash = hash(52), completeTxHash = hash(53);
const refundTxHash = hash(54);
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

function released(value = net, address: Address = acpTestnetContract): TestLog {
  return { address, topics: encodeEventTopics({ abi: acpEscrowAbi, eventName: "PaymentReleased", args: { provider: seller, jobId } }),
    data: amountData(value) };
}

function refunded(id = jobId, value = price, client: Address = buyer): TestLog {
  return { address: acpMainnetContract, topics: encodeEventTopics({ abi: acpEscrowAbi, eventName: "Refunded", args: { client, jobId: id } }),
    data: amountData(value) };
}

const rejected: TestLog = { address: acpMainnetContract,
  topics: encodeEventTopics({ abi: acpEscrowAbi, eventName: "JobRejected", args: { rejector: buyer, jobId } }), data: hash(2) };
const expired: TestLog = { address: acpMainnetContract,
  topics: encodeEventTopics({ abi: acpEscrowAbi, eventName: "JobExpired", args: { jobId } }), data: "0x" };

const submitted: TestLog = { address: acpTestnetContract,
  topics: encodeEventTopics({ abi: acpEscrowAbi, eventName: "JobSubmitted", args: { provider: seller, jobId } }), data: expectedDeliverableHash };
const completed: TestLog = { address: acpTestnetContract,
  topics: encodeEventTopics({ abi: acpEscrowAbi, eventName: "JobCompleted", args: { evaluator: buyer, jobId } }), data: hash(1) };

function fixture(options: {
  job?: Partial<typeof defaultJob>; network?: AcpMainnetNetwork; chainId?: number; token?: Address; safe?: number; reorg?: number;
  tokenDecimals?: number; platformFee?: bigint; evaluatorFee?: bigint; net?: bigint;
  fundingLogs?: readonly TestLog[]; submissionLogs?: readonly TestLog[]; settlementLogs?: readonly TestLog[]; fundingStatus?: Hex; fundingMissing?: boolean;
  refundLogs?: readonly TestLog[]; refundMissing?: boolean; refundStatus?: Hex; refundBlock?: number;
} = {}) {
  const calls: string[] = [];
  const network = options.network && nativeX402Chains[options.network];
  const contract = network ? acpMainnetContract : acpTestnetContract;
  const token = network ? network.asset : acpTestnetToken;
  const budget = options.job?.budget ?? price;
  const netAmount = options.net ?? net;
  const reply = (block: number, tx: Hex, logs: readonly TestLog[], status: Hex = "0x1") => ({
    blockHash: hash(block), blockNumber: toHex(block), transactionHash: tx, transactionIndex: "0x0", status,
    logs: logs.map((log, index) => ({ ...log, blockHash: hash(block), blockNumber: toHex(block),
      transactionHash: tx, transactionIndex: "0x0", logIndex: toHex(index), removed: log.removed ?? false }))
  });
  const request = (async ({ method, params = [] }: { method: string; params?: unknown[] }) => {
    calls.push(method);
    switch (method) {
      case "eth_chainId": return toHex(options.chainId ?? (network ? network.chainId : 84532));
      case "eth_getBlockByNumber": {
        const n = params[0] === "safe" ? options.safe ?? 100 : Number(params[0]);
        return { hash: hash(n === options.reorg ? n + 1 : n), number: toHex(n), timestamp: toHex(100) };
      }
      case "eth_call": {
        assert.equal(params[1], toHex(options.safe ?? 100));
        const { data, to } = params[0] as { data: Hex; to: Address };
        if (data === encodeFunctionData({ abi: erc20Abi, functionName: "decimals" })) {
          assert.equal(to.toLowerCase(), token);
          return encodeFunctionResult({ abi: erc20Abi, functionName: "decimals", result: options.tokenDecimals ?? 6 });
        }
        assert.equal(to.toLowerCase(), contract);
        if (data === encodeFunctionData({ abi: acpEscrowAbi, functionName: "paymentToken" })) {
          return encodeFunctionResult({ abi: acpEscrowAbi, functionName: "paymentToken", result: options.token ?? token });
        }
        if (data === encodeFunctionData({ abi: acpEscrowAbi, functionName: "platformFeeBP" })) {
          return encodeFunctionResult({ abi: acpEscrowAbi, functionName: "platformFeeBP", result: options.platformFee ?? 100n });
        }
        if (data === encodeFunctionData({ abi: acpEscrowAbi, functionName: "evaluatorFeeBP" })) {
          return encodeFunctionResult({ abi: acpEscrowAbi, functionName: "evaluatorFeeBP", result: options.evaluatorFee ?? 50n });
        }
        assert.equal(data, encodeFunctionData({ abi: acpEscrowAbi, functionName: "getJob", args: [jobId] }));
        return encodeFunctionResult({ abi: acpEscrowAbi, functionName: "getJob", result: { ...defaultJob, ...options.job } });
      }
      case "eth_getTransactionReceipt": {
        if (params[0] === fundingTxHash) return options.fundingMissing ? null :
          reply(50, fundingTxHash, options.fundingLogs ?? [funded(jobId, budget, contract), transfer(buyer, contract, budget, token)], options.fundingStatus);
        if (params[0] === submitTxHash) return reply(60, submitTxHash, options.submissionLogs ?? [{ ...submitted, address: contract }]);
        if (params[0] === completeTxHash) return reply(70, completeTxHash,
          options.settlementLogs ?? [{ ...completed, address: contract }, released(netAmount, contract), transfer(contract, seller, netAmount, token)]);
        if (params[0] === refundTxHash) return options.refundMissing ? null : reply(options.refundBlock ?? 80, refundTxHash,
          options.refundLogs ?? [options.job?.status === 5 ? expired : rejected, refunded(jobId, budget),
            transfer(contract, buyer, budget, token)], options.refundStatus);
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

test("mainnet check verifies separate Base USDC and Robinhood USDG deployments with public reads only", async () => {
  for (const network of ["base", "robinhood"] as const) {
    const { reader, calls } = fixture({ network });
    const { chainId, asset, symbol } = nativeX402Chains[network];
    assert.deepEqual(await checkAcpMainnetDeployment(network, reader), {
      network, chainId, contract: acpMainnetContract, asset, symbol, status: "verified", decimals: 6, safeBlock: "100",
      platformFeeBps: 100, evaluatorFeeBps: 50
    });
    assert.deepEqual([...new Set(calls)].sort(), ["eth_call", "eth_chainId", "eth_getBlockByNumber"]);
  }
  assert.equal((await checkAcpMainnetDeployment("robinhood", fixture({ network: "base" }).reader)).status, "unverified");
  assert.equal((await checkAcpMainnetDeployment("robinhood", fixture({ network: "robinhood", token: nativeX402Chains.base.asset }).reader)).status, "unverified");
  assert.equal((await checkAcpMainnetDeployment("base", fixture({ network: "base", tokenDecimals: 18 }).reader)).status, "unverified");
  assert.equal((await checkAcpMainnetDeployment("base", fixture({ network: "base", platformFee: 10_000n }).reader)).status, "unverified");
});

test("all five mainnet offerings retain their price and account scope, and verify all operations on both networks", async () => {
  const offerings = acpExpectedOfferings();
  assert.deepEqual(offerings.map(({ group, priceMicros, accountRequired }) => [group, priceMicros, accountRequired]), [
    ["core", 190_000, false], ["search", 50_000, false], ["compile", 290_000, true],
    ["write", 10_000, true], ["buy", 990_000, true]
  ]);
  assert.equal(offerings.flatMap(offering => offering.operations).length, 13);
  for (const network of ["base", "robinhood"] as const) {
    const { chainId, asset, symbol } = nativeX402Chains[network];
    for (const offering of offerings) for (const operation of offering.operations) {
      const grossMicros = offering.priceMicros, netMicros = grossMicros * 99 / 100;
      const proof = { ...terms, chainId, operation };
      const expected = { network, chainId, asset, symbol, grossMicros, paymentRef: `acp:${chainId}:${acpMainnetContract}:${jobId}` };
      const fundedJob = fixture({ network, job: { budget: BigInt(grossMicros), status: 1 } });
      assert.deepEqual(await verifyAcpMainnetEscrow(network, proof, fundedJob.reader), { status: "funded", ...expected });
      const completedJob = fixture({ network, job: { budget: BigInt(grossMicros) }, net: BigInt(netMicros) });
      assert.deepEqual(await verifyAcpMainnetEscrow(network, { ...proof, settlement }, completedJob.reader),
        { status: "settled", netMicros, ...expected });
    }
  }
});

test("mainnet rejects wrong chain, asset, decimals, terms, stale jobs, and ambiguous funding receipts", async () => {
  const network = "robinhood";
  const { chainId, asset } = nativeX402Chains[network];
  const proof = { ...terms, chainId };
  for (const changes of [
    { network: "base" as const },
    { token: nativeX402Chains.base.asset },
    { tokenDecimals: 18 },
    { job: { evaluator: seller } },
    { job: { hook: buyer } },
    { job: { expiredAt: 99 } },
    { job: { budget: price + 1n } },
    { job: { status: 2 } },
    { job: { status: 3 } },
    { fundingLogs: [funded(jobId, price, acpMainnetContract), transfer(buyer, acpMainnetContract, price, nativeX402Chains.base.asset)] },
    { fundingLogs: [funded(jobId, price, acpMainnetContract), funded(jobId + 1n, price, acpMainnetContract),
      transfer(buyer, acpMainnetContract, price, asset)] }
  ] satisfies NonNullable<Parameters<typeof fixture>[0]>[]) {
    const { reader } = fixture({ network, ...changes, job: { status: 1, ...changes.job } });
    assert.equal((await verifyAcpMainnetEscrow(network, proof, reader)).status, "unverified");
  }
  assert.equal((await verifyAcpMainnetEscrow(network, { ...proof, chainId: 8453 }, fixture({ network }).reader)).status, "unverified");
  assert.equal((await verifyAcpMainnetEscrow(network, proof, fixture({ network, job: { status: 1 }, reorg: 50 }).reader)).status, "pending");
});

test("mainnet settlement checks the public result hash, the provider's transfer and seller coverage", async () => {
  for (const network of ["base", "robinhood"] as const) {
    const { chainId, asset } = nativeX402Chains[network];
    const proof = { ...terms, chainId, settlement };
    for (const changes of [
      { net: 799_999n },
      { submissionLogs: [{ ...submitted, address: acpMainnetContract, data: hash(900) }] },
      { settlementLogs: [{ ...completed, address: acpMainnetContract }, released(net, acpMainnetContract), transfer(acpMainnetContract, buyer, net, asset)] }
    ] as const) assert.equal((await verifyAcpMainnetEscrow(network, proof, fixture({ network, ...changes }).reader)).status, "unverified");
    assert.equal((await verifyAcpMainnetEscrow(network, proof, fixture({ network, job: { status: 2 } }).reader)).status, "pending");
  }
});

test("all five ACP offering prices can prove a full return on either network with public reads only", async () => {
  for (const network of ["base", "robinhood"] as const) {
    const { chainId, asset, symbol } = nativeX402Chains[network];
    for (const offering of acpExpectedOfferings()) {
      const operation = offering.operations[0];
      for (const terminal of ["rejected", "expired"] as const) {
        const { reader, calls } = fixture({ network,
          job: { budget: BigInt(offering.priceMicros), status: terminal === "rejected" ? 4 : 5 } });
        assert.deepEqual(await verifyAcpMainnetReturn(network, { ...terms, chainId, operation, refundTxHash }, reader), {
          status: "returned", terminal, grossMicros: offering.priceMicros, returnMicros: offering.priceMicros,
          network, chainId, asset, symbol, paymentRef: `acp:${chainId}:${acpMainnetContract}:${jobId}`
        });
        assert.deepEqual([...new Set(calls)].sort(), ["eth_call", "eth_chainId", "eth_getBlockByNumber", "eth_getTransactionReceipt"]);
      }
    }
  }
});

test("a refund must bind the job, correct wallet and asset, full amount and canonical ordering", async () => {
  const network = "robinhood";
  const { chainId, asset } = nativeX402Chains[network];
  const proof = { ...terms, chainId, refundTxHash };
  const returned = transfer(acpMainnetContract, buyer, price, asset);
  for (const [label, options] of [
    ["not rejected", { job: { status: 3 } }],
    ["another job", { refundLogs: [rejected, refunded(jobId + 1n), returned] }],
    ["another client", { refundLogs: [rejected, refunded(jobId, price, seller), returned] }],
    ["wrong terminal event", { refundLogs: [expired, refunded(), returned] }],
    ["missing token transfer", { refundLogs: [rejected, refunded()] }],
    ["wrong token transfer", { refundLogs: [rejected, refunded(), transfer(acpMainnetContract, buyer, price, nativeX402Chains.base.asset)] }],
    ["partial return", { refundLogs: [rejected, refunded(), transfer(acpMainnetContract, buyer, price - 1n, asset)] }],
    ["batched return", { refundLogs: [rejected, refunded(), refunded(jobId + 1n), returned] }],
    ["reverted return", { refundStatus: "0x0" }],
    ["earlier receipt", { refundBlock: 49 }],
    ["lookalike contract", { refundLogs: [rejected, { ...refunded(), address: seller }, returned] }]
  ] as const) {
    const state = "job" in options ? options.job : { status: 4 };
    assert.equal((await verifyAcpMainnetReturn(network, proof, fixture({ network, ...options, job: state }).reader)).status,
      "unverified", label);
  }
  assert.equal((await verifyAcpMainnetReturn(network, proof, fixture({ network: "base", job: { status: 4 } }).reader)).status, "unverified");
  assert.equal((await verifyAcpMainnetReturn(network, { ...proof, refundTxHash: fundingTxHash },
    fixture({ network, job: { status: 4 } }).reader)).status, "unverified");
});

test("expired clock, missing receipt or unsafe return cannot be treated as returned funds", async () => {
  const network = "base" as const;
  const proof = { ...terms, chainId: nativeX402Chains.base.chainId, refundTxHash };
  for (const options of [{ safe: 79 }, { reorg: 80 }, { refundMissing: true }, { fundingMissing: true },
    { job: { status: 1, expiredAt: 99 } }]) {
    const state = "job" in options ? options.job : { status: 4 };
    assert.equal((await verifyAcpMainnetReturn(network, proof, fixture({ network, ...options, job: state }).reader)).status, "pending");
  }
  const { reader, calls } = fixture({ network, job: { status: 1 } });
  for (const missing of [undefined, "", "0x1"]) {
    assert.deepEqual(await verifyAcpMainnetReturn(network, { ...proof, refundTxHash: missing as string }, reader), { status: "unverified" });
  }
  assert.deepEqual(calls, []);
});
