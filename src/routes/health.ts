import { Hono } from "hono";
import { hasDatabaseUrl } from "@/db/client";
import { readEnv } from "@/lib/env";
import { computeConfig } from "@/lib/compute-config";
import { paymentProvider } from "@/lib/payment-provider";
import { nativePayoutNetworks } from "@/lib/native-payout-config";
import { NativeX402OperationService } from "@/services/native-x402-operation";
import { AppKV } from "@/storage/app-kv";
import type { AppBindings } from "@/types/bindings";

export const healthRoutes = new Hono<AppBindings>()
  .get("/health", (c) =>
    c.json({
      name: "ContextKit",
      status: "ok",
      time: new Date().toISOString()
    })
  )
  .get("/ready", async (c) => {
    const startedAt = Date.now();
    const env = readEnv(c);
    let storage: { status: "ok" | "error"; latencyMs: number; message?: string };

    try {
      const storageStartedAt = Date.now();
      if (!(c.env ?? {}).CONTEXTKIT_KV && !hasDatabaseUrl()) {
        throw new Error("Persistent storage is not configured.");
      }
      await new AppKV((c.env ?? {}).CONTEXTKIT_KV).get("system:readiness-probe");
      storage = { status: "ok", latencyMs: Date.now() - storageStartedAt };
    } catch {
      storage = {
        status: "error",
        latencyMs: Date.now() - startedAt,
        message: "Persistent storage is unavailable."
      };
    }

    const compute = (() => { try { return computeConfig(c.env); } catch { return null; } })();
    const provider = paymentProvider(c.env ?? {});
    const configuration = {
      compute: Boolean(compute?.apiKey && compute.model && compute.skillModel),
      webhookSigning: Boolean(env.webhookSecret && env.webhookSecret !== "dev-webhook-secret-change-me"),
      paymentProvider: provider !== "unconfigured",
      ...(provider === "native" && {
        nativeCreditStorage: hasDatabaseUrl() && !c.env?.CONTEXTKIT_KV,
        ...((c.env?.CONTEXTKIT_NATIVE_DIRECT_X402_ENABLED ?? process.env.CONTEXTKIT_NATIVE_DIRECT_X402_ENABLED) === "true" &&
          { nativeDirectX402: new NativeX402OperationService(c.env).publicConfiguration().enabled }),
        ...((c.env?.CONTEXTKIT_NATIVE_PAYOUTS_ENABLED ?? process.env.CONTEXTKIT_NATIVE_PAYOUTS_ENABLED) === "true" &&
          { nativePayoutNetworks: nativePayoutNetworks(c.env ?? {}).length > 0 })
      })
    };
    const configurationReady = Object.values(configuration).every(Boolean);
    const ready = storage.status === "ok";

    return c.json(
      {
        name: "ContextKit",
        status: ready && configurationReady ? "ready" : ready ? "degraded" : "unavailable",
        checks: {
          storage,
          configuration,
          computeProvider: compute?.provider ?? "unconfigured",
          paymentProvider: provider
        },
        latencyMs: Date.now() - startedAt,
        time: new Date().toISOString()
      },
      ready ? 200 : 503
    );
  });
