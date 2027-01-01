import { BranchFans } from "./kit-trace";
import { branchFan, curve, point, step, texture, type Branch, type Point } from "./kit-tree-geometry";
import styles from "./kit.module.css";

type Cubic = readonly [Point, Point, Point, Point];
type Bough = readonly [position: number, first: Point, second: Point, tip: Point, fork: number];
type Habit = { positions: readonly number[]; separation: number; bias: number; reach: number; alternating: boolean };
type Panel = { trunk: Cubic; boughs: readonly Bough[]; habit: Habit };
const crownCenter: Point = [399, 119];
const crownRadius = 27;

const panels = {
  burn: {
    trunk: [[416, 10], [406, 91], [302, 143], [302, 220]],
    habit: { positions: [0.28, 0.54, 0.79, 0.93], separation: 0.57, bias: -0.3, reach: 1.2, alternating: true },
    boughs: [
      [0.20, [368, 52], [365, 29], [335, 9], -1],
      [0.37, [392, 89], [439, 64], [460, 24], 1],
      [0.53, [305, 115], [259, 89], [249, 48], 1],
      [0.72, [341, 163], [399, 147], [426, 108], 1]
    ]
  },
  trading: {
    trunk: [[302, 0], [302, 69], [385, 128], [385, 220]],
    habit: { positions: [0.32, 0.49, 0.61, 0.79, 0.96], separation: 0.72, bias: 0.05, reach: 1.27, alternating: true },
    boughs: [
      [0.21, [298, 52], [260, 38], [232, 52], 1],
      [0.37, [348, 73], [382, 36], [455, 43], 1],
      [0.58, [303, 146], [236, 116], [190, 137], -1],
      [0.78, [403, 172], [433, 124], [481, 133], -1],
      [0.91, [371, 198], [334, 169], [302, 175], 1]
    ]
  },
  revenue: {
    trunk: [[385, 0], [385, 95], [309, 128], [309, 220]],
    habit: { positions: [0.43, 0.62, 0.79, 0.91], separation: 0.44, bias: 0.55, reach: 1.05, alternating: false },
    boughs: [
      [0.18, [415, 34], [457, 30], [467, 116], 1],
      [0.34, [331, 65], [284, 55], [265, 139], -1],
      [0.51, [390, 119], [430, 112], [426, 193], 1],
      [0.64, [298, 132], [250, 107], [219, 178], -1],
      [0.81, [296, 162], [271, 178], [264, 212], -1]
    ]
  },
  report: {
    trunk: [[309, 0], [309, 79], [353, 139], [353, 220]],
    habit: { positions: [0.51, 0.77, 0.96], separation: 0.55, bias: -0.08, reach: 0.77, alternating: true },
    boughs: [
      [0.25, [309, 70], [266, 77], [225, 87], -1],
      [0.49, [363, 113], [427, 87], [468, 96], 1],
      [0.7, [328, 161], [269, 163], [224, 191], 1],
      [0.84, [386, 186], [431, 165], [454, 181], -1]
    ]
  },
  staking: {
    trunk: [[353, 0], [353, 63], [315, 126], [crownCenter[0] - crownRadius, crownCenter[1]]],
    habit: { positions: [0.30, 0.51, 0.67, 0.82, 0.96], separation: 0.68, bias: 0.14, reach: 1.12, alternating: true },
    boughs: [
      [0.30, [333, 56], [283, 34], [239, 58], 1],
      [0.46, [324, 98], [285, 121], [249, 103], -1],
      [0.69, [320, 139], [310, 178], [263, 184], -1]
    ]
  }
} satisfies Record<string, Panel>;

const bridges = {
  funding: ["burn", "trading"],
  sources: ["trading", "revenue"],
  reporting: ["revenue", "report"],
  staking: ["report", "staking"]
} as const satisfies Record<string, readonly [keyof typeof panels, keyof typeof panels]>;

function pathFrom([start, ...rest]: Cubic) {
  return "M" + point(start) + "C" + rest.map(point).join(" ");
}

function at(cubic: Cubic, t: number): Point {
  const u = 1 - t;
  const weights = [u ** 3, 3 * t * u ** 2, 3 * t ** 2 * u, t ** 3];
  return [0, 1].map(axis => cubic.reduce((sum, p, i) => sum + p[axis] * weights[i], 0)) as [number, number];
}

function panelTree({ trunk, boughs, habit }: Panel, index: number) {
  const arms = boughs.map(([position, a, b, tip]) => [at(trunk, position), a, b, tip] as const);
  const buds = arms.flatMap((arm, armIndex) => {
    const turn = boughs[armIndex][4];
    return habit.positions.map((t, twigIndex): Branch => {
      const seed = index * 71 + armIndex * 11 + twigIndex;
      const base = at(arm, t);
      const next = at(arm, t + 0.025);
      const heading = Math.atan2(next[1] - base[1], next[0] - base[0]);
      const side = !habit.alternating || twigIndex % 2 === 0 ? turn : -turn;
      return [base, heading + side * (habit.separation + 0.32 * texture(seed)) + habit.bias,
        habit.reach * (17 + 24 * texture(seed + 1)) * (1 - t / 2)];
    });
  });
  return { stem: pathFrom(trunk), arms: arms.map(pathFrom).join(""), fans: buds.map(branchFan) };
}

type Canopy = keyof typeof panels;
const grove = Object.fromEntries(
  Object.entries(panels).map(([name, shape], index) => [name, panelTree(shape, index)])
) as Record<Canopy, ReturnType<typeof panelTree>>;

