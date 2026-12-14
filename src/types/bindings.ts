export type AppBindings = {
  Variables: {
    requestId: string;
    startedAt: number;
    payment?: {
      route: string;
      amountUsd: number;
      paymentId: string;
      payer?: string;
    };
    creditCharge?: {
      ownerId: string;
      apiKeyId?: string;
      route: string;
      amountUsd: number;
    };
    apiKey?: {
      id: string;
      hash: string;
      environment: "test" | "live";
      scopes: string[];
      name: string;
      ownerId?: string;
    };
    delegatedOwnerId?: string;
    delegatedApiKeyId?: string;
    delegatedCheckoutRequestId?: string;
    saleAuthorization?: import("@/lib/base-usdc").SaleAuthorization;
  };
  Bindings: {
    CONTEXTKIT_KV?: KVNamespace;
    CONTEXTKIT_FILES?: R2Bucket;
    BANKR_LLM_KEY?: string;
    BANKR_LLM_BASE_URL?: string;
    BANKR_LLM_MODEL?: string;
    BANKR_SKILL_LLM_MODEL?: string;
    CONTEXTKIT_SKILL_REVIEW_REQUIRED?: string;
    CONTEXTKIT_SKILL_REVIEW_WORKER_URL?: string;
    CONTEXTKIT_SKILL_REVIEW_WORKER_TOKEN?: string;
    CONTEXTKIT_BANKR_X402_PAYER_PRIVATE_KEY?: string;
    CONTEXTKIT_WEBHOOK_SECRET?: string;
    CONTEXTKIT_WEBHOOK_ALLOWED_HOSTS?: string;
    CONTEXTKIT_ADMIN_TOKEN?: string;
    CONTEXTKIT_INTERNAL_TOKEN?: string;
    CONTEXTKIT_BASE_URL?: string;
    GOOGLE_CLIENT_ID?: string;
    GOOGLE_CLIENT_SECRET?: string;
    CONTEXTKIT_BACKEND_URL?: string;
    X402_PAY_TO?: string;
    X402_NETWORK?: string;
    X402_FACILITATOR_URL?: string;
    CREDIT_BASE_RPC_URL?: string;
    CONTEXTKIT_SETTLEMENT_RPC_FALLBACK_URL?: string;
    CREDIT_USDC_CONTRACT?: string;
    CONTEXTKIT_CREDIT_TOPUPS_PAUSED?: string;
    CONTEXTKIT_BANKR_BUY_PAYOUT_ADDRESS?: string;
    CONTEXTKIT_BANKR_BUY_FEE_ROUTER_ADDRESS?: string;
    RESEND_API_KEY?: string;
    CONTEXTKIT_EMAIL_FROM?: string;
    CONTEXTKIT_RATE_LIMIT_PER_MINUTE?: string;
    CONTEXTKIT_GLOBAL_RATE_LIMIT_PER_MINUTE?: string;
    CONTEXTKIT_MAX_CONCURRENT_REQUESTS?: string;
    CONTEXTKIT_MAX_CONCURRENT_REQUESTS_PER_CLIENT?: string;
    CONTEXTKIT_MARKETPLACE_BETA_MODE?: string;
    CONTEXTKIT_BETA_SELLERS?: string;
  };
};
