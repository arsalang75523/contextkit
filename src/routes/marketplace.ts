import { Hono } from "hono";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { SocialAuthService, SocialAuthError } from "@/services/social-auth-service";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import { SkillSaleSettlementService } from "@/services/skill-sale-settlement";
import { AccountService } from "@/services/account-service";
import { ExperienceService, type MarketplaceSort } from "@/services/experience-service";
import { EarningService } from "@/services/earning-service";
import { requireAdmin } from "@/middleware/auth";
import { SellerPayoutService } from "@/services/seller-payout-service";
import { nativePayoutNetworks } from "@/lib/native-payout-config";
import {
  payoutAdminActionSchema,
  payoutRequestSchema,
  payoutWalletChallengeSchema,
  payoutWalletVerifySchema,
  sellerBetaAccessSchema,
  skillLifecycleSchema,
  skillModerationSchema,
  skillReviewSchema
} from "@/types/api";
import type { AppBindings } from "@/types/bindings";

const skillIdPattern = /^exp_[a-f0-9]{24}$/;
const marketplaceSorts = new Set<MarketplaceSort>(["trending", "latest", "rating", "installs"]);

export const marketplaceRoutes = new Hono<AppBindings>();

marketplaceRoutes.get("/public/marketplace", async (c) => {
  const sortInput = c.req.query("sort") as MarketplaceSort | undefined;
  const sort = sortInput && marketplaceSorts.has(sortInput) ? sortInput : "trending";
  const limitInput = Number(c.req.query("limit") ?? 24);
  const result = await new ExperienceService(c.env ?? {}).marketplace({
    query: c.req.query("q"),
    category: c.req.query("category"),
    sort,
    featured: c.req.query("featured") === "true",
    limit: Number.isFinite(limitInput) ? limitInput : 24
  });
  c.header("Cache-Control", "no-store");
  return c.json(result);
});

marketplaceRoutes.get("/public/skills/:skillId", async (c) => {
  const skillId = c.req.param("skillId");
  if (!skillIdPattern.test(skillId)) return notFound(c);
  const listing = await new ExperienceService(c.env ?? {}).publicListing(skillId);
  if (!listing) return notFound(c);
  c.header("Cache-Control", "no-store");
  return c.json({ listing });
});

marketplaceRoutes.get("/public/skills/:skillId/reviews", async (c) => {
  const skillId = c.req.param("skillId");
  if (!skillIdPattern.test(skillId)) return notFound(c);
  const limitInput = Number(c.req.query("limit") ?? 20);
  const reviews = await new ExperienceService(c.env ?? {}).publicReviews(
    skillId,
    Number.isFinite(limitInput) ? limitInput : 20
  );
  if (!reviews) return notFound(c);
  c.header("Cache-Control", "no-store");
  return c.json({ reviews, count: reviews.length });
});

marketplaceRoutes.get("/dashboard/earning", async (c) => {
  c.header("Cache-Control", "private, no-store");
  const session = await dashboardAccount(c);
  if (!session) return unauthorized(c);
  return c.json(await new EarningService(c.env ?? {}).report(session.account.id));
});

marketplaceRoutes.get("/dashboard/skills", async (c) => {
  const session = await dashboardAccount(c);
  if (!session) return unauthorized(c);
  return c.json(await new ExperienceService(c.env ?? {}).sellerDashboard(session.account.id));
});

marketplaceRoutes.get("/dashboard/skills/library", async (c) => {
  c.header("Cache-Control", "private, no-store");
  const session = await dashboardAccount(c);
  if (!session) return unauthorized(c);
  return c.json(await new ExperienceService(c.env ?? {}).buyerLibrary(session.account.id));
});

marketplaceRoutes.get("/dashboard/skills/library/:listingId/download", async (c) => {
  c.header("Cache-Control", "private, no-store");
  const session = await dashboardAccount(c);
  if (!session) return unauthorized(c);
  const listingId = c.req.param("listingId");
  if (!skillIdPattern.test(listingId)) return notFound(c);
  try {
    const { installBundle, skill } = await new ExperienceService(c.env ?? {}).access({ listingId }, session.account.id);
    const base = `${skill.name}-${skill.version}`.replace(/[^a-z0-9.-]/gi, "-");
    if (installBundle.format === "contextkit-skill-repository/v1") {
      c.header("Content-Disposition", `attachment; filename="${base}.bundle.json"`);
      return c.json(installBundle);
    }
    c.header("Content-Disposition", `attachment; filename="${base}.SKILL.md"`);
    return c.text(installBundle.skillMarkdown ?? "");
  } catch (error) {
    if (error instanceof Error && ["purchase_not_found", "skill_version_not_found"].includes(error.message)) return notFound(c);
    if (error instanceof Error && error.message === "skill_bundle_not_found") {
      throw new HTTPException(503, { message: "The purchased skill bundle is temporarily unavailable." });
    }
    throw error;
  }
});

