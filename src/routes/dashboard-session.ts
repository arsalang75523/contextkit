import { Hono } from "hono";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { zValidator } from "@hono/zod-validator";
import { ApiKeyService } from "@/services/api-key-service";
import { AccountService } from "@/services/account-service";
import { googleBrowserState, GoogleCallbackError, SocialAuthError, SocialAuthService } from "@/services/social-auth-service";
import { GoogleProofRequired, GoogleWorkspaceError } from "@/services/google-workspace";
import { creditReviewSeconds, CreditReviewUnavailable, LinkedCreditReview } from "@/services/linked-credit-review";
import { accountAccessHref, accountDestination } from "@/lib/account-access";
import { z } from "zod";
import { AnalyticsService } from "@/services/analytics-service";
import { ContextService } from "@/services/context-service";
import { CryptoTopUpService } from "@/services/crypto-topup-service";
import { reserveLiveQuota, type LiveSurface } from "@/services/live-quota";
import { AppKV, AtomicStorageRequired } from "@/storage/app-kv";
import { createId } from "@/utils/id";
import { sanitizeMessages } from "@/utils/sanitize";
import { estimateReduction, estimateTokens } from "@/utils/tokens";
import { endpointPricing } from "@/lib/pricing";
import { createApiKeySchema, demoRunSchema, forgotPasswordSchema, loginSchema, playgroundRunSchema, resetPasswordSchema, signupSchema, verifyEmailSchema, verifyPasswordResetCodeSchema } from "@/types/api";
import type { AppBindings } from "@/types/bindings";
import type { ConversationMessage, ConversationRequest } from "@/types/api";

export const dashboardSessionRoutes = new Hono<AppBindings>();
const socialIntent = z.enum(["login", "signup"]).default("login");
const googleWorkspace = z.enum(["connect", "original"]).optional();
const googleConfirmation = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{22}$/), answer: z.string().min(1).max(128)
}).strict();
const googleProofCookie = "ck_google_workspace";
const creditReviewPath = "/dashboard/credits/linked-review";
const creditReviewCookie = "ck_credit_review";
const walletChallengeInput = z.object({
  address: z.string().max(42), intent: socialIntent, returnTo: z.string().max(4096).optional()
}).strict();
const walletVerifyInput = z.object({
  challengeId: z.string().max(128), signature: z.string().max(132)
}).strict();
const profileUpdate = z.object({
  name: z.string().trim().min(1).max(80).regex(/^[^\x00-\x1f\x7f]+$/).optional(),
  company: z.string().trim().max(120).regex(/^[^\x00-\x1f\x7f]*$/).optional(),
  showMarketplaceEmail: z.boolean().optional()
}).strict().refine(({ name, company, showMarketplaceEmail }) => name !== undefined || company !== undefined || showMarketplaceEmail !== undefined, "Provide a profile change.");
const topUpInvoiceId = z.string().regex(/^inv_[a-f0-9]{24}$/);
const createTopUpInput = z.object({
  amountUsd: z.number().finite().min(1), payer: z.string().regex(/^0x[a-f0-9]{40}$/i),
  chain: z.enum(["base", "robinhood"]).optional()
}).strict();
const authorizeTopUpInput = z.object({
  invoiceId: topUpInvoiceId, signature: z.custom<`0x${string}`>(value => typeof value === "string" && /^0x[a-f0-9]{130}$/i.test(value))
}).strict();
const verifyTopUpInput = z.object({
  invoiceId: topUpInvoiceId, txHash: z.string().regex(/^0x[a-f0-9]{64}$/i)
}).strict();

dashboardSessionRoutes.onError((error, c) => {
  if (error instanceof CreditReviewUnavailable) {
    return c.json({ error: { code: "credit_review_unavailable", message: "Start a new comparison in Credits and verify the linked Google account. Your workspace has not changed." } }, 409);
  }
  if (error instanceof AtomicStorageRequired) {
    return c.json({ error: { code: "secure_storage_required", message: "This service is temporarily unavailable.", requestId: c.get("requestId") } }, 503);
  }
  if (error instanceof GoogleCallbackError) {
    if (error.cause instanceof GoogleProofRequired) {
      setAuthCookie(c, googleProofCookie, error.cause.ticket, "Lax");
      return c.redirect("/dashboard/login?confirmGoogle=1");
    }
    const target = error.returnTo === accountDestination(error.intent) ? undefined : error.returnTo;
    const href = accountAccessHref(error.intent, target);
    return c.redirect(`${href}${href.includes("?") ? "&" : "?"}authError=${googleCallbackErrorCode(error.cause)}`);
  }
  if (error instanceof SocialAuthError || error instanceof GoogleWorkspaceError) {
    return c.json({ error: { code: error.code, message: error.code.replaceAll("_", " "), requestId: c.get("requestId") } }, error.status);
  }
  if (!c.req.path.includes("/dashboard/auth/")) throw error;
  if (error instanceof HTTPException && error.status === 400) return invalidAuthInput(c);
  console.error("Social authentication failed", error.name);
  return c.json({ error: { code: "auth_unavailable", message: "Authentication is temporarily unavailable." } }, 503);
});

