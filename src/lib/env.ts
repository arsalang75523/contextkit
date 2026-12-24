type EnvLike = Record<string, string | undefined>;

export function readEnv(c?: { env?: Record<string, unknown> }) {
  const runtimeEnv = c?.env ?? {};
  const processEnv: EnvLike = typeof process !== "undefined" ? process.env : {};

  const get = (key: string, fallback = "") =>
    String(runtimeEnv[key] ?? processEnv[key] ?? fallback);

  return {
    skillReviewRequired: get("CONTEXTKIT_SKILL_REVIEW_REQUIRED").toLowerCase() === "true",
    skillReviewWorkerUrl: get("CONTEXTKIT_SKILL_REVIEW_WORKER_URL"),
    skillReviewWorkerToken: get("CONTEXTKIT_SKILL_REVIEW_WORKER_TOKEN"),
    contextkitBaseUrl: get("CONTEXTKIT_BASE_URL"),
    googleClientId: get("GOOGLE_CLIENT_ID"),
    googleClientSecret: get("GOOGLE_CLIENT_SECRET"),
    webhookSecret: get("CONTEXTKIT_WEBHOOK_SECRET", "dev-webhook-secret-change-me"),
    webhookAllowedHosts: get("CONTEXTKIT_WEBHOOK_ALLOWED_HOSTS").split(",").map((host) => host.trim().toLowerCase()).filter(Boolean),
    adminToken: get("CONTEXTKIT_ADMIN_TOKEN"),
    x402PayTo: get("X402_PAY_TO", "0x0000000000000000000000000000000000000000"),
    creditBaseRpcUrl: get("CREDIT_BASE_RPC_URL", "https://mainnet.base.org"),
    creditRobinhoodRpcUrl: get("CONTEXTKIT_ROBINHOOD_RPC_URL", "https://rpc.mainnet.chain.robinhood.com"),
    settlementRpcFallbackUrl: get("CONTEXTKIT_SETTLEMENT_RPC_FALLBACK_URL").trim(),
    creditUsdcContract: get("CREDIT_USDC_CONTRACT", "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913"),
    creditUsdgContract: get("CREDIT_USDG_CONTRACT", "0x5fc5360d0400a0fd4f2af552add042d716f1d168"),
    creditRobinhoodPayTo: get("CREDIT_ROBINHOOD_PAY_TO").trim(),
    creditTopUpsPaused: get("CONTEXTKIT_CREDIT_TOPUPS_PAUSED").trim().toLowerCase() === "true",
    settlementWorkerEnabled: get("CONTEXTKIT_SETTLEMENT_WORKER_ENABLED") === "true",
    agentTopUpDeployer: get("CONTEXTKIT_LEGACY_INVOICE_DEPLOYER", get("CONTEXTKIT_AGENT_TOPUP_BANKR_DEPLOYER")).trim().toLowerCase(),
    agentTopUpRouter: get("CONTEXTKIT_LEGACY_INVOICE_ROUTER", get("CONTEXTKIT_AGENT_TOPUP_BANKR_ROUTER")).trim().toLowerCase(),
    agentTopUpRecipient: get("CONTEXTKIT_LEGACY_INVOICE_RECIPIENT", get("CONTEXTKIT_AGENT_TOPUP_BANKR_RECIPIENT")).trim().toLowerCase(),
    bankrSkillPayoutAddress: get("CONTEXTKIT_LEGACY_BASE_PAYOUT_ADDRESS", get("CONTEXTKIT_BANKR_BUY_PAYOUT_ADDRESS")),
    bankrSkillFeeRouterAddress: get("CONTEXTKIT_LEGACY_BASE_SALE_ROUTER", get("CONTEXTKIT_BANKR_BUY_FEE_ROUTER_ADDRESS")),
    marketplaceBetaMode: get("CONTEXTKIT_MARKETPLACE_BETA_MODE").toLowerCase() === "true",
    betaSellers: get("CONTEXTKIT_BETA_SELLERS")
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean)
  };
}
