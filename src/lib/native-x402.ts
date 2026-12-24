import { recoverTypedDataAddress, type Address, type Hex } from "viem";
import { z } from "zod";
import { endpointPricing, positiveUsdcMicros } from "@/lib/pricing";
import type { BillableEndpoint } from "@/types/api";
import { nativeX402Chains, type NativeX402Chain } from "@/lib/native-x402-chains";
export { nativeX402Chains, type NativeX402Chain } from "@/lib/native-x402-chains";
export type NativeX402Charge = BillableEndpoint | "credit-top-up-5" | "credit-top-up-10";
export type NativeTransferMethod = "eip3009" | "permit2";

// Canonical CREATE2 deployments. The signed Permit2 spender is the exact proxy,
// which pins the witness recipient; the Permit2 contract itself is the EIP-712 domain.
export const nativePermit2Address = "0x000000000022d473030f116ddee9f6b43ac78ba3";
export const nativePermit2ProxyAddress = "0x402085c248eea27d92e8b30b2c58ed07f9e20001";

const wallet = z.string().regex(/^0x(?!0{40}$)[a-f0-9]{40}$/i);
const uint = z.string().regex(/^(0|[1-9]\d{0,15})$/);
const permit2Uint = z.string().regex(/^(0|[1-9]\d{0,77})$/);
const nonce = z.string().regex(/^0x[a-f0-9]{64}$/i);
const signature = z.string().regex(/^0x[a-f0-9]{130}$/i);
const authorizationSchema = z.object({ from: wallet, to: wallet, value: uint, validAfter: uint, validBefore: uint, nonce });
const permit2AuthorizationSchema = z.object({
  permitted: z.object({ token: wallet, amount: uint }),
  from: wallet, spender: wallet, nonce: permit2Uint, deadline: uint,
  witness: z.object({ to: wallet, validAfter: uint })
});
const acceptedSchema = z.object({
  scheme: z.literal("exact"), network: z.enum(["eip155:8453", "eip155:4663"]),
  asset: wallet, payTo: wallet, amount: uint, maxTimeoutSeconds: z.number().int().positive(),
  extra: z.object({ name: z.string(), version: z.string(), assetTransferMethod: z.enum(["eip3009", "permit2"]).optional() })
});
const resourceSchema = z.object({ url: z.string(), description: z.string().optional(), mimeType: z.string().optional() });
const eip3009PaymentSchema = z.object({
  x402Version: z.literal(2), resource: resourceSchema, accepted: acceptedSchema,
  payload: z.object({ signature, authorization: authorizationSchema })
});
const permit2PaymentSchema = z.object({
  x402Version: z.literal(2), resource: resourceSchema,
  accepted: acceptedSchema.extend({ extra: acceptedSchema.shape.extra.extend({ assetTransferMethod: z.literal("permit2") }) }),
  payload: z.object({ signature, permit2Authorization: permit2AuthorizationSchema })
});

export type NativePaymentRequirement = z.infer<typeof acceptedSchema>;
export type NativePaymentPayload = {
  x402Version: 2;
  resource: z.infer<typeof resourceSchema>;
  accepted: NativePaymentRequirement;
  payload: z.infer<typeof eip3009PaymentSchema>["payload"] | z.infer<typeof permit2PaymentSchema>["payload"];
};

export type NativeAuthorization = {
  chain: NativeX402Chain;
  payer: string;
  recipient: string;
  amount: string;
  nonce: string;
  validAfter: number;
  validBefore: number;
  transferMethod?: NativeTransferMethod;
};

export type ParsedNativePayment = {
  authorization: NativeAuthorization;
  requirement: NativePaymentRequirement;
  payment: NativePaymentPayload;
};

export type NativePaymentQuoteOptions = { permit2?: boolean };

export function nativeTransferMethod(requirement: NativePaymentRequirement): NativeTransferMethod {
  return requirement.extra.assetTransferMethod === "permit2" ? "permit2" : "eip3009";
}

export function nativeAuthorizationMethod(authorization: NativeAuthorization): NativeTransferMethod {
  return authorization.transferMethod === "permit2" ? "permit2" : "eip3009";
}

export function nativePermit2Enabled(env: Record<string, unknown> = {}) {
  return String(env.CONTEXTKIT_NATIVE_PERMIT2_ENABLED ?? process.env.CONTEXTKIT_NATIVE_PERMIT2_ENABLED ?? "") === "true";
}

export function nativeChargeUsd(charge: NativeX402Charge) {
  if (charge === "credit-top-up-5") return 5;
  if (charge === "credit-top-up-10") return 10;
  if (!Object.hasOwn(endpointPricing, charge)) throw new Error("invalid_native_charge");
  return endpointPricing[charge];
}

