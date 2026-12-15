import { log } from "@/lib/logger";
import { AgentCreditTopUpService } from "@/services/agent-credit-topup-service";
import { SkillSaleSettlementService } from "@/services/skill-sale-settlement";

let started = false;
export function startSaleSettlementWorker() {
  if (started) return;
  started = true;
  const service = new SkillSaleSettlementService();
  const agentTopUps = new AgentCreditTopUpService();
  const tick = async () => {
    try {
      const [sale, topUp] = await Promise.allSettled([service.retryDue(), agentTopUps.retryDue()]);
      if (sale.status === "rejected") log("warn", "Sale settlement worker could not process the queue");
      if (topUp.status === "rejected") log("warn", "Agent top-up settlement worker could not process the queue");
    }
    finally { setTimeout(tick, 30_000).unref(); }
  };
  setTimeout(tick, 5_000).unref();
}