marketplaceRoutes.post(
  "/dashboard/skills/:skillId/lifecycle",
  zValidator("json", skillLifecycleSchema),
  async (c) => {
    const skillId = c.req.param("skillId");
    if (!skillIdPattern.test(skillId)) return notFound(c);
    const session = await dashboardAccount(c);
    if (!session) return unauthorized(c);

    try {
      return c.json(await new ExperienceService(c.env ?? {}).updateListing(
        skillId,
        session.account.id,
        c.req.valid("json").action
      ));
    } catch (error) {
      return listingActionError(c, error);
    }
  }
);

marketplaceRoutes.post(
  "/dashboard/payout/wallet/challenge",
  zValidator("json", payoutWalletChallengeSchema),
  async (c) => {
    const session = await payoutAccount(c);
    if (!session) return unauthorized(c);
    try {
      return c.json(await new SellerPayoutService(c.env ?? {}).createWalletChallenge(
        session.account.id,
        c.req.valid("json").address
      ));
    } catch (error) {
      return payoutError(c, error);
    }
  }
);

marketplaceRoutes.post(
  "/dashboard/payout/wallet/verify",
  zValidator("json", payoutWalletVerifySchema),
  async (c) => {
    const session = await payoutAccount(c);
    if (!session) return unauthorized(c);
    const body = c.req.valid("json");
    try {
      return c.json({
        wallet: await new SellerPayoutService(c.env ?? {}).verifyWallet(
          session.account.id,
          body.address,
          body.signature
        )
      });
    } catch (error) {
      return payoutError(c, error);
    }
  }
);

marketplaceRoutes.post(
  "/dashboard/payout/request",
  zValidator("json", payoutRequestSchema),
  async (c) => {
    const session = await payoutAccount(c);
    if (!session) return unauthorized(c);
    const { amountUsd, expectedDestination, claimId, chain } = c.req.valid("json");
    try {
      return c.json({
        payout: await new SellerPayoutService(c.env ?? {}).request(
          session.account.id,
          amountUsd,
          expectedDestination,
          claimId,
          chain
        )
      }, 201);
    } catch (error) {
      return payoutError(c, error);
    }
  }
);

marketplaceRoutes.get("/admin/payouts", requireAdmin(), async (c) =>
  c.json({ payouts: await new SellerPayoutService(c.env ?? {}).adminList() })
);

marketplaceRoutes.get("/admin/payouts/preflight", requireAdmin(), async c => {
  c.header("Cache-Control", "no-store");
  const networks = nativePayoutNetworks(c.env ?? {});
  const ready = networks.length > 0;
  return c.json({ ready, mode: "manual", networks, reason: ready ? "configured" : "treasury_addresses_required" }, ready ? 200 : 503);
});

marketplaceRoutes.get("/admin/skills/purchases/:purchaseId/settlement", requireAdmin(), async (c) => {
  c.header("Cache-Control", "no-store");
  const purchaseId = c.req.param("purchaseId");
  if (!/^buy_[a-f0-9]{24}$/.test(purchaseId)) return c.json({ error: { code: "sale_not_found" } }, 404);
  try {
    return c.json(await new SkillSaleSettlementService(c.env ?? {}).status(purchaseId));
  } catch (error) {
    if (error instanceof Error && error.message === "sale_not_found") {
      return c.json({ error: { code: error.message, requestId: c.get("requestId") } }, 404);
    }
    throw error;
  }
});

marketplaceRoutes.post(
  "/admin/skills/purchases/:purchaseId/reconcile",
  requireAdmin(),
  zValidator("json", z.object({ confirmOriginalDebit: z.boolean().optional() })),
  async (c) => {
    c.header("Cache-Control", "no-store");
    const purchaseId = c.req.param("purchaseId");
    if (!/^buy_[a-f0-9]{24}$/.test(purchaseId)) return c.json({ error: { code: "sale_not_found" } }, 404);
    try {
      return c.json(await new SkillSaleSettlementService(c.env ?? {}).reconcile(purchaseId, c.req.valid("json").confirmOriginalDebit));
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const status = code === "sale_not_found" ? 404 : code === "sale_settlement_not_configured" ? 503 :
        ["receipt_evidence_missing", "checkout_response_unobserved", "checkout_debit_not_verified"].includes(code) ? 409 : null;
      if (!status) throw error;
      return c.json({ error: { code, requestId: c.get("requestId") } }, status);
    }
  }
);

