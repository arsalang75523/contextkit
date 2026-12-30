import { isEvmAddress } from "@/lib/base-usdc";

// The pinned sender and asset apply only to already-dispatched historical claims.
export const payoutTreasury = "0xdace98cd605dd56b2edc66f0f4df3687f64fd824";
export const payoutUsdc = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";

export function validReceiver(address: string) {
  return isEvmAddress(address) && !/^0x0{40}$/i.test(address)
    && ![payoutTreasury, payoutUsdc].includes(address.toLowerCase());
}