function invalidAuthInput(c: Context<AppBindings>) {
  return c.json({ error: { code: "invalid_auth_input", message: "Invalid authentication request.", requestId: c.get("requestId") } }, 400);
}

function googleCallbackErrorCode(error: unknown) {
  if (error instanceof GoogleWorkspaceError) return error.code;
  if (error instanceof SocialAuthError) {
    switch (error.code) {
      case "google_authorization_denied":
      case "social_account_not_found":
      case "social_account_exists":
        return error.code;
      case "invalid_challenge":
      case "challenge_used":
        return "invalid_challenge";
      case "google_exchange_failed":
      case "invalid_google_token":
        return "google_exchange_failed";
    }
  } else if (error instanceof Error) {
    console.error("Google authentication failed", error.name);
  }
  return "auth_unavailable";
}

dashboardSessionRoutes.use("/dashboard/auth/*", async (c, next) => {
  c.header("Cache-Control", "no-store");
  c.header("Referrer-Policy", "no-referrer");
  await next();
});

dashboardSessionRoutes.get("/dashboard/auth/providers", (c) =>
  c.json(new SocialAuthService(c.env ?? {}).providers(c.req.url, c.req.header("host")))
);

dashboardSessionRoutes.get("/dashboard/auth/google", async (c) => {
  const limited = await authActionRateLimit(c, "google-start", 20, 15 * 60);
  if (limited) return limited;
  const intent = socialIntent.safeParse(c.req.query("intent"));
  if (!intent.success) throw new SocialAuthError("invalid_auth_intent", 400);
  const workspace = googleWorkspace.safeParse(c.req.query("workspace"));
  if (!workspace.success || (workspace.data && intent.data !== "login")) return invalidAuthInput(c);
  const returnTo = accountDestination(intent.data, c.req.query("returnTo"));
  if (workspace.data === "original" && returnTo === "/dashboard/credits?review=linked") {
    return c.redirect("/dashboard/credits?review=unavailable");
  }
  const expectedOwner = workspace.data === "connect" ? (await readDashboardSession(c))?.accountId : undefined;
  if (workspace.data === "connect" && !expectedOwner) return c.redirect(accountAccessHref("login", returnTo));
  const result = await new SocialAuthService(c.env ?? {}).startGoogle(socialRequestOrigin(c), returnTo, intent.data, { workspace: workspace.data, expectedOwner })
    .catch((error) => { throw new GoogleCallbackError(intent.data, returnTo, error); });
  setAuthCookie(c, `ck_google_auth_${result.state}`, result.browser, "Lax");
  return c.redirect(result.url);
});

dashboardSessionRoutes.get("/dashboard/auth/google/callback", async (c) => {
  const limited = await authActionRateLimit(c, "google-callback", 30, 15 * 60);
  if (limited) return limited;
  const state = c.req.query("state") ?? "";
  const cookie = googleBrowserState.test(state) ? `ck_google_auth_${state}` : undefined;
  const browser = cookie ? readAuthCookie(c, cookie) : "";
  if (cookie && browser) setAuthCookie(c, cookie, "", "Lax", 0);
  const result = await new SocialAuthService(c.env ?? {}).finishGoogle(
    socialRequestOrigin(c), state, c.req.query("code") ?? "", browser, Boolean(c.req.query("error"))
  );
  if (result.kind === "credit-review") {
    // Commit a same-site document before navigating back: the existing session may be SameSite=Strict.
    const href = "/dashboard/credits?review=" + result.outcome;
    c.header("Content-Security-Policy", "default-src 'none'; base-uri 'none'; frame-ancestors 'none'");
    return c.html(`<!doctype html><html lang="en"><head><title>Back to Credits</title><meta name="referrer" content="no-referrer"><meta http-equiv="refresh" content="0;url=${href}"></head><body><a href="${href}">Continue to your workspace credits</a></body></html>`);
  }
  try {
    const accounts = new AccountService(c.env ?? {});
    const session = await accounts.createSession(result.account.id);
    await accounts.revokeSession(readSessionId(c));
    // The first dashboard navigation follows a top-level redirect from Google.
    setSessionCookie(c, session, "Lax");
  } catch (error) {
    throw new GoogleCallbackError(result.intent, result.returnTo, error);
  }
  return c.redirect(result.returnTo);
});