marketplaceRoutes.post(
  "/admin/skills/purchases/:purchaseId/settle",
  requireAdmin(),
  zValidator("json", z.object({ txHash: z.string().regex(/^0x[a-f0-9]{64}$/i) })),
  async (c) => {
    const purchaseId = c.req.param("purchaseId");
    if (!/^buy_[a-f0-9]{24}$/.test(purchaseId)) return c.json({ error: { code: "sale_not_found" } }, 404);
    try {
      const sale = await new SkillSaleSettlementService(c.env ?? {}).confirm(purchaseId, c.req.valid("json").txHash);
      return c.json({ purchaseId, sellerAmountUsd: sale.sellerAmountUsd, settledTxHash: sale.settledTxHash });
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const status = code === "sale_not_found" ? 404 :
        ["sale_already_settled", "sale_transaction_already_used", "checkout_debit_not_verified"].includes(code) ? 409 :
        code === "sale_transaction_not_verified" ? 422 : code === "sale_settlement_not_configured" ||
        code === "sale_settlement_storage_required" || code === "rpc_request_failed" ? 503 : null;
      if (!status) throw error;
      return c.json({ error: { code, requestId: c.get("requestId") } }, status);
    }
  }
);

marketplaceRoutes.post(
  "/admin/marketplace/beta-sellers",
  requireAdmin(),
  zValidator("json", sellerBetaAccessSchema),
  async (c) => {
    const body = c.req.valid("json");
    return c.json(await new ExperienceService(c.env ?? {}).setSellerBetaAccess(
      body.ownerId,
      body.allowed
    ));
  }
);

marketplaceRoutes.post(
  "/admin/payouts/:payoutId",
  requireAdmin(),
  zValidator("json", payoutAdminActionSchema),
  async (c) => {
    const payoutId = c.req.param("payoutId");
    const body = c.req.valid("json");
    const service = new SellerPayoutService(c.env ?? {});
    try {
      const payout = body.action === "approve"
        ? await service.approve(payoutId, body.note)
        : body.action === "reject"
          ? await service.reject(payoutId, body.note ?? "")
          : await service.markPaid(payoutId, body.txHash ?? "");
      return c.json({ payout });
    } catch (error) {
      return payoutError(c, error);
    }
  }
);

marketplaceRoutes.post(
  "/admin/skills/:skillId/moderation",
  requireAdmin(),
  zValidator("json", skillModerationSchema),
  async (c) => {
    const skillId = c.req.param("skillId");
    if (!skillIdPattern.test(skillId)) return notFound(c);
    const body = c.req.valid("json");
    try {
      return c.json(await new ExperienceService(c.env ?? {}).moderate(
        skillId,
        body.action,
        "admin",
        body.reason
      ));
    } catch (error) {
      return listingActionError(c, error);
    }
  }
);

marketplaceRoutes.post(
  "/dashboard/skills/:skillId/reviews",
  zValidator("json", skillReviewSchema),
  async (c) => {
    const skillId = c.req.param("skillId");
    if (!skillIdPattern.test(skillId)) return notFound(c);
    const session = await dashboardAccount(c);
    if (!session) return unauthorized(c);

    try {
      const result = await new ExperienceService(c.env ?? {}).review(
        skillId,
        c.req.valid("json"),
        { ownerId: session.account.id, name: session.account.name }
      );
      return c.json(result, 201);
    } catch (error) {
      if (error instanceof Error && error.message === "experience_not_found") return notFound(c);
      if (error instanceof Error && error.message === "review_own_skill") {
        return c.json({
          error: {
            code: "review_own_skill",
            message: "Sellers cannot review their own skill.",
            requestId: c.get("requestId")
          }
        }, 403);
      }
      if (error instanceof Error && error.message === "review_too_short") {
        return c.json({
          error: {
            code: "review_too_short",
            message: "Write a concrete review with at least three meaningful words.",
            requestId: c.get("requestId")
          }
        }, 422);
      }
      throw error;
    }
  }
);

async function dashboardAccount(c: Context<AppBindings>) {
  const sessionId = (c.req.header("cookie") ?? "")
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith("ck_session="))
    ?.slice("ck_session=".length);
  const accounts = new AccountService(c.env ?? {});
  const session = await accounts.getSession(sessionId);
  if (!session?.accountId) return null;
  const account = await accounts.get(session.accountId);
  return account ? { session, account } : null;
}

async function payoutAccount(c: Context<AppBindings>) {
  c.header("Cache-Control", "no-store");
  const session = await dashboardAccount(c);
  if (!session || session.session.apiKeyId) return null;
  try {
    const origin = new SocialAuthService(c.env ?? {}).origin(c.req.url, c.req.header("host"));
    if (origin !== c.req.header("origin") || c.req.header("sec-fetch-site") === "cross-site") {
      throw new HTTPException(403, { message: "Same-origin dashboard session required." });
    }
  } catch (e) {
    if (e instanceof SocialAuthError) throw new HTTPException(e.status, { message: "Dashboard origin unavailable." });
    throw e;
  }
  return session;
}

