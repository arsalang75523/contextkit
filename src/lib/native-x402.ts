import { recoverTypedDataAddress, type Address, type Hex } from "viem";
import { z } from "zod";
import { endpointPricing, positiveUsdcMicros } from "@/lib/pricing";
import type { BillableEndpoint } from "@/types/api";
import { nativeX402Chains, type NativeX402Chain } from "@/lib/native-x402-chains";
export { nativeX402Chains, type NativeX402Chain } from "@/lib/native-x402-chains";
export type NativeX402Charge = BillableEndpoint | "credit-top-up-5" | "credit-top-up-10";

const wallet = z.string().regex(/^0x(?!0{40}$)[a-f0-9]{40}$/i);
const uint = z.string().regex(/^(0|[1-9]\d{0,15})$/);
const nonce = z.string().regex(/^0x[a-f0-9]{64}$/i);
const signature = z.string().regex(/^0x[a-f0-9]{130}$/i);
const authorizationSchema = z.object({ from: wallet, to: wallet, value: uint, validAfter: uint, validBefore: uint, nonce });
const paymentSchema = z.object({
  x402Version: z.literal(2),
  resource: z.object({ url: z.string(), description: z.string().optional(), mimeType: z.string().optional() }),
  accepted: z.object({
    scheme: z.literal("exact"), network: z.enum(["eip155:8453", "eip155:4663"]),
    asset: wallet, payTo: wallet, amount: uint, maxTimeoutSeconds: z.number().int().positive(),
    extra: z.object({ name: z.string(), version: z.string(), assetTransferMethod: z.literal("eip3009").optional() })
  }),
  payload: z.object({ signature, authorization: authorizationSchema })
});

export type NativePaymentRequirement = z.infer<typeof paymentSchema>["accepted"];
export type NativePaymentPayload = z.infer<typeof paymentSchema>;

export type NativeAuthorization = {
  chain: NativeX402Chain;
  payer: string;
  recipient: string;
  amount: string;
  nonce: string;
  validAfter: number;
  validBefore: number;
};

export type ParsedNativePayment = {
  authorization: NativeAuthorization;
  requirement: NativePaymentRequirement;
  payment: NativePaymentPayload;
};

export function nativeChargeUsd(charge: NativeX402Charge) {
  if (charge === "credit-top-up-5") return 5;
  if (charge === "credit-top-up-10") return 10;
  if (!Object.hasOwn(endpointPricing, charge)) throw new Error("invalid_native_charge");
  return endpointPricing[charge];
}

export function nativePaymentRequirement(chain: NativeX402Chain, amountUsd: number, recipient: string): NativePaymentRequirement {
  const config = nativeX402Chains[chain];
  const amount = positiveUsdcMicros(amountUsd);
  if (!config || amount === null || !wallet.safeParse(recipient).success) throw new Error("invalid_native_payment_terms");
  return {
    scheme: "exact", network: config.network, asset: config.asset, amount: String(amount),
    payTo: recipient.toLowerCase(), maxTimeoutSeconds: 300,
    extra: { name: config.name, version: config.version, assetTransferMethod: "eip3009" }
  };
}

export function nativePaymentQuote(charge: NativeX402Charge, recipients: Record<NativeX402Chain, string>) {
  return (["base", "robinhood"] as const).map(chain => nativePaymentRequirement(chain, nativeChargeUsd(charge), recipients[chain]));
}

// An authorization is transferable until settled. Bind its first use to the
// merchant's durable operation before broadcasting; parsing is not payment.
export async function parseNativePayment(input: {
  header: string; resourceUrl: string; requirements: readonly NativePaymentRequirement[];
  now: number; expectedPayer?: string; expectedNonce?: string;
}): Promise<ParsedNativePayment | null> {
  if (input.header.length > 8_192 || !/^[A-Za-z0-9+/]+={0,2}$/.test(input.header)) return null;
  try {
    const parsed = paymentSchema.safeParse(JSON.parse(Buffer.from(input.header, "base64").toString("utf8")));
    if (!parsed.success) return null;
    const { resource, accepted, payload } = parsed.data;
    const auth = payload.authorization;
    const required = input.requirements.find(r => r.network === accepted.network);
    const chain = accepted.network === "eip155:8453" ? "base" : "robinhood";
    const config = nativeX402Chains[chain];
    const payer = auth.from.toLowerCase(), recipient = auth.to.toLowerCase();
    const validAfter = Number(auth.validAfter), validBefore = Number(auth.validBefore);
    const now = Math.floor(input.now / 1_000);
    if (!required || resource.url !== input.resourceUrl || required.scheme !== accepted.scheme ||
      accepted.asset.toLowerCase() !== config.asset || required.asset.toLowerCase() !== config.asset ||
      !/^[1-9]\d{0,15}$/.test(required.amount) || required.extra.name !== config.name || required.extra.version !== config.version ||
      required.extra.assetTransferMethod !== "eip3009" || required.maxTimeoutSeconds !== 300 ||
      accepted.amount !== required.amount || auth.value !== required.amount ||
      recipient !== required.payTo.toLowerCase() || accepted.payTo.toLowerCase() !== recipient || payer === recipient ||
      accepted.extra.name !== config.name || accepted.extra.version !== config.version ||
      accepted.maxTimeoutSeconds !== required.maxTimeoutSeconds ||
      (input.expectedPayer && payer !== input.expectedPayer.toLowerCase()) ||
      (input.expectedNonce && auth.nonce.toLowerCase() !== input.expectedNonce.toLowerCase()) ||
      validAfter > now || validBefore <= now + 5 || validBefore > now + required.maxTimeoutSeconds + 10 || validAfter >= validBefore) return null;

    const signer = await recoverTypedDataAddress({
      domain: { name: config.name, version: config.version, chainId: config.chainId, verifyingContract: config.asset },
      types: { TransferWithAuthorization: [
        { name: "from", type: "address" }, { name: "to", type: "address" }, { name: "value", type: "uint256" },
        { name: "validAfter", type: "uint256" }, { name: "validBefore", type: "uint256" }, { name: "nonce", type: "bytes32" }
      ] },
      primaryType: "TransferWithAuthorization",
      message: { from: payer as Address, to: recipient as Address, value: BigInt(auth.value),
        validAfter: BigInt(validAfter), validBefore: BigInt(validBefore), nonce: auth.nonce as Hex },
      signature: payload.signature as Hex
    });
    if (signer.toLowerCase() !== payer) return null;
    // Send only locally validated fields and server-generated terms to a facilitator.
    return { authorization: { chain, payer, recipient, amount: auth.value, nonce: auth.nonce.toLowerCase(), validAfter, validBefore },
      requirement: required, payment: { ...parsed.data, accepted: required } };
  } catch {
    return null;
  }
}

export const nativeAuthorizationKey = (a: NativeAuthorization) =>
  `native-x402-authorization:${nativeX402Chains[a.chain].network}:${nativeX402Chains[a.chain].asset}:${a.payer.toLowerCase()}:${a.nonce.toLowerCase()}`;
