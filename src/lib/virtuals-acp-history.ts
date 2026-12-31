import { z } from "zod";
import { nativeX402Chains, type NativeX402Chain } from "@/lib/native-x402-chains";
import { acpRequirementSchema } from "@/lib/virtuals-acp-catalog";

export const acpPreviewChainId = 84532;
export function acpMainnetNetwork(chainId: number): NativeX402Chain | null {
  if (chainId === nativeX402Chains.base.chainId) return "base";
  if (chainId === nativeX402Chains.robinhood.chainId) return "robinhood";
  return null;
}
export const acpWallet = (value: unknown) => typeof value === "string" && /^0x(?!0{40}$)[\da-f]{40}$/i.test(value) ? value.toLowerCase() : null;
export const acpJobId = (value: unknown) => {
  const id = typeof value === "number" && Number.isSafeInteger(value) ? String(value) : value;
  return typeof id === "string" && /^[1-9]\d{0,77}$/.test(id) && BigInt(id) < 2n ** 256n ? id : null;
};

const status = z.enum(["open", "budget_set", "funded", "submitted", "completed", "rejected", "expired"]);
const entry = z.object({
  kind: z.string(),
  chainId: z.number().optional(),
  onChainJobId: z.unknown(),
  packageId: z.number().optional(),
  event: z.object({ type: z.string(), jobId: z.unknown(), client: z.unknown(), provider: z.unknown() }).passthrough().optional(),
  from: z.unknown(),
  content: z.unknown(),
  contentType: z.unknown()
});
const history = z.object({
  jobId: z.unknown(),
  chainId: z.number(),
  protocol: z.literal("v2"),
  status,
  entries: z.array(entry).max(800)
});

// Observation only: history status does not authorize execution or prove escrow or settlement.
export function observeAcpTestnetHistory(input: unknown, expected: { jobId: string; provider: string }) {
  return observeHistory(input, { ...expected, chainId: acpPreviewChainId });
}

export function observeAcpMainnetHistory(input: unknown, expected: { chainId: number; jobId: string; provider: string }) {
  if (!acpMainnetNetwork(expected.chainId)) return { status: "history-unverified", reason: "history-chain-unsupported" } as const;
  return observeHistory(input, expected);
}

function observeHistory(input: unknown, expected: { chainId: number; jobId: string; provider: string }) {
  const parsed = history.safeParse(input);
  if (!parsed.success) return { status: "history-unverified",
    reason: parsed.error.issues.some(issue => issue.path[0] === "entries") ? "history-entry-shape" : "history-envelope-shape" } as const;
  if (parsed.data.chainId !== expected.chainId || acpJobId(parsed.data.jobId) !== expected.jobId) {
    return { status: "history-unverified", reason: "history-ref-mismatch" } as const;
  }
  const { entries, status: jobStatus } = parsed.data;
  if (entries.some(item => (item.chainId !== undefined && item.chainId !== expected.chainId)
    || (item.onChainJobId !== undefined && acpJobId(item.onChainJobId) !== expected.jobId))) {
    return { status: "history-unverified", reason: "history-entry-ref-mismatch" } as const;
  }
  const created = entries.filter(item => item.kind === "system" && item.event?.type === "job.created");
  if (created.length !== 1) return { status: "participants-unverified",
    reason: created.length ? "job-created-duplicate" : "job-created-missing" } as const;
  const createdEntry = created[0];
  const event = createdEntry.event;
  // V2 history may carry the job ID on the room entry rather than its event payload.
  const createdJobId = event?.jobId === undefined ? createdEntry.onChainJobId : event.jobId;
  const provider = acpWallet(expected.provider);
  const client = acpWallet(event?.client);
  if (!event || acpJobId(createdJobId) !== expected.jobId || !client || !provider ||
    acpWallet(event.provider) !== provider || client === provider) {
    return { status: "participants-unverified", reason: "job-participants-mismatch" } as const;
  }
  const requirements = entries.filter(item => item.kind === "message" && item.contentType === "requirement" && acpWallet(item.from) === client);
  if (requirements.length !== 1) return { status: "requirement-unverified",
    reason: requirements.length ? "requirement-duplicate" : "requirement-missing" } as const;
  if (requirements[0].packageId !== undefined) return { status: "requirement-unverified", reason: "requirement-package" } as const;
  const { content } = requirements[0];
  if (typeof content !== "string" || content.length > 160) return { status: "requirement-unverified", reason: "requirement-content" } as const;
  try {
    const parsedRequirement = acpRequirementSchema.safeParse(JSON.parse(content));
    if (parsedRequirement.success) {
      return { status: "observed", chainId: expected.chainId, jobStatus, client, provider,
        intentId: parsedRequirement.data.intentId } as const;
    }
  } catch {
    return { status: "requirement-unverified", reason: "requirement-content" } as const;
  }
  return { status: "requirement-unverified", reason: "requirement-content" } as const;
}
