import { skillCompilePriceUsd, skillSearchPriceUsd, usdcMicros } from "./pricing";

export const kitStakingRewardPercent = 15;
export const kitStakingUsageTiers = [
  { id: "seed", label: "Seed", weeklyUsd: 0.50 },
  { id: "branch", label: "Branch", weeklyUsd: 1.50 },
  { id: "canopy", label: "Canopy", weeklyUsd: 3.00 }
] as const;
type KitStakingTier = typeof kitStakingUsageTiers[number]["id"];
export const kitScoreDaySeconds = 86_400n;

type StakeCheckpoint = { at: number; activeUnits: bigint };

export function kitScoreWeight(
  start: number,
  end: number,
  openingUnits: bigint,
  checkpoints: readonly StakeCheckpoint[]
) {
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start || openingUnits < 0n) {
    throw new RangeError("Invalid KITScore period or opening balance");
  }

  let at = start;
  let activeUnits = openingUnits;
  let weight = 0n;
  for (const checkpoint of checkpoints) {
    if (!Number.isSafeInteger(checkpoint.at) || checkpoint.at < at || checkpoint.at >= end || checkpoint.activeUnits < 0n) {
      throw new RangeError("Invalid or out-of-order stake checkpoint");
    }
    weight += activeUnits * BigInt(checkpoint.at - at);
    at = checkpoint.at;
    activeUnits = checkpoint.activeUnits;
  }
  return weight + activeUnits * BigInt(end - at);
}

export function kitStakingFunding(tradingFeeUnits: bigint, platformFeeUnits: bigint) {
  if (tradingFeeUnits < 0n || platformFeeUnits < 0n) throw new RangeError("Eligible fees cannot be negative");
  const share = (units: bigint) => units * BigInt(kitStakingRewardPercent) / 100n;
  const trading = share(tradingFeeUnits);
  const platform = share(platformFeeUnits);
  return { trading, platform, total: trading + platform };
}

export function allocateKitStakingRewards(
  purchasedUnits: bigint,
  scores: readonly { wallet: string; weight: bigint }[]
) {
  if (purchasedUnits < 0n) throw new RangeError("Purchased units cannot be negative");
  const weights = new Map<string, bigint>();
  let totalWeight = 0n;
  for (const { wallet, weight } of scores) {
    const address = wallet.toLowerCase();
    if (!/^0x(?!0{40}$)[a-f0-9]{40}$/.test(address) || weights.has(address) || weight < 0n) {
      throw new RangeError("Invalid or duplicate reward recipient");
    }
    weights.set(address, weight);
    totalWeight += weight;
  }

  let allocatedUnits = 0n;
  const allocations: { wallet: string; units: bigint }[] = [];
  if (totalWeight > 0n && purchasedUnits > 0n) {
    for (const [wallet, weight] of [...weights].sort(([a], [b]) => a.localeCompare(b))) {
      const units = purchasedUnits * weight / totalWeight;
      if (units > 0n) {
        allocations.push({ wallet, units });
        allocatedUnits += units;
      }
    }
  }
  return { allocations, allocatedUnits, unallocatedUnits: purchasedUnits - allocatedUnits };
}

export function quoteKitStakingAllowance(
  operation: string,
  usedMicros: bigint,
  tier: KitStakingTier = "seed"
) {
  const plan = kitStakingUsageTiers.find(plan => plan.id === tier);
  if (!plan || usedMicros < 0n) throw new RangeError("Invalid staking allowance");
  const allowanceMicros = BigInt(usdcMicros(plan.weeklyUsd));
  const remainingMicros = usedMicros >= allowanceMicros ? 0n : allowanceMicros - usedMicros;
  const price = operation === "skill-search" ? skillSearchPriceUsd
    : operation === "skill-compile" ? skillCompilePriceUsd : null;
  if (price === null) return { covered: false, reason: "ineligible-operation", remainingMicros } as const;
  const costMicros = BigInt(usdcMicros(price));
  if (costMicros > remainingMicros) return { covered: false, reason: "allowance-exhausted", costMicros, remainingMicros } as const;
  return { covered: true, costMicros, remainingMicros: remainingMicros - costMicros } as const;
}