export function nativePaymentRequirement(chain: NativeX402Chain, amountUsd: number, recipient: string,
  transferMethod: NativeTransferMethod = "eip3009"): NativePaymentRequirement {
  const config = nativeX402Chains[chain];
  const amount = positiveUsdcMicros(amountUsd);
  if (!config || amount === null || !wallet.safeParse(recipient).success) throw new Error("invalid_native_payment_terms");
  if (transferMethod !== "eip3009" && transferMethod !== "permit2") throw new Error("invalid_native_payment_terms");
  return {
    scheme: "exact", network: config.network, asset: config.asset, amount: String(amount),
    payTo: recipient.toLowerCase(), maxTimeoutSeconds: 300,
    extra: { name: config.name, version: config.version, assetTransferMethod: transferMethod }
  };
}

export function nativeInvoiceRequirements(chain: NativeX402Chain, amountUsd: number, recipient: string, permit2 = false) {
  const requirements = [nativePaymentRequirement(chain, amountUsd, recipient, "eip3009")];
  if (permit2) requirements.push(nativePaymentRequirement(chain, amountUsd, recipient, "permit2"));
  return requirements;
}

export function nativePaymentQuote(charge: NativeX402Charge, recipients: Record<NativeX402Chain, string>,
  options: NativePaymentQuoteOptions = {}) {
  return (["base", "robinhood"] as const).flatMap(chain => nativeInvoiceRequirements(chain, nativeChargeUsd(charge), recipients[chain], options.permit2 === true));
}

export function nativeInvoiceNonceMatches(authorization: NativeAuthorization, invoiceNonce: string) {
  if (nativeAuthorizationMethod(authorization) === "permit2") {
    try { return BigInt(authorization.nonce) === BigInt(invoiceNonce); } catch { return false; }
  }
  return authorization.nonce.toLowerCase() === invoiceNonce.toLowerCase();
}

const permit2WitnessTypes = {
  PermitWitnessTransferFrom: [
    { name: "permitted", type: "TokenPermissions" }, { name: "spender", type: "address" },
    { name: "nonce", type: "uint256" }, { name: "deadline", type: "uint256" }, { name: "witness", type: "Witness" }
  ],
  TokenPermissions: [{ name: "token", type: "address" }, { name: "amount", type: "uint256" }],
  Witness: [{ name: "to", type: "address" }, { name: "validAfter", type: "uint256" }]
} as const;

// An authorization is transferable until settled. Bind its first use to the
// merchant's durable operation before broadcasting; parsing is not payment.
export async function parseNativePayment(input: {
  header: string; resourceUrl: string; requirements: readonly NativePaymentRequirement[];
  now: number; expectedPayer?: string; expectedNonce?: string; permit2?: boolean;
}): Promise<ParsedNativePayment | null> {
  if (input.header.length > 8_192 || !/^[A-Za-z0-9+/]+={0,2}$/.test(input.header)) return null;
  try {
    const decoded = JSON.parse(Buffer.from(input.header, "base64").toString("utf8"));
    const method = decoded?.accepted?.extra?.assetTransferMethod === "permit2" || decoded?.payload?.permit2Authorization
      ? "permit2" : "eip3009";
    if (method === "permit2") return input.permit2 === true ? parsePermit2Payment(decoded, input) : null;
    return parseEip3009Payment(decoded, input);
  } catch {
    return null;
  }
}

