import { x402Client, wrapFetchWithPayment, type PaymentPolicy } from "@x402/fetch";
import { registerExactEvmScheme } from "@x402/evm/exact/client";
import { privateKeyToAccount } from "viem/accounts";
import { bankrHostedUrl } from "@/lib/bankr-x402";
import { baseTopUpCheckpoint } from "@/lib/base-usdc";
import { readEnv } from "@/lib/env";
import { createHostedDelegation, hostedDelegationHeader } from "@/lib/hosted-delegation";
import { endpointPricing, usdcMicros } from "@/lib/pricing";
import type { AppBindings } from "@/types/bindings";
import type { BillableEndpoint } from "@/types/api";

const BASE_NETWORK = "eip155:8453";
const BASE_USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";

export type BankrProxyMode =
  | "skill-compile"
  | "skill-validate"
  | "skill-push"
  | "skill-repository-publish"
  | "skill-search"
  | "skill-inspect"
  | "skill-buy"
  | "skill-clone"
  | "experience-save"
  | "experience-consider"
  | "experience-publish";

export type BankrProxyResult = {
  status: number;
  body: string;
  contentType: string;
  paymentResponse?: string;
  legacyPaymentResponse?: string;
};

type BankrProxyRequest = {
  endpoint: BillableEndpoint;
  mode?: BankrProxyMode;
  rawBody: string;
  ownerId: string;
  apiKeyId: string;
  requestId: string;
};

export function bankrCreditPayerConfigured(env: AppBindings["Bindings"] = {}) {
  const processEnv = (typeof process !== "undefined" ? process.env : {}) as Record<string, string | undefined>;
  const privateKey = String(
    env.CONTEXTKIT_BANKR_X402_PAYER_PRIVATE_KEY
      ?? processEnv.CONTEXTKIT_BANKR_X402_PAYER_PRIVATE_KEY
      ?? ""
  );
  return /^0x[a-fA-F0-9]{64}$/.test(privateKey);
}

export async function callBankrForCreditRequest(
  env: AppBindings["Bindings"],
  input: BankrProxyRequest,
  fetchImplementation: typeof fetch = fetch
): Promise<BankrProxyResult> {
  const route = resolveBankrProxyRoute(input.endpoint, input.mode);
  const processEnv = (typeof process !== "undefined" ? process.env : {}) as Record<string, string | undefined>;
  const privateKey = String(env.CONTEXTKIT_BANKR_X402_PAYER_PRIVATE_KEY ?? processEnv.CONTEXTKIT_BANKR_X402_PAYER_PRIVATE_KEY ?? "");
  const internalToken = String(env.CONTEXTKIT_INTERNAL_TOKEN ?? processEnv.CONTEXTKIT_INTERNAL_TOKEN ?? "");
  if (!bankrCreditPayerConfigured(env)) throw new Error("bankr_x402_payer_not_configured");

  const body = buildBankrProxyBody(input.rawBody, input.endpoint, input.mode);
  const delegationInput = {
    ownerId: input.ownerId,
    apiKeyId: input.apiKeyId,
    requestId: input.requestId,
    path: route.internalPath,
    body
  };
  const delegation = await createHostedDelegation(internalToken, delegationInput);

  const client = new x402Client();
  const signer = privateKeyToAccount(privateKey as `0x${string}`);
  registerExactEvmScheme(client, {
    signer,
    networks: [BASE_NETWORK],
    policies: [strictBankrPaymentPolicy(route.amountAtomic)]
  });
  let signedDelegation: string | undefined;
  if (input.endpoint === "experience-buy") {
    const config = readEnv({ env });
    client.onAfterPaymentCreation(async ({ paymentPayload, selectedRequirements }) => {
      signedDelegation = undefined;
      const auth = paymentPayload.payload.authorization as { from?: string; to?: string; value?: string; nonce?: string } | undefined;
      if (selectedRequirements.network !== BASE_NETWORK || selectedRequirements.asset.toLowerCase() !== BASE_USDC ||
        !auth?.nonce || !/^0x[0-9a-f]{64}$/i.test(auth.nonce) || auth.from?.toLowerCase() !== signer.address.toLowerCase() ||
        auth.to?.toLowerCase() !== config.bankrSkillFeeRouterAddress.toLowerCase() || auth.value !== route.amountAtomic.toString()) {
        throw new Error("invalid_bankr_sale_authorization");
      }
      const fromBlock = await baseTopUpCheckpoint(config.creditBaseRpcUrl);
      signedDelegation = await createHostedDelegation(internalToken, { ...delegationInput,
        saleAuthorization: { payer: signer.address.toLowerCase(), nonce: auth.nonce.toLowerCase(), fromBlock }
      });
    });
  }
  const paidFetch = wrapFetchWithPayment(async (input, init) => {
    if (input instanceof Request && (input.headers.has("Payment-Signature") || input.headers.has("X-Payment"))
      && route.internalPath === "/api/internal/experience/buy" && !signedDelegation) throw new Error("missing_bankr_sale_authorization");
    if (!signedDelegation) return fetchImplementation(input, init);
    const request = new Request(input, init);
    request.headers.set(hostedDelegationHeader, signedDelegation);
    return fetchImplementation(request);
  }, client);
  const response = await paidFetch(route.url, {
    method: "POST",
    redirect: "error",
    headers: {
      "Content-Type": "application/json",
      [hostedDelegationHeader]: delegation,
      "X-ContextKit-X402-Payment-Id": input.requestId
    },
    body,
    signal: AbortSignal.timeout(75_000)
  });
  const responseBody = await response.text();
  const paymentResponse = response.headers.get("payment-response") ?? undefined;
  const legacyPaymentResponse = response.headers.get("x-payment-response") ?? undefined;

  return {
    status: response.status,
    body: responseBody,
    contentType: response.headers.get("content-type") ?? "application/json",
    paymentResponse: paymentResponse ?? legacyPaymentResponse,
    ...(paymentResponse && legacyPaymentResponse && { legacyPaymentResponse })
  };
}