dashboardSessionRoutes.get("/dashboard/auth/google/confirmation", async (c) => {
  socialRequestOrigin(c);
  return c.json(await new AccountService(c.env ?? {}).googleWorkspaces().describe(readAuthCookie(c, googleProofCookie)));
});

// This is enrollment only. It never creates, replaces, or revokes a dashboard session.
dashboardSessionRoutes.post("/dashboard/auth/google/confirmation", zValidator("json", googleConfirmation, (result, c: Context<AppBindings>) => {
  if (!result.success) return invalidAuthInput(c);
}), async (c) => {
  requireDashboardMutationOrigin(c);
  const limited = await authActionRateLimit(c, "google-confirmation", 20, 15 * 60);
  if (limited) return limited;
  const { id, answer } = c.req.valid("json");
  const { returnTo } = await new AccountService(c.env ?? {}).googleWorkspaces().confirm(readAuthCookie(c, googleProofCookie), id, answer);
  setAuthCookie(c, googleProofCookie, "", "Lax", 0);
  return c.json({ ok: true, returnTo });
});

dashboardSessionRoutes.post("/dashboard/auth/wallet/challenge", zValidator("json", walletChallengeInput, (result, c: Context<AppBindings>) => {
  if (!result.success) return invalidAuthInput(c);
}), async (c) => {
  const origin = requireDashboardMutationOrigin(c);
  const limited = await authActionRateLimit(c, "wallet-challenge", 20, 15 * 60);
  if (limited) return limited;
  const { address, intent, returnTo } = c.req.valid("json");
  const result = await new SocialAuthService(c.env ?? {}).walletChallenge(origin, address, readAuthCookie(c, "ck_wallet_auth"), intent, returnTo);
  setAuthCookie(c, "ck_wallet_auth", result.browser, "Strict");
  return c.json({ challengeId: result.challengeId, message: result.message });
});

dashboardSessionRoutes.post("/dashboard/auth/wallet/verify", zValidator("json", walletVerifyInput, (result, c: Context<AppBindings>) => {
  if (!result.success) return invalidAuthInput(c);
}), async (c) => {
  const origin = requireDashboardMutationOrigin(c);
  const limited = await authActionRateLimit(c, "wallet-verify", 30, 15 * 60);
  if (limited) return limited;
  const input = c.req.valid("json");
  const { account, returnTo } = await new SocialAuthService(c.env ?? {}).verifyWallet(origin, input.challengeId, input.signature, readAuthCookie(c, "ck_wallet_auth"));
  const accounts = new AccountService(c.env ?? {});
  const session = await accounts.createSession(account.id);
  await accounts.revokeSession(readSessionId(c));
  setAuthCookie(c, "ck_wallet_auth", "", "Strict", 0);
  setSessionCookie(c, session);
  return c.json({ ok: true, account, returnTo });
});

function readAuthCookie(c: Context<AppBindings>, name: string) {
  return (c.req.header("cookie") ?? "").split(";").map((part) => part.trim()).find((part) => part.startsWith(`${name}=`))?.slice(name.length + 1) ?? "";
}

function socialRequestOrigin(c: Context<AppBindings>) {
  return new SocialAuthService(c.env ?? {}).origin(c.req.url, c.req.header("host"));
}

function setAuthCookie(c: Context<AppBindings>, name: string, value: string, sameSite: "Lax" | "Strict", maxAge = 600) {
  const origin = socialRequestOrigin(c);
  const secure = origin.startsWith("https:") ? "; Secure" : "";
  c.header("Set-Cookie", `${name}=${value}; HttpOnly${secure}; SameSite=${sameSite}; Path=/api/dashboard/auth; Max-Age=${maxAge}`, { append: true });
}

