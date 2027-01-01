export type Point = readonly [x: number, y: number];
export type Branch = readonly [start: Point, heading: number, length: number];

export function step([x, y]: Point, angle: number, distance: number): Point {
  return [x + Math.cos(angle) * distance, y + Math.sin(angle) * distance];
}

export function point([x, y]: Point) {
  return x.toFixed(1) + " " + y.toFixed(1);
}

export function curve(points: Point[], through = points.length - 1) {
  return points.slice(1, through + 1).map((end, index) => {
    const start = points[index];
    const before = points[index - 1] ?? start;
    const after = points[index + 2] ?? end;
    const a: Point = [start[0] + (end[0] - before[0]) / 6, start[1] + (end[1] - before[1]) / 6];
    const b: Point = [end[0] - (after[0] - start[0]) / 6, end[1] - (after[1] - start[1]) / 6];
    return "C" + point(a) + " " + point(b) + " " + point(end);
  }).join("");
}

export function texture(seed: number) {
  const n = Math.sin(seed * 127.1 + 71.7) * 43758.5453;
  return n - Math.floor(n);
}

export function branchFan([anchor, heading, reach]: Branch, index: number) {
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
