import { useId } from "react";
import { branchFan, curve, point, step, texture, type Branch, type Point } from "../kit/kit-tree-geometry";
import styles from "./staking.module.css";

const crown: Point = [438, 163];

function ringPoint(angle: number, margin = 0): Point {
  return step(crown, angle, 24 + margin + 0.85 * Math.sin(3 * angle + 0.4) + 0.55 * Math.cos(7 * angle));
}

function stem(points: Point[]) {
  return "M" + point(points[0]) + curve(points);
}

function fork(parent: Point[], index: number, growth: Point[]) {
  const opening = parent.slice(0, index + 1);
  const spray = [parent[index], ...growth];
  return {
    points: spray,
    bark: stem(spray),
    signal: stem(opening) + curve(spray)
  };
}

const spine: Point[] = [
  [15, 269], [77, 264], [144, 253], [203, 235], [257, 208], [299, 170],
  [337, 127], [380, 101], [419, 101], [447, 117], ringPoint(-1.14)
];
const upper = fork(spine, 4, [
  [282, 174], [309, 123], [344, 75], [391, 49], [442, 47],
  [489, 67], [526, 101], [543, 140]
]);
const lower = fork(spine, 3, [
  [270, 230], [322, 239], [374, 260], [424, 264], [471, 249],
  [504, 217], [510, 187], [491, 166], ringPoint(0.06)
]);
const inward = fork(spine, 5, [
  [332, 157], [363, 165], [386, 185], [403, 190], ringPoint(2.52)
]);
const shallow = fork(spine, 2, [[182, 257], [226, 252], [271, 231], [304, 208]]);
const lowVein = fork(lower.points, 2, [[357, 238], [403, 240], [451, 221], [478, 196], [486, 178]]);
const highVein = fork(upper.points, 2, [[336, 91], [377, 73], [420, 68], [465, 76], [491, 97]]);
const upperBranch = fork(upper.points, 4, [[403, 31], [427, 24], [449, 28], [470, 24]]);
const longBough = fork(spine, 3, [[209, 201], [201, 165], [179, 131], [161, 100]]);

const branches: Branch[] = [
  [spine[1], -2.18, 43], [spine[2], -1.91, 59], [spine[2], 0.54, 47],
  [longBough.points[1], -2.43, 37], [longBough.points[2], -0.25, 38],
  [longBough.points[3], -2.73, 34], [longBough.points[4], -1.78, 33],
  [spine[4], -1.74, 48], [spine[5], -2.1, 35], [spine[6], -2.13, 33],
  [upper.points[2], -2.44, 41], [upper.points[3], -1.79, 39],
  [upper.points[4], -2.09, 30], [upperBranch.points[2], -1.49, 19],
  [upperBranch.points[4], -0.42, 26], [upper.points[5], -0.8, 34],
  [upper.points[6], -0.91, 38], [upper.points[7], -0.43, 28],
  [upper.points[8], 0.16, 34], [highVein.points[4], -0.17, 26],
  [lower.points[1], 1.1, 33], [lower.points[2], 1.84, 27],
  [lower.points[3], 1.08, 31], [lower.points[4], 1.62, 29],
  [lower.points[5], 0.58, 35], [lower.points[6], 0.22, 42],
  [lower.points[7], -0.18, 33], [lowVein.points[4], -0.13, 31],
  [inward.points[2], 0.76, 17], [inward.points[3], -1.51, 18],
  [shallow.points[2], 1.88, 26]
];
const fans = branches.map(branchFan);
const ring = stem(Array.from({ length: 49 }, (_, i) => ringPoint(i * Math.PI / 24))) + "Z";
const ringGrain = stem(Array.from({ length: 26 }, (_, i) => ringPoint(0.78 + i * 0.16, 4)));
const crownFans = [
  [-2.85, 11], [-2.39, 14], [-1.85, 8], [-0.7, 12], [-0.43, 15],
  [0.48, 10], [0.92, 12], [1.35, 16], [1.88, 9], [2.97, 12]
].map(([angle, reach], i) => branchFan(
  [ringPoint(angle), angle + 0.65 * texture(i + 94) - 0.32, reach], i + fans.length
));