function requireDashboardMutationOrigin(c: Context<AppBindings>) {
  const origin = socialRequestOrigin(c);
  if (c.req.header("origin") !== origin || c.req.header("sec-fetch-site") === "cross-site") {
    throw new SocialAuthError("invalid_auth_origin", 403);
  }
  return origin;
}

for (const stage of ["start", "finish"] as const) {
  dashboardSessionRoutes.post(creditReviewPath + "/" + stage, async c => {
    c.header("Cache-Control", "private, no-store");
    const origin = requireDashboardMutationOrigin(c);
    const session = await readDashboardSession(c);
    if (!session?.accountId || session.apiKeyId) return c.json({ error: { code: "account_login_required" } }, 401);
    if (stage === "finish" && !readAuthCookie(c, creditReviewCookie)) return c.body(null, 204);
    const limited = await authActionRateLimit(c, "credit-review-" + stage, 20, 300);
    if (limited) return limited;
    const review = new LinkedCreditReview(new AppKV((c.env ?? {}).CONTEXTKIT_KV));
    if (stage === "start") {
      const ticket = await review.start(session, readSessionId(c));
      const auth = await new SocialAuthService(c.env ?? {}).startGoogle(origin, "/dashboard/credits", "login", { creditReviewTicket: ticket });
      setAuthCookie(c, `ck_google_auth_${auth.state}`, auth.browser, "Lax", creditReviewSeconds);
      c.header("Set-Cookie",
        `${creditReviewCookie}=${ticket}; HttpOnly; SameSite=Strict; Path=/api${creditReviewPath}; Max-Age=${creditReviewSeconds}${origin.startsWith("https:") ? "; Secure" : ""}`, { append: true });
      return c.json({ authorizationUrl: auth.url });
    }
    return c.json(await review.finish(session, readAuthCookie(c, creditReviewCookie), readSessionId(c)));
  });
}

dashboardSessionRoutes.post("/dashboard/signup", zValidator("json", signupSchema), async (c) => {
  const limited = await authActionRateLimit(c, "signup", 8, 60 * 60);
  if (limited) return limited;

  const accountService = new AccountService(c.env ?? {});
  const account = await accountService.signup(c.req.valid("json")).catch((error) => {
    if (error instanceof Error && error.message === "account_exists") return null;
    throw error;
  });

  if (!account) {
    return c.json({ error: { code: "account_exists", message: "An account already exists for this email.", requestId: c.get("requestId") } }, 409);
  }

  return c.json({
    account,
    emailVerificationRequired: true,
    message: "Account created. Check your email for a 6-digit verification code before logging in or creating API keys."
  }, 201);
});

dashboardSessionRoutes.post("/dashboard/login", zValidator("json", loginSchema), async (c) => {
  const email = c.req.valid("json").email.toLowerCase();
  const limited = await authActionRateLimit(c, `login:${email}`, 10, 15 * 60);
  if (limited) return limited;

  const accountService = new AccountService(c.env ?? {});
  const account = await accountService.login(c.req.valid("json").email, c.req.valid("json").password).catch((error) => {
    if (error instanceof Error && error.message === "email_not_verified") return "email_not_verified" as const;
    throw error;
  });
  if (account === "email_not_verified") {
    return c.json({
      error: {
        code: "email_not_verified",
        message: "Verify your email before logging in. You can request a new verification email.",
        requestId: c.get("requestId")
      }
    }, 403);
  }
  if (!account) {
    return c.json({ error: { code: "invalid_login", message: "Email or password is incorrect.", requestId: c.get("requestId") } }, 401);
  }
  const sessionId = await accountService.createSession(account.id);
  setSessionCookie(c, sessionId);
  return c.json({ ok: true, account });
});

dashboardSessionRoutes.post("/dashboard/resend-verification", zValidator("json", forgotPasswordSchema), async (c) => {
  const email = c.req.valid("json").email.toLowerCase();
  const limited = await authActionRateLimit(c, `verify:${email}`, 5, 60 * 60);
  if (limited) return limited;

  const result = await new AccountService(c.env ?? {}).resendVerification(email);
  return c.json(result);
});

dashboardSessionRoutes.post("/dashboard/verify-email", zValidator("json", verifyEmailSchema), async (c) => {
  const limited = await authActionRateLimit(c, "verify-email", 20, 15 * 60);
  if (limited) return limited;

  const account = await new AccountService(c.env ?? {}).verifyEmail(c.req.valid("json"));
  if (!account) {
    return c.json({ error: { code: "invalid_verification_token", message: "Verification token is invalid or expired.", requestId: c.get("requestId") } }, 401);
  }
  return c.json({ ok: true, account });
});

