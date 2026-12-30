import { useId } from "react";
import styles from "./kit.module.css";

type Point = readonly [x: number, y: number];
type Branch = readonly [start: Point, heading: number, length: number];
type Sweep = { from: number; to: number; spread: number; phase: number };
type Limb = { root: Point; joint: Point; sweep: Sweep };

const crown: Point = [374, 151];

function step([x, y]: Point, angle: number, distance: number): Point {
  return [x + Math.cos(angle) * distance, y + Math.sin(angle) * distance];
}

function point([x, y]: Point) {
  return x.toFixed(1) + " " + y.toFixed(1);
}

function curve(points: Point[], through = points.length - 1) {
  return points.slice(1, through + 1).map((end, index) => {
    const start = points[index];
    const before = points[index - 1] ?? start;
    const after = points[index + 2] ?? end;
    const a: Point = [start[0] + (end[0] - before[0]) / 6, start[1] + (end[1] - before[1]) / 6];
    const b: Point = [end[0] - (after[0] - start[0]) / 6, end[1] - (after[1] - start[1]) / 6];
    return "C" + point(a) + " " + point(b) + " " + point(end);
  }).join("");
}

function crownPoint(angle: number, spread: number, phase: number): Point {
  const grain = 1 + 0.067 * Math.sin(angle * 3 + phase) + 0.03 * Math.cos(angle * 5 - phase);
  const [x, y] = crown;
  return [x + (102 + spread) * grain * Math.cos(angle), y + (79 + spread) * grain * Math.sin(angle) + 5.6 * Math.sin(angle * 2)];
}

function rootControl(root: Point) {
  return step(root, -0.02, 67);
}

function rootPoint({ root, joint }: Limb, time: number): Point {
  const control = rootControl(root);
  const u = 1 - time;
  return [
    u * u * root[0] + 2 * u * time * control[0] + time * time * joint[0],
    u * u * root[1] + 2 * u * time * control[1] + time * time * joint[1]
  ];
}

function crownNodes({ from, to, spread, phase }: Sweep) {
  return Array.from({ length: 43 }, (_, i) => {
    const angle = from + (to - from) * i / 42;
    return { angle, at: crownPoint(angle, spread, phase) };
  });
}

// All the crown paths start in the trunk, then split and curve around the same clearing.
function traceLimb({ root, joint, sweep }: Limb, through?: number) {
  const points = crownNodes(sweep).map(({ at }) => at);
  const entry = points[0];
  const next = points[1];
  const dx = next[0] - entry[0];
  const dy = next[1] - entry[1];
  const approach = step(entry, Math.atan2(dy, dx), -34);
  const feed = "M" + point(root) + "Q" + point(rootControl(root)) + " " + point(joint) +
    "C" + point(step(joint, -0.36, 49)) + " " + point(approach) + " " + point(entry);
  return feed + curve(points, through);
}

const limbs: Limb[] = [
  { root: [20, 270], joint: [178, 250], sweep: { from: 2.8, to: 8.37, spread: 0, phase: 0.2 } },
  { root: [3, 274], joint: [183, 256], sweep: { from: 2.45, to: -1.48, spread: 7, phase: 2.2 } },
  { root: [29, 282], joint: [179, 245], sweep: { from: 3.06, to: 6.58, spread: -12, phase: 2.8 } },
  { root: [48, 284], joint: [180, 242], sweep: { from: 2.86, to: 7.1, spread: 13, phase: 1.02 } }
];
const routes = limbs.map(limb => traceLimb(limb));

function texture(seed: number) {
  const n = Math.sin(seed * 127.1 + 71.7) * 43758.5453;
  return n - Math.floor(n);
}

function branchFan([anchor, heading, reach]: Branch, index: number) {
  const layers = ["", "", ""];
  function grow([start, angle, length]: Branch, depth: number, seed: number) {
    const side = texture(seed) > 0.5 ? 1 : -1;
    const joint = step(start, angle, length * 0.56);
    const tip = step(joint, angle + side * (0.11 + texture(seed + 1) * 0.24), length * 0.44);
    layers[depth] += "M" + point(start) + curve([start, joint, tip]);
    if (depth >= layers.length - 1) return;
    grow([joint, angle + side * 0.64, length * 0.59], depth + 1, seed * 3 + 1);
    grow([tip, angle - side * 0.36, length * 0.47], depth + 1, seed * 3 + 2);
  }
  grow([[0, 0], heading, reach], 0, index + 1);
  return { anchor, layers };
}