const limbs = [
  "M23 16 C37 15 42 38 67 37 Q84 35 100 35 M53 34 Q55 16 67 10 M73 37 Q78 48 91 50",
  "M23 50 C40 45 40 19 62 23 Q82 27 100 35 M53 27 Q42 13 47 6 M69 24 Q80 17 92 20",
  "M23 39 C41 54 57 46 68 38 Q85 27 100 35 M45 48 Q52 60 65 61 M69 38 Q68 26 78 20",
  "M23 60 C49 55 55 27 75 28 Q92 29 100 35 M54 44 Q42 32 49 21 M80 28 Q85 16 93 14",
  "M23 20 C52 13 48 50 75 45 Q88 42 100 35 M59 39 Q72 20 86 15 M71 44 Q77 56 90 59"
];

function Fans({ growth }: { growth: ReturnType<typeof branchFan>[] }) {
  return (
    <g className={styles.canopyFans}>
      {growth.map(({ anchor, layers }) => (
        <g key={point(anchor) + layers[0]} transform={`translate(${point(anchor)})`}>
          <g className={styles.canopySpray}>
            <path className={styles.canopyTip} d={layers[2]} />
            <path className={styles.canopyVein} d={layers[1]} />
            <path className={styles.canopyBough} d={layers[0]} />
          </g>
        </g>
      ))}
    </g>
  );
}

export function StakingCanopy() {
  const silver = useId();
  const halo = useId();
  const main = stem(spine);
  return (
    <svg className={styles.canopy} viewBox="0 0 589 310" fill="none" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={silver} x1="14" y1="270" x2="520" y2="87" gradientUnits="userSpaceOnUse">
          <stop stopColor="#fff" stopOpacity="0.06" />
          <stop offset="0.38" stopColor="#fff" stopOpacity="0.56" />
          <stop offset="0.71" stopColor="#fff" stopOpacity="0.88" />
          <stop offset="1" stopColor="#fff" stopOpacity="0.48" />
        </linearGradient>
        <radialGradient id={halo}>
          <stop stopColor="var(--tree-leaf)" stopOpacity="0.17" />
          <stop offset="1" stopColor="var(--tree-leaf)" stopOpacity="0" />
        </radialGradient>
      </defs>
      <circle cx={crown[0]} cy={crown[1]} r="55" fill={`url(#${halo})`} />
      <Fans growth={fans} />
      <g stroke={`url(#${silver})`}>
        <path className={styles.canopyFilament} d={shallow.bark + lowVein.bark + highVein.bark + upperBranch.bark} />
        <path className={styles.canopyTrunk} d={upper.bark + lower.bark + inward.bark + longBough.bark} />
        <path className={styles.canopySpine} d={main} />
      </g>
      <Fans growth={crownFans} />
      <path className={styles.crownGrain} d={ringGrain} />
      <path className={styles.crownRing} d={ring} />
      {[main, lower.signal, inward.signal].map((path, index) => (
        <path key={path} className={styles.canopySignal} pathLength="100" d={path} style={{ animationDelay: `${index * -3.6}s` }} />
      ))}
      <path className={styles.crownOrbit} d={ring} pathLength="100" />
      <circle className={styles.crownSeed} cx={crown[0]} cy={crown[1]} r="6.5" />
    </svg>
  );
}

export function StakingLimb({ index }: { index: number }) {
  return (
    <svg className={styles.limb} viewBox="0 0 100 70" preserveAspectRatio="none" fill="none" aria-hidden="true" focusable="false">
      <path className={styles.treeTwigs} d={limbs[index]} />
      <path className={styles.treePulse} pathLength="100" d={limbs[index]} />
      <circle cx="98" cy="35" r="2" className={styles.limbTip} />
    </svg>
  );
}
