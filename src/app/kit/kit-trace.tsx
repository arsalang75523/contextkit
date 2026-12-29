import styles from "./kit.module.css";

type Point = readonly [x: number, y: number];
type Bud = readonly [start: Point, heading: number, length: number];

const root: Point = [380, 155];
const fork: Point = [272, 165];
const crown = [[20, 31], [56, 47], [89, 66], [122, 87], [156, 109], [194, 130], [229, 145], fork] as const;
const heel = [[28, 280], [63, 260], [99, 243], [134, 224], [165, 206], [196, 193], [232, 178], fork] as const;
const trunk = [[298, 167], [318, 160], [335, 151], [354, 151], [365, 154], root] as const;
const buds: readonly Bud[] = [
  [crown[1], -2.24, 26], [crown[2], -1.97, 33], [crown[3], -2.89, 57],
  [crown[3], -1.12, 43], [crown[4], -2.46, 57], [crown[5], -1.81, 55],
  [crown[6], -2.99, 53], [crown[6], -1.16, 57], [trunk[1], -1.32, 40],
  [heel[1], 2.26, 24], [heel[2], 2.96, 46], [heel[2], 1.38, 29],
  [heel[3], 1.95, 42], [heel[4], 2.76, 59], [heel[5], 1.38, 48],
  [heel[6], 2.98, 49], [heel[6], 1.1, 58], [trunk[1], 1.18, 41]
];
const around = Math.PI * 2;

function polar([x, y]: Point, heading: number, length: number): Point {
  return [x + Math.cos(heading) * length, y + Math.sin(heading) * length];
}

function coords([x, y]: Point) {
  return x.toFixed(1) + " " + y.toFixed(1);
}

function trace([start, ...points]: readonly Point[]) {
  return "M" + coords(start) + points.map(point => "L" + coords(point)).join("");
}

function fineBranches() {
  const layers = ["", "", ""];
  function grow([start, heading, length]: Bud, depth: number, seed: number) {
    const sway = Math.sin(seed * 2.37) * 0.22;
    const joint = polar(start, heading, length * 0.56);
    const tip = polar(joint, heading + sway, length * 0.44);
    layers[depth] += trace([start, joint, tip]);
    if (depth === layers.length - 1) return;
    const side = seed % 2 ? 1 : -1;
    grow([tip, heading + sway + side * 0.33, length * 0.61], depth + 1, seed * 2 + 1);
    grow([joint, heading - side * 0.68, length * 0.49], depth + 1, seed * 2);
  }
  buds.forEach((bud, index) => grow(bud, 0, index + 1));
  return layers;
}

function growthRing(radius: number, phase: number) {
  const points = Array.from({ length: 64 }, (_, index) => {
    const angle = index * around / 64;
    const relief = Math.sin(angle * 5 + phase) * 1.9 + Math.cos(angle * 11 - phase) * 1.2;
    return polar([0, 0], angle, radius + relief);
  });
  return trace(points) + "Z";
}

const ringFibers = Array.from({ length: 33 }, (_, index) => {
  const angle = index * around / 33;
  const start = polar([0, 0], angle, 56 + Math.sin(index * 2.37) * 2);
  const joint = polar(start, angle + (index % 2 ? 0.94 : -0.92), 8 + index % 4);
  const tip = polar(joint, angle + (index % 2 ? 0.52 : -0.31), 5 + index % 5);
  return trace([start, joint, tip]) +
    (index % 3 === 0 ? trace([joint, polar(joint, angle - 0.92, 7)]) : "");
}).join("");

const branches = fineBranches();
const incoming = [crown, heel].map(branch => trace([...branch, ...trunk]));
const rings = [growthRing(46, 0.4), growthRing(54, 1.8), growthRing(61, 3.2)];
const edge = growthRing(59, 0.9);

export function KitTrace() {
  return (
    <svg viewBox="0 0 500 310" className={styles.artwork} fill="none" aria-hidden="true" focusable="false">
      <g className={styles.branchwork}>
        <path className={styles.branchStem} d={branches[0]} />
        <path className={styles.branchVein} d={branches[1]} />
        <path className={styles.branchTip} d={branches[2]} />
        <path className={styles.branchVein} d="M119 126Q160 132 194 130M87 217Q125 206 165 206M179 158Q208 167 232 178M229 145C247 146 268 160 298 167M232 178C261 184 281 180 318 160M196 193Q221 202 244 198" />
        <path className={styles.trace} d={incoming[0] + trace(heel)} />
        {incoming.map(route => (
          <path key={route} className={styles.tracePulse} pathLength="100" d={route} />
        ))}
      </g>
      <g transform={"translate(" + root.join(" ") + ")"}>
        <circle className={styles.orbitHalo} r="84" />
        <g className={styles.rotor}>
          {/* Give the asymmetric ring a centered rotation box. */}
          <circle r="80" opacity="0" />
          {rings.map(ring => <path key={ring} className={styles.ringGrain} d={ring} />)}
          <path className={styles.ringFibers} d={ringFibers} />
          <path className={styles.orbitArc} d={edge} pathLength="100" />
        </g>
        <circle className={styles.seedHalo} r="8" />
        <circle className={styles.anchor} r="2.7" />
      </g>
    </svg>
  );
}