dashboardSessionRoutes.post("/dashboard/forgot-password", zValidator("json", forgotPasswordSchema), async (c) => {
  const email = c.req.valid("json").email.toLowerCase();
  const limited = await authActionRateLimit(c, `forgot:${email}`, 5, 60 * 60);
  if (limited) return limited;

  const result = await new AccountService(c.env ?? {}).createPasswordReset(c.req.valid("json").email);
  return c.json(result);
});

dashboardSessionRoutes.post("/dashboard/verify-password-reset-code", zValidator("json", verifyPasswordResetCodeSchema), async (c) => {
  const body = c.req.valid("json");
  const email = body.email.toLowerCase();
  const limited = await authActionRateLimit(c, `verify-password-reset:${email}`, 10, 15 * 60);
  if (limited) return limited;

  const resetToken = await new AccountService(c.env ?? {}).verifyPasswordResetCode(email, body.code);
  if (!resetToken) {
    return c.json({ error: { code: "invalid_reset_code", message: "Reset code is invalid or expired.", requestId: c.get("requestId") } }, 401);
  }
  return c.json({ ok: true, resetToken });
});

dashboardSessionRoutes.post("/dashboard/reset-password", zValidator("json", resetPasswordSchema), async (c) => {
  const limited = await authActionRateLimit(c, "reset-password", 10, 15 * 60);
  if (limited) return limited;

  const body = c.req.valid("json");
  const ok = await new AccountService(c.env ?? {}).resetPassword(body.token, body.password);
  if (!ok) {
    return c.json({ error: { code: "invalid_reset_token", message: "Reset token is invalid or expired.", requestId: c.get("requestId") } }, 401);
  }
  return c.json({ ok: true });
});

dashboardSessionRoutes.post("/dashboard/logout", async (c) => {
  const sessionId = readSessionId(c);
  await new AccountService(c.env ?? {}).revokeSession(sessionId);
  clearSessionCookie(c);
  return c.json({ ok: true });
});

dashboardSessionRoutes.get("/dashboard/me", async (c) => {
  c.header("Cache-Control", "no-store");
  const session = await readDashboardSession(c);
  if (!session?.accountId && !session?.apiKeyId) {
    return c.json({ authenticated: false });
  }

  if (!session.accountId && session.apiKeyId) {
    return c.json({
      authenticated: true,
      mode: "api-key",
      account: {
        id: session.apiKeyId,
        email: "api-key-session@contextkit.local",
        name: "API key session",
        company: "No dashboard account attached",
        defaultEnvironment: "live"
      }
    });
  }

  const accountId = session.accountId;
  if (!accountId) {
    return c.json({ authenticated: false });
  }
  const accounts = new AccountService(c.env ?? {});
  const account = await accounts.get(accountId);
  return c.json({ authenticated: Boolean(account), account, signInOptions: account ? await accounts.googleWorkspaces().methods(account) : undefined });
});

dashboardSessionRoutes.patch("/dashboard/profile", zValidator("json", profileUpdate), async (c) => {
  c.header("Cache-Control", "no-store");
  const session = await readDashboardSession(c);
  if (!session?.accountId || session.apiKeyId) {
    return c.json({ error: { code: "unauthorized", message: "Dashboard account session required.", requestId: c.get("requestId") } }, 401);
  }
  requireDashboardMutationOrigin(c);
  try {
    const account = await new AccountService(c.env ?? {}).updateProfile(session.accountId, c.req.valid("json"));
    if (!account) return c.json({ error: { code: "account_not_found", message: "Account not found.", requestId: c.get("requestId") } }, 404);
    return c.json({ ok: true, account });
  } catch (error) {
    if (error instanceof Error && error.message === "marketplace_gmail_not_verified") {
      return c.json({ error: { code: error.message, message: "Only a verified Gmail address can be shown on the Marketplace.", requestId: c.get("requestId") } }, 422);
    }
    throw error;
  }
});

dashboardSessionRoutes.post("/dashboard/create-key", zValidator("json", createApiKeySchema), async (c) => {
  const session = await readDashboardSession(c);
  if (!session?.accountId) {
    return c.json({ error: { code: "unauthorized", message: "Dashboard session required.", requestId: c.get("requestId") } }, 401);
  }
  const result = await new ApiKeyService(c.env ?? {}).create(c.req.valid("json"), session.accountId);
  return c.json({ key: result.key, apiKey: result.record }, 201);
});

