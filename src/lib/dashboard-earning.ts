export const earningCategories = ["requests", "core", "created", "published", "bought", "sold"] as const;
export type EarningCategory = typeof earningCategories[number];

export type DashboardEarning = {
  ownerId: string;
  spentUsd: number;
  totalPoints: number;
  sellerRevenueUsd: number;
  activity: Record<EarningCategory, { count: number; spentUsd: number; points: number }>;
};
