import { Hono } from "hono";
import type { Context } from "hono";
import { AnalyticsService } from "@/services/analytics-service";
import { PaymentService } from "@/services/payment-service";
import { AccountService } from "@/services/account-service";
import { ApiKeyService } from "@/services/api-key-service";
import type { AppBindings } from "@/types/bindings";

export const analyticsRoutes = new Hono<AppBindings>();

analyticsRoutes.use("/analytics/*", async (c, next) => {
  const session = await readDashboardSession(c);
  if (session?.accountId) {
    await next();
    return;
  }

  const authorization = c.req.header("authorization") ?? "";
  const [scheme, token] = authorization.split(" ");
  if (scheme !== "Bearer" || !token) {
    return c.json({ error: { code: "unauthorized", message: "Dashboard session or Authorization: Bearer <api_key> is required.", requestId: c.get("requestId") } }, 401);
  }

  const record = await new ApiKeyService(c.env ?? {}).authenticate(token);
  if (!record) {
    return c.json({ error: { code: "invalid_api_key", message: "API key is invalid or revoked.", requestId: c.get("requestId") } }, 401);
  }
  if (!record.scopes.includes("analytics:read")) {
    return c.json({ error: { code: "insufficient_scope", message: "API key requires analytics:read.", requestId: c.get("requestId") } }, 403);
  }
  c.set("apiKey", {
    id: record.id,
    hash: record.hash,
    environment: record.environment,
    scopes: record.scopes,
    name: record.name,
    ownerId: record.ownerId
  });
  await next();
});

analyticsRoutes.get("/analytics/overview", async (c) => {
  const ownerId = await resolveOwnerId(c);
  return c.json(await new AnalyticsService(c.env ?? {}).overviewForOwner(ownerId));
});

analyticsRoutes.get("/analytics/tokens", async (c) => {
  const ownerId = await resolveOwnerId(c);
  const overview = await new AnalyticsService(c.env ?? {}).overviewForOwner(ownerId);
  return c.json({
    inputTokens: overview.totalInputTokens,
    outputTokens: overview.totalOutputTokens,
    savedTokens: overview.savedTokens,
    averageTokenReduction: overview.averageTokenReduction
  });
});

analyticsRoutes.get("/analytics/payments", async (c) => {
  const ownerId = await resolveOwnerId(c);
  const overview = await new AnalyticsService(c.env ?? {}).overviewForOwner(ownerId);
  const session = await readDashboardSession(c);
  const apiKey = c.get("apiKey");
  const accountId = session?.accountId ?? apiKey?.ownerId;
  const keys = accountId ? await new ApiKeyService(c.env ?? {}).list(accountId) : [];
  const keyIds = new Set(accountId ? keys.map((key) => key.id) : apiKey ? [apiKey.id] : []);
  const payments = (await new PaymentService(c.env ?? {}).listPayments()).filter((payment) =>
    Boolean(ownerId && (payment.ownerId === ownerId || (!payment.ownerId && keyIds.has(String(payment.apiKeyId)))))
  );
  return c.json({
    summary: {
      paymentTotal: overview.paymentTotal,
      paymentCount: payments.length,
      note: "ContextKit tracks Bankr-hosted x402 payments forwarded through the v2 wrapper. Earlier Bankr earnings remain visible in Bankr x402 list."
    },
    payments
  });
});

analyticsRoutes.get("/analytics/usage", async (c) => {
  const service = new AnalyticsService(c.env ?? {});
  const ownerId = await resolveOwnerId(c);
  return c.json({
    endpoints: await service.endpointUsageForOwner(ownerId),
    requests: await service.requestsForOwner(ownerId)
  });
});

async function resolveOwnerId(c: Context<AppBindings>) {
  const session = await readDashboardSession(c);
  const apiKey = c.get("apiKey");
  return session?.accountId ?? apiKey?.ownerId ?? (apiKey ? `api-key:${apiKey.id}` : undefined);
}

async function readDashboardSession(c: Context<AppBindings>) {
  const cookie = c.req.header("cookie") ?? "";
  const sessionId = cookie
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith("ck_session="))
    ?.slice("ck_session=".length);
  return new AccountService(c.env ?? {}).getSession(sessionId);
}
