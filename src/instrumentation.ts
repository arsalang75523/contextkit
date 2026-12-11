export async function register() {
  if(process.env.NEXT_RUNTIME==="nodejs" && process.env.CONTEXTKIT_BUILDER_WORKER_ENABLED==="true") {
    const { startBuilderWorker }=await import("./services/builder-worker");
    startBuilderWorker();
  }
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.CONTEXTKIT_AUTO_PAYOUTS_ENABLED === "true") {
    const { startSellerPayoutWorker } = await import("./services/seller-payout-worker");
    startSellerPayoutWorker();
  }
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.CONTEXTKIT_SETTLEMENT_WORKER_ENABLED === "true") {
    const { startSaleSettlementWorker } = await import("./services/skill-sale-worker");
    startSaleSettlementWorker();
  }
}
