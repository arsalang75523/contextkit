import assert from "node:assert/strict";
import test from "node:test";
import { allocateKitStakingRewards, kitScoreDaySeconds, kitScoreWeight, kitStakingFunding, quoteKitStakingAllowance } from "./kit-staking";

const day = Number(kitScoreDaySeconds);
const alice = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const bob = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

test("KITScore weights time and units equally across equivalent balances", () => {
  const fourteenDays = kitScoreWeight(0, 14 * day, 1_000n, []);
  const sevenDays = kitScoreWeight(0, 7 * day, 2_000n, []);
  assert.equal(fourteenDays, sevenDays);
  assert.equal(sevenDays / kitScoreDaySeconds, 14_000n);
});

test("a late stake and partial exit accrue only while the units are active", () => {
  const weight = kitScoreWeight(2 * day, 7 * day, 0n, [
    { at: 3 * day, activeUnits: 1_000n },
    { at: 5 * day, activeUnits: 400n },
    { at: 6 * day, activeUnits: 0n }
  ]);
  assert.equal(weight / kitScoreDaySeconds, 2_400n);
});

test("checkpoints at the start replace the opening balance without adding time", () => {
  assert.equal(kitScoreWeight(5, 15, 1_000n, [
    { at: 5, activeUnits: 20n }, { at: 5, activeUnits: 10n }
  ]), 100n);
});

test("invalid, mistimed, and unordered checkpoints cannot change score", () => {
  assert.throws(() => kitScoreWeight(0, 10, -1n, []), RangeError);
  assert.throws(() => kitScoreWeight(0, 10, 0n, [{ at: 10, activeUnits: 1n }]), RangeError);
  assert.throws(() => kitScoreWeight(0, 10, 0n, [{ at: 0.5, activeUnits: 1n }]), RangeError);
  assert.throws(() => kitScoreWeight(0, 10, 0n, [
    { at: 5, activeUnits: 1n }, { at: 4, activeUnits: 1n }
  ]), RangeError);
});

test("uses exactly 15 percent of each eligible source without touching burn accounting", () => {
  assert.deepEqual(kitStakingFunding(1_000_000_000n, 2_000_000_000n), {
    trading: 150_000_000n, platform: 300_000_000n, total: 450_000_000n
  });
  assert.deepEqual(kitStakingFunding(1n, 6n), { trading: 0n, platform: 0n, total: 0n });
  assert.throws(() => kitStakingFunding(-1n, 0n), RangeError);
});

test("proportional allocation never exceeds confirmed purchased units", () => {
  const plan = allocateKitStakingRewards(100n, [{ wallet: bob, weight: 2n }, { wallet: alice, weight: 1n }]);
  assert.deepEqual(plan, {
    allocations: [{ wallet: alice, units: 33n }, { wallet: bob, units: 66n }],
    allocatedUnits: 99n,
    unallocatedUnits: 1n
  });
});

test("no purchase or no eligible stake means no allocation", () => {
  assert.deepEqual(allocateKitStakingRewards(10n, [{ wallet: alice, weight: 0n }]), {
    allocations: [], allocatedUnits: 0n, unallocatedUnits: 10n
  });
  assert.deepEqual(allocateKitStakingRewards(0n, [{ wallet: alice, weight: 1n }]), {
    allocations: [], allocatedUnits: 0n, unallocatedUnits: 0n
  });
});

test("invalid addresses and duplicates across case changes are rejected", () => {
  assert.throws(() => allocateKitStakingRewards(100n, [{ wallet: "0x" + "0".repeat(40), weight: 1n }]), RangeError);
  assert.throws(() => allocateKitStakingRewards(100n, [
    { wallet: alice, weight: 1n }, { wallet: "0x" + alice.slice(2).toUpperCase(), weight: 1n }
  ]), RangeError);
});

test("50 cents covers one Compile and four paid Searches or ten paid Searches", () => {
  assert.deepEqual(quoteKitStakingAllowance("skill-compile", 0n), {
    covered: true, costMicros: 290_000n, remainingMicros: 210_000n
  });
  assert.deepEqual(quoteKitStakingAllowance("skill-search", 440_000n), {
    covered: true, costMicros: 50_000n, remainingMicros: 10_000n
  });
  assert.deepEqual(quoteKitStakingAllowance("skill-search", 450_000n), {
    covered: true, costMicros: 50_000n, remainingMicros: 0n
  });
});

test("an exhausted allowance never authorizes a paid fallback", () => {
  assert.deepEqual(quoteKitStakingAllowance("skill-search", 490_000n), {
    covered: false, reason: "allowance-exhausted", costMicros: 50_000n, remainingMicros: 10_000n
  });
});

test("weekly limits depend on the selected tier and never reset used allowance", () => {
  assert.deepEqual(quoteKitStakingAllowance("skill-search", 1_450_000n, "branch"), {
    covered: true, costMicros: 50_000n, remainingMicros: 0n
  });
  assert.deepEqual(quoteKitStakingAllowance("skill-compile", 2_900_000n, "canopy"), {
    covered: false, reason: "allowance-exhausted", costMicros: 290_000n, remainingMicros: 100_000n
  });
  assert.deepEqual(quoteKitStakingAllowance("skill-search", 1_450_000n, "seed"), {
    covered: false, reason: "allowance-exhausted", costMicros: 50_000n, remainingMicros: 0n
  });
});

test("public discovery and purchases do not use the allowance", () => {
  for (const operation of ["public-marketplace", "skill-buy"]) {
    assert.deepEqual(quoteKitStakingAllowance(operation, 0n), {
      covered: false, reason: "ineligible-operation", remainingMicros: 500_000n
    });
  }
});