async function reserveLiveRun(c: Context<AppBindings>, surface: LiveSurface) {
  const session = await readDashboardSession(c);
  if (session?.apiKeyId && !session.scopes?.includes("context:write")) {
    return c.json({ error: { code: "insufficient_scope", message: "API key requires context:write." } }, 403);
  }
  if (!session?.accountId && !session?.apiKeyId) {
    return c.json({ error: { code: "unauthorized", message: `Login or API-key session required to run the live ${surface}.`, requestId: c.get("requestId") } }, 401);
  }

  const kv = new AppKV(c.env?.CONTEXTKIT_KV);
  const accountId = session.accountId ?? ("quotaOwnerId" in session ? session.quotaOwnerId : undefined);
  if (!accountId || (session.apiKeyId && !await kv.get(`account:${accountId}`))) {
    return c.json({ error: { code: "quota_account_required", message: "Sign in or use an API key owned by a dashboard account.", requestId: c.get("requestId") } }, 403);
  }
  const { quota, refund } = await reserveLiveQuota(kv, surface, accountId);
  if (!quota.allowed) {
    c.header("Retry-After", String(Math.max(1, Math.ceil((Date.parse(quota.resetAt) - Date.now()) / 1000))));
    return c.json({
      error: {
        code: `${surface}_daily_limit`,
        message: `Daily ${surface} limit reached. The account and its keys share 3 runs, resetting at 00:00 UTC.`,
        requestId: c.get("requestId")
      },
      quota
    }, 429);
  }
  // Keep key-session attribution separate from account privileges and private analytics.
  return { ownerId: session.accountId ?? `api-key:${session.apiKeyId}`, quota, refund };
}

dashboardSessionRoutes.post("/playground/run", zValidator("json", playgroundRunSchema), async (c) => {
  const run = await reserveLiveRun(c, "playground");
  if (run instanceof Response) return run;
  const { quota, ownerId } = run;
  const body = c.req.valid("json");
  const request: ConversationRequest = { messages: sanitizeMessages(body.messages), mode: body.endpoint === "summarize" ? body.mode : undefined };
  const startedAt = Date.now();
  const service = new ContextService({ env: c.env ?? {}, requestId: c.get("requestId") });
  let result;
  try {
    result = await runPlaygroundEndpoint(service, body.endpoint, request);
  } catch (error) {
    await run.refund();
    throw error;
  }
  const output = JSON.stringify(result);
  const inputTokens = estimateTokens(request.messages as ConversationMessage[]);
  const outputTokens = estimateTokens(output);
  const latencyMs = Date.now() - startedAt;

  await new AnalyticsService(c.env ?? {}).recordRequest({
    requestId: c.get("requestId"),
    route: `/playground/${body.endpoint}`,
    latencyMs,
    inputTokens,
    outputTokens,
    ownerId,
    status: "success"
  });

  const payload = {
    endpoint: body.endpoint,
    requestId: c.get("requestId"),
    response: result,
    quota
  };

  if (body.endpoint === "summarize") {
    return c.json(payload);
  }

  return c.json({
    ...payload,
    metrics: {
      inputTokens,
      outputTokens,
      reductionPercent: estimateReduction(inputTokens, outputTokens),
      latencyMs
    }
  });
});

dashboardSessionRoutes.post("/demo/run", zValidator("json", demoRunSchema), async (c) => {
  const run = await reserveLiveRun(c, "demo");
  if (run instanceof Response) return run;
  const { quota, ownerId } = run;

  const request: ConversationRequest = { messages: sanitizeMessages(c.req.valid("json").messages) };
  const startedAt = Date.now();
  const service = new ContextService({ env: c.env ?? {}, requestId: c.get("requestId") });
  const [summary, compression, handoff, profile, memory] = await Promise.all([
    service.summarize({ ...request, mode: "debug" }),
    service.compress(request),
    service.handoff(request),
    service.profile(request),
    service.memoryEnrichment(request)
  ]);

  const inputTokens = estimateTokens(request.messages as ConversationMessage[]);
  const compressedTokens = estimateTokens(compression.compressedContext);
  const outputTokens = estimateTokens(JSON.stringify({ summary, compression, handoff, profile, memory }));
  const latencyMs = Date.now() - startedAt;
  const totalX402CostUsd = Number((endpointPricing.summarize + endpointPricing["compress-context"] + endpointPricing.handoff + endpointPricing["extract-profile"] + endpointPricing["memory-enrichment"]).toFixed(3));

  await new AnalyticsService(c.env ?? {}).recordRequest({
    requestId: c.get("requestId"),
    route: "/demo/full",
    latencyMs,
    inputTokens,
    outputTokens,
    ownerId,
    status: "success"
  });

  return c.json({
    requestId: c.get("requestId"),
    outputs: {
      summary,
      compression,
      handoff,
      profile,
      memory
    },
    metrics: {
      inputTokens,
      compressedTokens,
      outputTokens,
      compressionReductionPercent: estimateReduction(inputTokens, compressedTokens),
      fullOutputReductionPercent: estimateReduction(inputTokens, outputTokens),
      latencyMs,
      totalX402CostUsd
    },
    quota
  });
});

