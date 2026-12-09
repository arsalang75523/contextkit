import { log } from "@/lib/logger";
import { SkillSaleSettlementService } from "@/services/skill-sale-settlement";

let started = false;
export function startSaleSettlementWorker() {
  if (started) return;
  started = true;
  const service = new SkillSaleSettlementService();
  const tick = async () => {
    try { await service.retryDue(); }
    catch { log("warn", "Sale settlement worker could not read the queue"); }
    finally { setTimeout(tick, 30_000).unref(); }
  };
  setTimeout(tick, 5_000).unref();
}
