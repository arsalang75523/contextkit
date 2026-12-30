import assert from "node:assert/strict";
import { test } from "node:test";
import { custom, decodeFunctionData, encodeFunctionResult, erc20Abi, parseAbi, type Hex, toHex } from "viem";
import { formatKitBurn, kitAddress, readKitBurns } from "./kit-burns";

test("formats burn balances without losing whole-unit precision or hiding very small balances", () => {
  assert.equal(formatKitBurn(0n), "0 $KIT");
  assert.equal(formatKitBurn(1n), "<0.0001 $KIT");
  assert.equal(formatKitBurn(1_234_567_890_123_456_789_000n), "1,234.5678 $KIT");
});

test("reads pending escrow and confirmed burns separately in one Base call", async () => {
  const multicall = parseAbi([
    "function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[] results)"
  ]);
  const escrow = parseAbi(["function owed(address recipient, address currency) view returns (uint256)"]);
  const methods: string[] = [];
  const transport = custom({
    async request({ method, params }) {
      methods.push(method);
      if (method === "eth_chainId") return "0x2105";
      assert.equal(method, "eth_call");
      const call = (params as [{ data: Hex }])[0];
      const { args: [calls] } = decodeFunctionData({ abi: multicall, data: call.data });
      assert.equal(calls.length, 2);
      const dead = "0x000000000000000000000000000000000000dEaD".toLowerCase();
      assert.equal(calls[0].target.toLowerCase(), "0x5dd237d1f716c65426ccd2fae82b95109825fa61");
      assert.equal(calls[1].target.toLowerCase(), kitAddress.toLowerCase());
      assert.deepEqual(decodeFunctionData({ abi: escrow, data: calls[0].callData }).args.map(x => x.toLowerCase()), [dead, kitAddress.toLowerCase()]);
      assert.deepEqual(decodeFunctionData({ abi: erc20Abi, data: calls[1].callData }).args?.map(x => String(x).toLowerCase()), [dead]);
      return encodeFunctionResult({ abi: multicall, result: [
        { success: true, returnData: toHex(50n, { size: 32 }) },
        { success: true, returnData: toHex(120n, { size: 32 }) }
      ] });
    }
  }, { retryCount: 0 });
  assert.deepEqual(await readKitBurns(transport), { pending: 50n, burned: 120n });
  assert.deepEqual(methods, ["eth_chainId", "eth_call"]);
});

test("does not show balances from another chain or turn RPC failure into zero", async () => {
  const wrongChain = custom({ async request({ method }) {
    assert.equal(method, "eth_chainId");
    return "0x1";
  } });
  const failedRpc = custom({ async request() { throw new Error("offline"); } }, { retryCount: 0 });
  assert.equal(await readKitBurns(wrongChain), null);
  assert.equal(await readKitBurns(failedRpc), null);
});