dashboardSessionRoutes.post("/dashboard/session", async (c) => {
  const limited = await authActionRateLimit(c, "api-key-session", 20, 15 * 60);
  if (limited) return limited;

  const body = (await c.req.json().catch(() => ({}))) as { apiKey?: string };
  if (!body.apiKey) {
    return c.json({ error: { code: "missing_api_key", message: "API key is required.", requestId: c.get("requestId") } }, 400);
  }

  const record = await new ApiKeyService(c.env ?? {}).authenticate(body.apiKey);
  if (!record) {
    return c.json({ error: { code: "invalid_api_key", message: "API key is invalid or revoked.", requestId: c.get("requestId") } }, 401);
  }

  const sessionId = createId("sess");
  await new AppKV((c.env ?? {}).CONTEXTKIT_KV).set(`dashboard-session:${sessionId}`, {
    apiKeyId: record.id,
    createdAt: new Date().toISOString()
  }, 60 * 60 * 12);

  setSessionCookie(c, sessionId);
  return c.json({ ok: true, apiKeyId: record.id });
});

dashboardSessionRoutes.get("/dashboard/credits/checkout", async (c) => {
  c.header("Cache-Control", "no-store");
  const session = await readDashboardSession(c);
  if (!session?.accountId || session.apiKeyId) {
    return c.json({ error: { code: "unauthorized", message: "Dashboard session required.", requestId: c.get("requestId") } }, 401);
  }
  return c.json(new CryptoTopUpService(c.env ?? {}).checkoutOptions());
});

dashboardSessionRoutes.post("/dashboard/credits/top-up", zValidator("json", createTopUpInput), (c) => {
  return handleTopUp(c, async (service, ownerId, origin) => {
    const { invoice, authorizationMessage } = await service.createInvoice({ ...c.req.valid("json"), ownerId }, origin);
    return c.json({ invoice: { id: invoice.id }, authorizationMessage });
  });
});

dashboardSessionRoutes.post("/dashboard/credits/authorize", zValidator("json", authorizeTopUpInput), (c) => {
  return handleTopUp(c, async (service, ownerId, origin) => {
    const invoice = await service.authorizeInvoice({ ...c.req.valid("json"), ownerId }, origin);
    if (invoice.status === "paid") throw new Error("invoice_already_paid");
    return c.json({ invoice });
  });
});

dashboardSessionRoutes.post("/dashboard/credits/verify", zValidator("json", verifyTopUpInput), (c) => {
  return handleTopUp(c, async (service, ownerId) => {
    const invoice = await service.verifyInvoice({ ...c.req.valid("json"), ownerId });
    return c.json({ ok: true, invoice });
  });
});

async function handleTopUp(
  c: Context<AppBindings>,
  action: (service: CryptoTopUpService, ownerId: string, origin: string) => Promise<Response>
) {
  c.header("Cache-Control", "no-store");
  const session = await readDashboardSession(c);
  if (!session?.accountId || session.apiKeyId) {
    return c.json({ error: { code: "unauthorized", message: "Dashboard session required.", requestId: c.get("requestId") } }, 401);
  }
  const origin = requireDashboardMutationOrigin(c);
  try {
    return await action(new CryptoTopUpService(c.env ?? {}), session.accountId, origin);
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    const status = topUpErrorStatus(error.message);
    if (!status) throw error;
    return c.json({
      error: {
        code: error.message,
        message: topUpErrorMessage(error.message),
        requestId: c.get("requestId")
      }
    }, status);
  }
}