async function parseEip3009Payment(decoded: unknown, input: {
  resourceUrl: string; requirements: readonly NativePaymentRequirement[];
  now: number; expectedPayer?: string; expectedNonce?: string;
}): Promise<ParsedNativePayment | null> {
  const parsed = eip3009PaymentSchema.safeParse(decoded);
  if (!parsed.success) return null;
  const { resource, accepted, payload } = parsed.data;
  const auth = payload.authorization;
  const required = matchingRequirement(input.requirements, accepted, "eip3009");
  const chain = accepted.network === "eip155:8453" ? "base" : "robinhood";
  const config = nativeX402Chains[chain];
  const payer = auth.from.toLowerCase(), recipient = auth.to.toLowerCase();
  const validAfter = Number(auth.validAfter), validBefore = Number(auth.validBefore);
  const now = Math.floor(input.now / 1_000);
  if (!required || resource.url !== input.resourceUrl || required.scheme !== accepted.scheme ||
    accepted.asset.toLowerCase() !== config.asset || required.asset.toLowerCase() !== config.asset ||
    !/^[1-9]\d{0,15}$/.test(required.amount) || required.extra.name !== config.name || required.extra.version !== config.version ||
    nativeTransferMethod(required) !== "eip3009" || required.maxTimeoutSeconds !== 300 ||
    accepted.amount !== required.amount || auth.value !== required.amount ||
    recipient !== required.payTo.toLowerCase() || accepted.payTo.toLowerCase() !== recipient || payer === recipient ||
    accepted.extra.name !== config.name || accepted.extra.version !== config.version ||
    (accepted.extra.assetTransferMethod !== undefined && accepted.extra.assetTransferMethod !== "eip3009") ||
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
  return { authorization: { chain, payer, recipient, amount: auth.value, nonce: auth.nonce.toLowerCase(), validAfter, validBefore, transferMethod: "eip3009" },
    requirement: required, payment: { ...parsed.data, accepted: required } };
}

async function parsePermit2Payment(decoded: unknown, input: {
  resourceUrl: string; requirements: readonly NativePaymentRequirement[];
  now: number; expectedPayer?: string; expectedNonce?: string;
}): Promise<ParsedNativePayment | null> {
  const parsed = permit2PaymentSchema.safeParse(decoded);
  if (!parsed.success) return null;
  const { resource, accepted, payload } = parsed.data;
  const auth = payload.permit2Authorization;
  const required = matchingRequirement(input.requirements, accepted, "permit2");
  const chain = accepted.network === "eip155:8453" ? "base" : "robinhood";
  const config = nativeX402Chains[chain];
  const payer = auth.from.toLowerCase(), recipient = auth.witness.to.toLowerCase();
  const token = auth.permitted.token.toLowerCase(), spender = auth.spender.toLowerCase();
  const validAfter = Number(auth.witness.validAfter), validBefore = Number(auth.deadline);
  const now = Math.floor(input.now / 1_000);
  if (!required || resource.url !== input.resourceUrl || required.scheme !== accepted.scheme ||
    accepted.asset.toLowerCase() !== config.asset || required.asset.toLowerCase() !== config.asset ||
    token !== config.asset || !/^[1-9]\d{0,15}$/.test(required.amount) ||
    required.extra.name !== config.name || required.extra.version !== config.version ||
    nativeTransferMethod(required) !== "permit2" || required.maxTimeoutSeconds !== 300 ||
    accepted.amount !== required.amount || auth.permitted.amount !== required.amount ||
    recipient !== required.payTo.toLowerCase() || accepted.payTo.toLowerCase() !== recipient || payer === recipient ||
    spender !== nativePermit2ProxyAddress || accepted.extra.name !== config.name || accepted.extra.version !== config.version ||
    accepted.extra.assetTransferMethod !== "permit2" || accepted.maxTimeoutSeconds !== required.maxTimeoutSeconds ||
    (input.expectedPayer && payer !== input.expectedPayer.toLowerCase()) ||
    (input.expectedNonce && !nonceEquals(auth.nonce, input.expectedNonce)) ||
    validAfter > now || validBefore <= now + 5 || validBefore > now + required.maxTimeoutSeconds + 10 || validAfter >= validBefore) return null;

  const signer = await recoverTypedDataAddress({
    domain: { name: "Permit2", chainId: config.chainId, verifyingContract: nativePermit2Address },
    types: permit2WitnessTypes, primaryType: "PermitWitnessTransferFrom",
    message: {
      permitted: { token: token as Address, amount: BigInt(auth.permitted.amount) },
      spender: spender as Address, nonce: BigInt(auth.nonce), deadline: BigInt(validBefore),
      witness: { to: recipient as Address, validAfter: BigInt(validAfter) }
    },
    signature: payload.signature as Hex
  });
  if (signer.toLowerCase() !== payer) return null;
  return { authorization: { chain, payer, recipient, amount: auth.permitted.amount, nonce: auth.nonce, validAfter, validBefore, transferMethod: "permit2" },
    requirement: required, payment: { ...parsed.data, accepted: required } };
}

function matchingRequirement(requirements: readonly NativePaymentRequirement[], accepted: NativePaymentRequirement, method: NativeTransferMethod) {
  return requirements.find(requirement => requirement.network === accepted.network && nativeTransferMethod(requirement) === method);
}

function nonceEquals(actual: string, expected: string) {
  try { return BigInt(actual) === BigInt(expected); } catch { return false; }
}

export const nativeAuthorizationKey = (a: NativeAuthorization) => {
  const chain = nativeX402Chains[a.chain];
  const nonce = nativeAuthorizationMethod(a) === "permit2" ? a.nonce : a.nonce.toLowerCase();
  const prefix = nativeAuthorizationMethod(a) === "permit2" ? "native-x402-authorization:permit2:" : "native-x402-authorization:";
  return `${prefix}${chain.network}:${chain.asset}:${a.payer.toLowerCase()}:${nonce}`;
};