export function buildBankrProxyBody(rawBody: string, endpoint: BillableEndpoint, mode?: BankrProxyMode) {
  let payload: Record<string, unknown>;
  try {
    const parsed = JSON.parse(rawBody || "{}");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("invalid");
    payload = parsed as Record<string, unknown>;
  } catch {
    throw new Error("invalid_bankr_proxy_json");
  }

  if (isCoreEndpoint(endpoint)) {
    return JSON.stringify({
      ...payload,
      endpoint,
      ...(endpoint === "memory-enrichment" ? { mode: "memory-enrichment" } : {})
    });
  }

  return JSON.stringify({
    ...payload,
    ...(mode ? { mode } : {})
  });
}

export function resolveBankrProxyRoute(endpoint: BillableEndpoint, mode?: BankrProxyMode) {
  const amountAtomic = BigInt(usdcMicros(endpointPricing[endpoint]));
  if (isCoreEndpoint(endpoint)) {
    const profilePath = endpoint === "extract-profile" || endpoint === "memory-enrichment";
    return {
      url: bankrHostedUrl("contextkit-core"),
      internalPath: profilePath ? "/api/internal/extract-profile" : `/api/internal/${endpoint}`,
      amountAtomic
    };
  }

  if (endpoint === "experience-search") {
    return {
      url: bankrHostedUrl("contextkit-experience-search"),
      internalPath: "/api/internal/experience/search",
      amountAtomic
    };
  }

  if (endpoint === "experience-buy") {
    return {
      url: bankrHostedUrl("contextkit-experience-buy"),
      internalPath: "/api/internal/experience/buy",
      amountAtomic
    };
  }

  if (endpoint === "skill-compile") {
    return { url: bankrHostedUrl(endpoint), internalPath: "/api/internal/experience/consider", amountAtomic };
  }
  const internalPath = mode === "skill-validate" || mode === "skill-push"
      ? "/api/internal/skills/push"
      : mode === "skill-repository-publish" || mode === "experience-publish"
        ? "/api/internal/experience/publish"
        : "/api/internal/experience/save";

  return {
    url: bankrHostedUrl("contextkit-experience-write"),
    internalPath,
    amountAtomic
  };
}

function strictBankrPaymentPolicy(expectedAmount: bigint): PaymentPolicy {
  return (_version, requirements) => requirements.filter((requirement) => {
    const network = String(requirement.network ?? "");
    const asset = String(requirement.asset ?? "").toLowerCase();
    const amount = String(requirement.amount ?? "0");
    return network === BASE_NETWORK &&
      asset === BASE_USDC &&
      /^\d+$/.test(amount) &&
      BigInt(amount) === expectedAmount;
  });
}

function isCoreEndpoint(endpoint: BillableEndpoint) {
  return ["summarize", "compress-context", "handoff", "extract-profile", "memory-enrichment"].includes(endpoint);
}
