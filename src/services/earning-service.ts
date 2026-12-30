import { CreditService } from "@/services/credit-service";
import { ExperienceService } from "@/services/experience-service";
import { earningCategories, type DashboardEarning, type EarningCategory } from "@/lib/dashboard-earning";
import { AppKV } from "@/storage/app-kv";
import type { AppBindings } from "@/types/bindings";

type SpendCategory = Exclude<EarningCategory, "sold">;
const coreRoutes = new Set(["core", "contextkit-core", "summarize", "compress-context", "compress", "handoff",
  "extract-profile", "profile", "memory-enrichment"]);
type PaymentRecord = {
  paymentId?: string;
  requestId?: string;
  route?: string;
  amountUsd?: number;
  verification?: string;
  provider?: string;
};

export class EarningService {
  constructor(private readonly env: AppBindings["Bindings"] = {}) {}

  async report(ownerId: string): Promise<DashboardEarning> {
    const kv = new AppKV(this.env.CONTEXTKIT_KV);
    const [requests, { events }, marketplace, payments] = await Promise.all([
      kv.getMany<{ requestId?: string; route?: string }>("request:", { ownerId }),
      new CreditService(this.env).summary(ownerId),
      new ExperienceService(this.env).earningActivity(ownerId),
      kv.getMany<PaymentRecord>("payment:", { ownerId })
    ]);
    const amounts: Record<EarningCategory, number> = { requests: 0, core: 0, created: 0, published: 0, bought: 0, sold: 0 };
    const debitCategories = new Map<string, Set<SpendCategory>>();
    for (const event of events) {
      if (event.type !== "debit" || !(event.amountUsd < 0)) continue;
      const category = spendCategory(event.route);
      amounts[category] += micros(-event.amountUsd);
      if (event.requestId) {
        const categories = debitCategories.get(event.requestId) ?? new Set<SpendCategory>();
        categories.add(category);
        debitCategories.set(event.requestId, categories);
      }
    }

    for (const event of events) {
      if (event.type !== "refund" || !(event.amountUsd > 0)) continue;
      const original = event.requestId ? debitCategories.get(event.requestId) : undefined;
      const category = original?.size === 1 ? [...original][0] : spendCategory(event.route);
      amounts[category] -= micros(event.amountUsd);
    }

    const seenPayments = new Set<string>();
    for (const payment of payments) {
      // Native x402 for signed-in accounts funds credits; the subsequent debit is the spend.
      if (payment.verification !== "verified" || payment.provider === "native-x402" ||
          !payment.paymentId || seenPayments.has(payment.paymentId) ||
          (payment.requestId && debitCategories.has(payment.requestId))) continue;
      seenPayments.add(payment.paymentId);
      amounts[spendCategory(payment.route)] += micros(payment.amountUsd);
    }

    // Keep an unattributed historical refund from making total spend look higher.
    const spent = Math.max(0, Object.values(amounts).reduce((total, amount) => total + amount, 0));
    let remainingRefund = Object.values(amounts).reduce((total, amount) => total + Math.max(0, -amount), 0);
    const requestIds = new Set<string>();
    const coreRequestIds = new Set<string>();
    for (const { requestId, route } of requests) {
      if (!requestId) continue;
      requestIds.add(requestId);
      if (spendCategory(route) === "core") coreRequestIds.add(requestId);
    }
    const counts = { ...marketplace, requests: requestIds.size, core: coreRequestIds.size };
    const activity = Object.fromEntries(earningCategories.map(category => {
      const positive = Math.max(0, amounts[category]);
      const appliedRefund = Math.min(positive, remainingRefund);
      remainingRefund -= appliedRefund;
      return [category, { count: counts[category], spentUsd: (positive - appliedRefund) / 1e6, points: (positive - appliedRefund) / 1e4 }];
    })) as DashboardEarning["activity"];
    return { ownerId, spentUsd: spent / 1e6, totalPoints: spent / 1e4, sellerRevenueUsd: marketplace.sellerRevenueUsd, activity };
  }
}

function micros(value?: number) {
  const units = Math.round((value ?? 0) * 1e6);
  return Number.isSafeInteger(units) && units > 0 ? units : 0;
}

function spendCategory(route?: string): SpendCategory {
  const normalized = (route ?? "").replace(/^\/?(?:api\/)?(?:(?:x402|internal)\/)?/, "").replace(/\/+$/, "");
  if (coreRoutes.has(normalized)) return "core";
  if (["skills/compile", "skill-compile", "experience/consider"].includes(normalized)) return "created";
  if (["skills/publish", "skills/push", "experience/publish", "experience/save", "experience-save", "experience-publish"].includes(normalized)) return "published";
  if (["skills/buy", "skills/clone", "experience/buy", "experience-buy"].includes(normalized)) return "bought";
  return "requests";
}
