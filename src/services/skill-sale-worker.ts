import { log } from "@/lib/logger";
import { AgentCreditTopUpService } from "@/services/agent-credit-topup-service";
import { NativeCreditTopUpService } from "@/services/native-credit-topup-service";
import { NativeX402OperationService } from "@/services/native-x402-operation";
import { SkillSaleSettlementService } from "@/services/skill-sale-settlement";

let started = false;
export function startSaleSettlementWorker() {
  if (started) return;
  started = true;
  const service = new SkillSaleSettlementService();
  const agentTopUps = new AgentCreditTopUpService();
  const nativeTopUps = new NativeCreditTopUpService();
  const nativeOperations = new NativeX402OperationService();
  const tick = async () => {
    try {
      const [sale, topUp, nativeTopUp, nativeOperation] = await Promise.allSettled([service.retryDue(), agentTopUps.retryDue(), nativeTopUps.retryDue(), nativeOperations.retryDue()]);
      if (sale.status === "rejected") log("warn", "Sale settlement worker could not process the queue");
      if (topUp.status === "rejected") log("warn", "Agent top-up settlement worker could not process the queue");
      if (nativeTopUp.status === "rejected") log("warn", "Native top-up settlement worker could not process the queue");
      if (nativeOperation.status === "rejected") log("warn", "Native x402 operation worker could not process the queue");
    }
    finally { setTimeout(tick, 30_000).unref(); }
  };
  setTimeout(tick, 5_000).unref();
}
