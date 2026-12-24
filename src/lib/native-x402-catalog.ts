import { endpointPricing } from "@/lib/pricing";
import { nativeX402Chains } from "@/lib/native-x402-chains";
import type { BillableEndpoint } from "@/types/api";

const core = ["summarize", "compress-context", "handoff", "extract-profile", "memory-enrichment"] as const;
type Service = { name: string; path: string; endpoint: BillableEndpoint; accountRequired: boolean; group: string };
export const nativeServices: readonly Service[] = [
  ...core.map(endpoint => ({ name: endpoint, path: `/api/x402/${endpoint}`, endpoint, accountRequired: false, group: "core" })),
  { name: "skill-compile", path: "/api/skills/compile", endpoint: "skill-compile", accountRequired: true, group: "compile" },
  { name: "skill-push", path: "/api/skills/push", endpoint: "experience-save", accountRequired: true, group: "write" },
  { name: "skill-publish", path: "/api/skills/publish", endpoint: "experience-publish", accountRequired: true, group: "write" },
  { name: "experience-save", path: "/api/experience/save", endpoint: "experience-save", accountRequired: true, group: "write" },
  { name: "experience-consider", path: "/api/experience/consider", endpoint: "skill-compile", accountRequired: true, group: "compile" },
  { name: "experience-publish", path: "/api/experience/publish", endpoint: "experience-publish", accountRequired: true, group: "write" },
  { name: "skill-search", path: "/api/x402/skills/search", endpoint: "experience-search", accountRequired: false, group: "search" },
  { name: "skill-inspect", path: "/api/x402/skills/inspect", endpoint: "experience-search", accountRequired: false, group: "search" },
  { name: "skill-buy", path: "/api/skills/buy", endpoint: "experience-buy", accountRequired: true, group: "buy" },
  { name: "skill-clone", path: "/api/skills/clone", endpoint: "experience-buy", accountRequired: true, group: "buy" },
  { name: "experience-search", path: "/api/experience/search", endpoint: "experience-search", accountRequired: true, group: "search" },
  { name: "experience-buy", path: "/api/experience/buy", endpoint: "experience-buy", accountRequired: true, group: "buy" }
];

export function nativeX402Catalog(origin: string, enabled: boolean, permit2 = false) {
  const transferMethods = enabled && permit2 ? ["eip3009", "permit2"] as const : ["eip3009"] as const;
  return {
    provider: "contextkit-native", status: enabled ? "staging-preview" : "disabled", acceptingPayments: enabled,
    protocolVersion: 2, scheme: "exact", transferMethod: "eip3009", transferMethods,
    networks: Object.values(nativeX402Chains).map(({ chainId, network, symbol, asset, decimals }) => ({ chainId, network, symbol, asset, decimals })),
    services: nativeServices.map(({ name, path, endpoint, accountRequired, group }) => ({ name, path, group,
      ...(enabled && { url: new URL(path, origin).href }), method: "POST", priceUsd: endpointPricing[endpoint], accountRequired,
      ...(accountRequired && { requiredScope: "context:write", directPaymentHeader: { "X-ContextKit-Payment-Mode": "x402" } }) })),
    operation: { statusPath: "/api/x402/operations/{id}", resumeHeader: "X-ContextKit-Operation-Token", quoteExtension: "contextkit-operation",
      instruction: "Keep the private token, poll the original operation, then resubmit the unchanged request with the token instead of another payment signature." },
    creditInvoices: { path: "/api/auth/credits/native-top-ups", amountsUsd: [5, 10], requiredScope: "credits:fund", preview: true },
    virtuals: { offeringRegistration: "unverified", computeProvider: "virtuals", offeringGroups: ["core", "compile", "write", "search", "buy"] }
  } as const;
}