function topUpErrorStatus(code: string) {
  if (["invalid_transaction_hash", "invalid_topup_amount", "invalid_payer", "invalid_topup_chain"].includes(code)) return 400;
  if (code === "invalid_payer_signature") return 403;
  if (code === "payment_not_verified") return 402;
  if (code === "invoice_not_found") return 404;
  if (["transaction_already_used", "invoice_requires_reconciliation", "invoice_not_authorized", "invoice_already_paid"].includes(code)) return 409;
  if (code === "invoice_expired") return 410;
  if (["rpc_request_failed", "topup_paused", "topup_storage_required", "topup_wallet_not_configured", "topup_token_not_configured"].includes(code)) return 503;
  return null;
}

function topUpErrorMessage(code: string) {
  const messages: Record<string, string> = {
    invalid_transaction_hash: "Transaction hash must be a valid 0x hash.",
    invalid_topup_amount: "Enter a valid credit amount of at least 1 USD.",
    invalid_topup_chain: "Choose Base USDC or Robinhood USDG.",
    invalid_payer: "A valid wallet address is required.",
    invalid_payer_signature: "The connected wallet could not authorize this invoice.",
    invoice_not_found: "Credit invoice was not found for this account.",
    invoice_expired: "This invoice expired. If you already paid, contact support with the transaction hash. Do not pay again.",
    invoice_requires_reconciliation: "This older invoice requires manual review. If you already paid, contact support with the transaction hash. Do not pay again.",
    invoice_not_authorized: "Authorize the paying wallet before sending the token transfer.",
    invoice_already_paid: "This invoice has already been paid.",
    transaction_already_used: "This transaction hash has already been used for a credit top-up.",
    payment_not_verified: "No matching token transfer was found for this invoice.",
    topup_paused: "New credit top-ups are temporarily paused. Do not send funds.",
    topup_storage_required: "Secure credit checkout is temporarily unavailable.",
    topup_wallet_not_configured: "Credit checkout is not configured.",
    topup_token_not_configured: "Credit checkout is not configured.",
    rpc_request_failed: "Chain RPC verification failed. Please try again shortly."
  };
  return messages[code] ?? "Credit top-up verification failed.";
}

async function runPlaygroundEndpoint(service: ContextService, endpoint: string, request: ConversationRequest) {
  if (endpoint === "compress-context") return service.compress(request);
  if (endpoint === "handoff") return service.handoff(request);
  if (endpoint === "extract-profile") {
    return request.mode === "memory-enrichment" ? service.memoryEnrichment(request) : service.profile(request);
  }
  if (endpoint === "memory-enrichment") return service.memoryEnrichment(request);
  return service.summarize(request);
}

async function readDashboardSession(c: Context<AppBindings>) {
  return new AccountService(c.env ?? {}).getSession(readSessionId(c));
}

function readSessionId(c: Context<AppBindings>) {
  const cookie = c.req.header("cookie") ?? "";
  return cookie
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith("ck_session="))
    ?.slice("ck_session=".length);
}

function setSessionCookie(c: Context<AppBindings>, sessionId: string, sameSite: "Lax" | "Strict" = "Strict") {
  const secure = new URL(c.req.url).protocol === "https:" ? "; Secure" : "";
  c.header("Set-Cookie", `ck_session=${sessionId}; HttpOnly${secure}; SameSite=${sameSite}; Path=/; Max-Age=43200`, { append: true });
}

function clearSessionCookie(c: Context<AppBindings>) {
  const secure = new URL(c.req.url).protocol === "https:" ? "; Secure" : "";
  c.header("Set-Cookie", `ck_session=; HttpOnly${secure}; SameSite=Strict; Path=/; Max-Age=0`);
}

async function authActionRateLimit(c: Context<AppBindings>, action: string, limit: number, windowSeconds: number) {
  const ip = c.req.header("cf-connecting-ip") ?? c.req.header("x-forwarded-for") ?? "local";
  const windowId = Math.floor(Date.now() / (windowSeconds * 1000));
  const key = `auth-rate:${action}:${ip}:${windowId}`;
  const count = await new AppKV((c.env ?? {}).CONTEXTKIT_KV).increment(key, windowSeconds);

  if (count <= limit) return null;
  return c.json({
    error: {
      code: "auth_rate_limited",
      message: "Too many authentication attempts. Try again later.",
      requestId: c.get("requestId")
    }
  }, 429);
}
