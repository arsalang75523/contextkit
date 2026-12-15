type EnvLike = Record<string, string | undefined>;

export function readEnv(c?: { env?: Record<string, unknown> }) {
  const runtimeEnv = c?.env ?? {};
  const processEnv: EnvLike = typeof process !== "undefined" ? process.env : {};

  const get = (key: string, fallback = "") =>
    String(runtimeEnv[key] ?? processEnv[key] ?? fallback);
  const bankrLlmModel = get("BANKR_LLM_MODEL").trim() || "gemini-3.8-flash";

  return {
    bankrLlmKey: get("BANKR_LLM_KEY"),
    bankrLlmBaseUrl: get("BANKR_LLM_BASE_URL", "https://llm.bankr.bot/v1"),
    bankrLlmModel,
    bankrSkillLlmModel: get("BANKR_SKILL_LLM_MODEL").trim() || "claude-sonnet-4.6",
    skillReviewRequired: get("CONTEXTKIT_SKILL_REVIEW_REQUIRED").toLowerCase() === "true",
    skillReviewWorkerUrl: get("CONTEXTKIT_SKILL_REVIEW_WORKER_URL"),
    skillReviewWorkerToken: get("CONTEXTKIT_SKILL_REVIEW_WORKER_TOKEN"),
    contextkitBaseUrl: get("CONTEXTKIT_BASE_URL"),
    googleClientId: get("GOOGLE_CLIENT_ID"),
    googleClientSecret: get("GOOGLE_CLIENT_SECRET"),
    internalToken: get("CONTEXTKIT_INTERNAL_TOKEN"),
    webhookSecret: get("CONTEXTKIT_WEBHOOK_SECRET", "dev-webhook-secret-change-me"),
    webhookAllowedHosts: get("CONTEXTKIT_WEBHOOK_ALLOWED_HOSTS").split(",").map((host) => host.trim().toLowerCase()).filter(Boolean),
    adminToken: get("CONTEXTKIT_ADMIN_TOKEN"),
    x402PayTo: get("X402_PAY_TO", "0x0000000000000000000000000000000000000000"),
    x402Network: get("X402_NETWORK", "base"),
    x402FacilitatorUrl: get("X402_FACILITATOR_URL", "https://facilitator.x402.org"),
    creditBaseRpcUrl: get("CREDIT_BASE_RPC_URL", "https://mainnet.base.org"),
    settlementRpcFallbackUrl: get("CONTEXTKIT_SETTLEMENT_RPC_FALLBACK_URL").trim(),
    creditUsdcContract: get("CREDIT_USDC_CONTRACT", "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913"),
    creditTopUpsPaused: get("CONTEXTKIT_CREDIT_TOPUPS_PAUSED").trim().toLowerCase() === "true",
    settlementWorkerEnabled: get("CONTEXTKIT_SETTLEMENT_WORKER_ENABLED") === "true",
    agentTopUpsEnabled: get("CONTEXTKIT_AGENT_TOPUPS_ENABLED") === "true",
    agentTopUpInvoiceSecret: get("CONTEXTKIT_AGENT_TOPUP_INVOICE_SECRET").trim(),
    agentTopUpCallbackToken: get("CONTEXTKIT_AGENT_TOPUP_CALLBACK_TOKEN").trim(),
    agentTopUpDeployer: get("CONTEXTKIT_AGENT_TOPUP_BANKR_DEPLOYER").trim().toLowerCase(),
    agentTopUpRouter: get("CONTEXTKIT_AGENT_TOPUP_BANKR_ROUTER").trim().toLowerCase(),
    agentTopUpRecipient: get("CONTEXTKIT_AGENT_TOPUP_BANKR_RECIPIENT").trim().toLowerCase(),
    bankrSkillPayoutAddress: get("CONTEXTKIT_BANKR_BUY_PAYOUT_ADDRESS"),
    bankrSkillFeeRouterAddress: get("CONTEXTKIT_BANKR_BUY_FEE_ROUTER_ADDRESS"),
    marketplaceBetaMode: get("CONTEXTKIT_MARKETPLACE_BETA_MODE").toLowerCase() === "true",
    betaSellers: get("CONTEXTKIT_BETA_SELLERS")
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean)
  };
}
