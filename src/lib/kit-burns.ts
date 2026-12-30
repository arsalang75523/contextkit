import { createPublicClient, erc20Abi, http, parseAbi, type Transport } from "viem";
import { base } from "viem/chains";
import { readEnv } from "./env";

export const kitAddress = "0x8B6066FCA432d178dcd4f8d924F6B9A54CF3ccCC";
export const kitClankerUrl = `https://www.clanker.world/clanker/${kitAddress}`;
export const kitExplorerUrl = `https://basescan.org/token/${kitAddress}`;
export const kitClankerBurnShare = 50;
const deadAddress = "0x000000000000000000000000000000000000dEaD";
const feeEscrow = "0x5dd237d1f716C65426CCd2FAe82B95109825FA61";
const feeEscrowAbi = parseAbi(["function owed(address recipient, address currency) view returns (uint256)"]);
const unit = 10n ** 18n;

export function formatKitBurn(amount: bigint): string {
  if (amount > 0n && amount < unit / 10_000n) return "<0.0001 $KIT";
  const whole = (amount / unit).toLocaleString("en-US");
  const fraction = String(amount % unit).padStart(18, "0").slice(0, 4).replace(/0+$/, "");
  return `${whole}${fraction ? `.${fraction}` : ""} $KIT`;
}

export async function readKitBurns(transport?: Transport) {
  try {
    const client = createPublicClient({
      chain: base,
      transport: transport ?? http(readEnv().creditBaseRpcUrl, { retryCount: 0, timeout: 4_000 })
    });
    if (await client.getChainId() !== base.id) return null;
    const [pending, burned] = await client.multicall({
      allowFailure: false,
      contracts: [
        { address: feeEscrow, abi: feeEscrowAbi, functionName: "owed", args: [deadAddress, kitAddress] },
        { address: kitAddress, abi: erc20Abi, functionName: "balanceOf", args: [deadAddress] }
      ]
    });
    return { pending, burned };
  } catch {
    return null;
  }
}