function notFound(c: Context<AppBindings>) {
  return c.json({
    error: {
      code: "skill_not_found",
      message: "The public verified skill was not found.",
      requestId: c.get("requestId")
    }
  }, 404);
}

function unauthorized(c: Context<AppBindings>) {
  return c.json({
    error: {
      code: "unauthorized",
      message: "Dashboard login is required.",
      requestId: c.get("requestId")
    }
  }, 401);
}

function listingActionError(c: Context<AppBindings>, error: unknown) {
  if (!(error instanceof Error)) throw error;
  if (error.message === "experience_not_found") return notFound(c);
  if (error.message === "experience_forbidden") {
    return c.json({
      error: {
        code: "experience_forbidden",
        message: "You can only manage your own skill listings.",
        requestId: c.get("requestId")
      }
    }, 403);
  }
  if (error.message === "skill_suspended") {
    return c.json({
      error: {
        code: "skill_suspended",
        message: "This listing is suspended and requires an administrator review.",
        requestId: c.get("requestId")
      }
    }, 409);
  }
  if (error.message === "skill_archived") {
    return c.json({
      error: {
        code: "skill_archived",
        message: "Archived listings cannot be restored. Publish a new semantic version instead.",
        requestId: c.get("requestId")
      }
    }, 409);
  }
  if (error.message === "seller_beta_access_required") {
    return c.json({
      error: {
        code: "seller_beta_access_required",
        message: "Marketplace closed beta is active. This seller needs an administrator invite before relisting.",
        requestId: c.get("requestId")
      }
    }, 403);
  }
  if (error.message === "skill_review_first_publish_required") {
    return c.json({
      error: {
        code: error.message,
        message: "An unpublished draft must pass Public Skill Review and be published before it can be relisted.",
        requestId: c.get("requestId")
      }
    }, 409);
  }
  if (error.message === "skill_first_publish_required") {
    return c.json({ error: { code: error.message, message: "A private draft must be published through the agent's publishing workflow first. Relist is for previously released versions only.", requestId: c.get("requestId") } }, 409);
  }
  throw error;
}

function payoutError(c: Context<AppBindings>, error: unknown) {
  if (!(error instanceof Error)) throw error;
  const errors: Record<string, { status: 400 | 404 | 409 | 422 | 503; message: string }> = {
    payout_confirmation_required: { status: 422, message: "Confirm the amount and verified receiver with a unique claimId." },
    payout_invalid_amount: { status: 422, message: "Use a positive USDC amount with up to six decimal places." },
    payout_over_limit: { status: 422, message: "Amount exceeds the automatic per-claim limit." },
    payout_not_configured: { status: 503, message: "Automatic payouts are unavailable. No claim was dispatched." },
    payout_network_unavailable: { status: 503, message: "The selected payout network or its treasury is unavailable. No transfer was dispatched." },
    atomic_storage_required: { status: 503, message: "Durable payout storage is unavailable." },
    invalid_wallet_address: { status: 422, message: "Enter a valid EVM payout wallet address." },
    wallet_challenge_not_found: { status: 404, message: "Wallet verification challenge was not found. Create a new challenge." },
    wallet_challenge_expired: { status: 409, message: "Wallet verification challenge expired. Create and sign a new challenge." },
    wallet_signature_invalid: { status: 422, message: "The wallet signature could not be verified." },
    payout_wallet_required: { status: 422, message: "Verify an EVM payout wallet before requesting settlement." },
    payout_wallet_changed: { status: 409, message: "The payout wallet changed. Refresh and confirm the current receiver." },
    payout_insufficient_balance: { status: 422, message: "Requested payout exceeds the available seller balance." },
    payout_request_in_progress: { status: 409, message: "A recent claim is already reserved. Check your payout history." },
    payout_not_found: { status: 404, message: "Payout request was not found." },
    payout_not_approved: { status: 409, message: "Approve the payout before recording settlement." },
    payout_status_conflict: { status: 409, message: "Payout status no longer allows this action." },
    invalid_transaction_hash: { status: 422, message: "Enter a valid Base transaction hash." },
    transaction_already_used: { status: 409, message: "That transaction was already assigned to a payout." },
    payout_transaction_not_verified: { status: 422, message: "No matching confirmed transfer was found on the payout's selected network." },
    rpc_request_failed: { status: 400, message: "Base RPC verification failed. Retry after RPC service recovers." }
  };
  const mapped = errors[error.message];
  if (!mapped) throw error;
  return c.json({
    error: {
      code: error.message,
      message: mapped.message,
      requestId: c.get("requestId")
    }
  }, mapped.status);
}
