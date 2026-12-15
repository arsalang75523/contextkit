import { recoverTypedDataAddress, type Address, type Hex } from "viem";
import { z } from "zod";
import { agentTopUpNetwork, agentTopUpUnits, agentTopUpUsdc, agentTopUpWalletSchema, type AgentTopUpAmount } from "@/lib/agent-credit-topup";

const uint = z.string().regex(/^\d{1,16}$/);
const bankrPaymentSchema = z.object({
  x402Version: z.literal(2),
  resource: z.object({ url: z.string() }).optional(),
  accepted: z.object({
    scheme: z.literal("exact"), network: z.literal(agentTopUpNetwork), amount: uint,
    asset: agentTopUpWalletSchema, payTo: agentTopUpWalletSchema
  }),
  payload: z.object({
    signature: z.string().regex(/^0x[0-9a-f]{130}$/i),
    authorization: z.object({
      from: agentTopUpWalletSchema, to: agentTopUpWalletSchema, value: uint,
      validAfter: uint, validBefore: uint, nonce: z.string().regex(/^0x[0-9a-f]{64}$/i)
    })
  })
});

export type AgentTopUpAuthorization = { payer: string; nonce: string; validAfter: number; validBefore: number };

export async function parseAgentTopUpPayment(input: {
  paymentSignature: string; verifiedPayer: string; invoicePayer: string; router: string; paymentUrl: string;
  amountUsdc: AgentTopUpAmount; now: number;
}): Promise<AgentTopUpAuthorization | null> {
  const { paymentSignature } = input;
  if (paymentSignature.length > 8_192 || !/^[A-Za-z0-9+/_-]+={0,2}$/.test(paymentSignature)) return null;
  try {
    const parsed = bankrPaymentSchema.safeParse(JSON.parse(Buffer.from(paymentSignature, "base64").toString("utf8")));
    if (!parsed.success) return null;
    const { accepted, payload, resource } = parsed.data;
    const authorization = payload.authorization;
    const payer = input.invoicePayer;
    const units = agentTopUpUnits(input.amountUsdc).toString();
    const validAfter = Number(authorization.validAfter);
    const validBefore = Number(authorization.validBefore);
    const now = Math.floor(input.now / 1_000);
    if (accepted.amount !== units || authorization.value !== units ||
      accepted.asset.toLowerCase() !== agentTopUpUsdc || accepted.payTo.toLowerCase() !== input.router ||
      (resource && resource.url !== input.paymentUrl) || authorization.to.toLowerCase() !== input.router ||
      input.verifiedPayer.toLowerCase() !== payer || authorization.from.toLowerCase() !== payer ||
      !Number.isSafeInteger(validAfter) || !Number.isSafeInteger(validBefore) ||
      validAfter >= validBefore || validAfter > now + 10 || validBefore <= now + 5 || validBefore > now + 900) return null;

    const signer = await recoverTypedDataAddress({
      domain: { name: "USD Coin", version: "2", chainId: 8453, verifyingContract: agentTopUpUsdc },
      types: { TransferWithAuthorization: [
        { name: "from", type: "address" }, { name: "to", type: "address" }, { name: "value", type: "uint256" },
        { name: "validAfter", type: "uint256" }, { name: "validBefore", type: "uint256" }, { name: "nonce", type: "bytes32" }
      ] },
      primaryType: "TransferWithAuthorization",
      message: {
        from: authorization.from.toLowerCase() as Address, to: authorization.to.toLowerCase() as Address,
        value: BigInt(authorization.value), validAfter: BigInt(validAfter), validBefore: BigInt(validBefore),
        nonce: authorization.nonce as Hex
      },
      signature: payload.signature as Hex
    });
    return signer.toLowerCase() === payer
      ? { payer, nonce: authorization.nonce.toLowerCase(), validAfter, validBefore }
      : null;
  } catch {
    return null;
  }
}