const rimBuds = limbs.flatMap(({ sweep }, index): Branch[] => {
  if (index === 2) return [];
  return crownNodes(sweep).flatMap(({ angle, at }, i): Branch[] => {
    const seed = 100 * (index + 1) + i;
    if (i < 2 || texture(seed) < (index === 0 ? 0.45 : 0.72)) return [];
    const length = 13 + 28 * texture(seed + 1);
    const lean = Math.sign(sweep.to - sweep.from) * (0.43 + texture(seed + 2) * 0.7);
    return [[at, angle + lean, length]];
  });
});
const rootBuds: Branch[] = [
  [rootPoint(limbs[0], 0.54), -2.25, 55], [rootPoint(limbs[0], 0.78), -1.86, 82],
  [limbs[0].joint, -1.71, 86], [limbs[3].joint, -0.97, 68],
  [limbs[1].joint, 0.54, 74],
  ...rimBuds
];
const offshoots = rootBuds.map(branchFan);

const inward = [
  { limb: limbs[2], node: 6, middle: [[322, 112], [346, 122]] as Point[], approach: -2.2 },
  { limb: limbs[1], node: 7, middle: [[379, 213], [390, 185]] as Point[], approach: 1.06 }
].map(({ limb, node, middle, approach }) => {
  const branch = [
    crownNodes(limb.sweep)[node].at,
    ...middle,
    step(crown, approach, 13)
  ];
  const path = curve(branch);
  return { stem: "M" + point(branch[0]) + path, signal: traceLimb(limb, node) + path };
});

const sunRingPoints = Array.from({ length: 20 }, (_, i) => {
  const angle = i * Math.PI / 10;
  return step(crown, angle, 13 + Math.sin(angle * 3) * 0.6);
});
const sunRing = "M" + point(sunRingPoints[0]) + curve([...sunRingPoints, sunRingPoints[0]]) + "Z";
const sunRays = sunRingPoints.flatMap((at, i): Branch[] => {
  if (i % 4 === 3) return [];
  const angle = i * Math.PI / 10 + 0.26 + texture(i + 215) * 0.46;
  return [[at, angle, 5 + texture(i + 282) * 10]];
}).map(branchFan);

function BranchFans({ fans, atSun = false }: { fans: ReturnType<typeof branchFan>[]; atSun?: boolean }) {
  return (
    <g className={atSun ? styles.sunFans : undefined}>
      {fans.map(({ anchor, layers }, i) => (
        <g key={i} className={styles.twigAnchor} transform={`translate(${point(anchor)})`}>
          <g className={styles.twigSway}>
            <path className={styles.branchTip} d={layers[2]} />
            <path className={styles.branchVein} d={layers[1]} />
            <path className={styles.branchStem} d={layers[0]} />
          </g>
        </g>
      ))}
    </g>
  );
}

export function KitTrace() {
  const silver = useId();

  return (
    <svg viewBox="0 0 560 330" className={styles.artwork} fill="none" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={silver} gradientUnits="userSpaceOnUse" x1="20" y1="275" x2="530" y2="70">
          <stop offset="0" stopColor="#fff" stopOpacity="0.08" />
          <stop offset="0.45" stopColor="#fff" stopOpacity="0.56" />
          <stop offset="0.73" stopColor="#fff" stopOpacity="0.88" />
          <stop offset="1" stopColor="#fff" stopOpacity="0.38" />
        </linearGradient>
      </defs>
      <g className={styles.branchwork}>
        <BranchFans fans={offshoots} />
        <g stroke={`url(#${silver})`}>
          <path className={styles.traceFilament} d={routes[2] + routes[3]} />
          <path className={styles.trace} d={routes[1]} />
          <path className={styles.tracePrimary} d={routes[0]} />
        </g>
        <path className={styles.sunFeeder} d={inward.map(({ stem }) => stem).join("")} />
        {routes.slice(0, 2).map(route => (
          <path key={route} className={styles.tracePulse} d={route} pathLength="100" />
        ))}
        {inward.map(({ signal }) => (
          <path key={signal} className={styles.sunPulse} d={signal} pathLength="100" />
        ))}
        <BranchFans fans={sunRays} atSun />
        <path className={styles.sunRing} d={sunRing} />
        <g className={styles.sunSeed}>
          <circle cx={crown[0]} cy={crown[1]} r="6" />
          <path d={sunRing} />
        </g>
      </g>
    </svg>
  );
}
