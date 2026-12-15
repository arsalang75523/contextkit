import { z } from "zod";

export const agentTopUpScope = "credits:fund";
export const agentTopUpRoute = "/auth/credits/top-ups";
export const agentTopUpUsdc = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
export const agentTopUpNetwork = "eip155:8453";
export const agentTopUpAmountSchema = z.union([z.literal(5), z.literal(10)]);
export type AgentTopUpAmount = z.infer<typeof agentTopUpAmountSchema>;
const historicalAmountSchema = z.union([z.literal(1), agentTopUpAmountSchema]);
export const agentTopUpIdSchema = z.string().regex(/^ctop_[0-9a-f]{32}$/);
export const agentTopUpPaymentTokenSchema = z.string().regex(/^ctop_[0-9a-f]{32}\.[0-9a-f]{64}$/);
export const agentTopUpIdempotencyKeySchema = z.string().regex(/^[A-Za-z0-9_-]{16,128}$/);
export const agentTopUpWalletSchema = z.string().regex(/^0x(?!0{40}$)[0-9a-f]{40}$/i);

export const agentTopUpCreateSchema = z.object({ payer: agentTopUpWalletSchema, amountUsdc: agentTopUpAmountSchema }).strict();
export const agentTopUpBankrInputSchema = z.object({
  paymentToken: agentTopUpPaymentTokenSchema,
  payer: agentTopUpWalletSchema,
  amountUsdc: agentTopUpAmountSchema,
  paymentSignature: z.string().min(1).max(8_192)
}).strict();

export const agentTopUpStatusSchema = z.object({
  id: agentTopUpIdSchema,
  status: z.enum(["awaiting_payment", "pending", "credited", "expired"]),
  network: z.literal("base"),
  asset: z.literal("USDC"),
  amountUsdc: historicalAmountSchema,
  creditUsd: historicalAmountSchema,
  expiresAt: z.string(),
  transactionHash: z.string().optional(),
  creditedAt: z.string().optional(),
  reconciliationRequired: z.literal(true).optional()
});

export const agentTopUpCreateResponseSchema = agentTopUpStatusSchema.extend({
  amountUsdc: agentTopUpAmountSchema,
  creditUsd: agentTopUpAmountSchema,
  paymentUrl: z.string().url().optional(),
  paymentToken: agentTopUpPaymentTokenSchema.optional()
});

export function agentTopUpUnits(amount: AgentTopUpAmount | 1) {
  return BigInt(amount) * 1_000_000n;
}
