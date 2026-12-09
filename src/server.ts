import { serve } from "@hono/node-server";
import { app } from "@/app-api";
import { startSaleSettlementWorker } from "@/services/skill-sale-worker";
import { startSellerPayoutWorker } from "@/services/seller-payout-worker";

const port = Number(process.env.PORT ?? 8787);
startSellerPayoutWorker();
if (process.env.CONTEXTKIT_SETTLEMENT_WORKER_ENABLED === "true") startSaleSettlementWorker();

serve({ fetch: app.fetch, port }, (info) => {
  console.log(`ContextKit API listening on http://localhost:${info.port}`);
});