function crownPoint(angle: number, spread: number, phase: number): Point {
  const grain = 1 + 0.07 * Math.sin(angle * 3 + phase) + 0.027 * Math.cos(angle * 5 - phase);
  return [crownCenter[0] + (crownRadius + spread) * grain * Math.cos(angle),
    crownCenter[1] + (crownRadius + spread) * grain * Math.sin(angle)];
}

const crownTrunk = panels.staking.trunk;
const [crownEntry] = crownTrunk[0];
const crownLead: Cubic = [[crownEntry, 0], [crownEntry, 32], [crownEntry, 64], [crownEntry, 96]];
const crownFeeds = [
  [0.36, 3.42, 6.53, 19, 0.7, -1.74],
  [0.58, 2.68, -0.39, 25, 2.2, 0.31],
  [0.71, 2.21, -2.05, 33, 3.4, 0.74]
].map(([t, from, to, spread, phase, approach]) => {
  const root = at(crownTrunk, t);
  const rim = Array.from({ length: 27 }, (_, i) => {
    const angle = from + (to - from) * i / 26;
    return { angle, p: crownPoint(angle, spread, phase) };
  });
  const entry = rim[0].p;
  const next = rim[1].p;
  const tangent = Math.atan2(next[1] - entry[1], next[0] - entry[0]);
  const feed = pathFrom([root, step(root, approach, 23), step(entry, tangent, -19), entry]);
  const run = rim.map(({ p }) => p);
  const handoff = 16;
  const lobe = rim[handoff];
  const edge = step(crownCenter, lobe.angle, crownRadius);
  const twigLine = curve([lobe.p, step(edge, lobe.angle + 0.14, 12), edge]);
  return {
    outer: feed + curve(run),
    inward: "M" + point(lobe.p) + twigLine,
    signal: feed + curve(run, handoff) + twigLine,
    fans: rim.flatMap(({ p, angle }, i): Branch[] => i < 4 || i % 3 === 0 ? [] :
      [[p, angle + (to > from ? 0.36 : -0.53), 7 + 21 * texture(i + phase * 130)]])
  };
});

const crownFans = crownFeeds.flatMap(({ fans }) => fans).map(branchFan);
const crownGrain = Array.from({ length: 30 }, (_, i): Point => {
  const angle = i * Math.PI / 15;
  return [crownCenter[0] + (crownRadius + 3 + 1.6 * Math.sin(7 * angle)) * Math.cos(angle),
    crownCenter[1] + (crownRadius + 3 + Math.cos(5 * angle)) * Math.sin(angle)];
});
const crownEdge = "M" + point(crownGrain[0]) + curve([...crownGrain, crownGrain[0]]) + "Z";

function trunkPoints(trunk: Cubic) {
  return trunk.map(point).join(" ");
}

function Stem({ path }: { path: string }) {
  return (
    <g className={styles.segmentStem}>
      <path className={styles.groveFilament} transform="translate(3 0)" d={path} />
      <path className={styles.groveStem} d={path} />
      <path className={styles.groveSignal} d={path} pathLength="100" />
    </g>
  );
}

function Crown() {
  return (
    <g className={styles.stakeCrown}>
      <BranchFans fans={crownFans} />
      {crownFeeds.map(({ outer, inward, signal }) => (
        <g key={outer}>
          <path className={styles.stakeCrownRim} d={outer} />
          <path className={styles.stakeCrownFeeder} d={inward} />
          <path className={`${styles.sunPulse} ${styles.stakeCrownPulse}`} d={signal} pathLength="100" />
        </g>
      ))}
      <path className={styles.stakeCrownEdge} d={crownEdge} />
      <circle className={styles.stakeCrownRing} cx={crownCenter[0]} cy={crownCenter[1]} r={crownRadius} />
      <circle className={styles.stakeCrownOrbit} cx={crownCenter[0]} cy={crownCenter[1]} r={crownRadius} pathLength="100" />
      <circle className={styles.sunSeed} cx={crownCenter[0]} cy={crownCenter[1]} r="7" />
    </g>
  );
}

export function KitBranch({ variant }: { variant: Canopy }) {
  const { stem, arms, fans } = grove[variant];
  const staking = variant === "staking";
  return (
    <>
      {staking && (
        <svg className={`${styles.branchArt} ${styles.stakingLead}`} data-kit-stem={trunkPoints(crownLead)} viewBox="0 0 500 96" preserveAspectRatio="none" fill="none" aria-hidden="true" focusable="false">
          <Stem path={pathFrom(crownLead)} />
        </svg>
      )}
      <svg className={staking ? `${styles.branchArt} ${styles.stakingArt}` : styles.branchArt} data-kit-stem={trunkPoints(panels[variant].trunk)} viewBox="0 0 500 220" preserveAspectRatio="none" fill="none" aria-hidden="true" focusable="false">
        <BranchFans fans={fans} />
        <path className={styles.groveBough} d={arms} />
        <Stem path={stem} />
        {staking && <Crown />}
      </svg>
    </>
  );
}

export function KitBranchBridge({ variant }: { variant: keyof typeof bridges }) {
  const [previous, next] = bridges[variant];
  const [exit] = panels[previous].trunk[3];
  const [entry] = panels[next].trunk[0];
  const trunk: Cubic = [[exit, 0], [exit, 40], [entry, 56], [entry, 96]];
  return (
    <svg className={styles.branchBridge} data-kit-stem={trunkPoints(trunk)} viewBox="0 0 500 96" preserveAspectRatio="none" fill="none" aria-hidden="true" focusable="false">
      <Stem path={pathFrom(trunk)} />
    </svg>
  );
}
