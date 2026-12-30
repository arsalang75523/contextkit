import { Hono } from "hono";
import { AnalyticsService } from "@/services/analytics-service";
import { LaunchReadinessService } from "@/services/launch-readiness-service";
import type { AppBindings } from "@/types/bindings";
import { nativeX402Catalog } from "@/lib/native-x402-catalog";
import { NativeX402OperationService } from "@/services/native-x402-operation";
import { paymentProvider } from "@/lib/payment-provider";
import { acpRequired } from "@/routes/virtuals-acp";

export const publicRoutes = new Hono<AppBindings>();

publicRoutes.get("/public/native-x402", c => {
  const { origin, enabled } = new NativeX402OperationService(c.env).publicConfiguration();
  c.header("Cache-Control", "no-store");
  const acp = acpRequired(c.env);
  return c.json({ activePaymentProvider: acp ? "virtuals-acp" : paymentProvider(c.env ?? {}), ...nativeX402Catalog(origin, enabled && !acp),
    ...(acp && { newOrders: "/api/virtuals-acp/intents" }) });
});

publicRoutes.get("/public/metrics", async (c) => {
  const analytics = new AnalyticsService(c.env ?? {});
  const [overview, totalRevenue] = await Promise.all([analytics.overview(), analytics.totalRecordedRevenue()]);
  return c.json({
    totalRequests: overview.totalRequests,
    averageTokenReduction: overview.averageTokenReduction,
    webhookDeliveries: overview.webhookDeliveries,
    compressionSavings: overview.savedTokens,
    paymentTotal: overview.paymentTotal,
    totalRevenue
  });
});

publicRoutes.get("/public/endpoint-metrics", async (c) => {
  const endpoints = await new AnalyticsService(c.env ?? {}).endpointStats();
  return c.json({ endpoints });
});

publicRoutes.get("/public/launch-readiness", async (c) => {
  c.header("Cache-Control", "public, max-age=60, stale-while-revalidate=300");
  return c.json(await new LaunchReadinessService(c.env ?? {}).report());
});
