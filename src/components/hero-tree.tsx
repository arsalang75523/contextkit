"use client";

import { useEffect, useRef, type RefObject } from "react";

type Point = { x: number; y: number };

type Stroke = {
  points: Point[];
  width: number;
  alpha: number;
  birth: number;
  fanIndex?: number;
  source?: "fan" | "extra" | "filler";
  depth?: number;
};

type WindPoint = Point & { windSinWeight: number; windCosWeight: number };
type CanopyStroke = Omit<Stroke, "points"> & { points: WindPoint[]; curves: SignalCurve[]; headerFade: number };
type SignalCurve = { start: WindPoint; end: WindPoint; control?: WindPoint; width: number };
type SignalSegment = SignalCurve & { distance: number; length: number };
type SignalPath = { id: string; lead?: SignalCurve; mainBranch: boolean; segments: SignalSegment[]; length: number };
type SignalTarget = { id: string; center: Point; halfWidth: number; halfHeight: number };
type BranchTrace = { parent?: BranchTrace; curves: SignalCurve[]; startDistance: number; endDistance: number };
type SignalBeat = { active: string | null; pulse?: { path: SignalPath; progress: number } };
type RootFilament = {
  start: Point;
  control: [Point, Point];
  end: Point;
  width: number;
  alpha: number;
  fade?: boolean;
};

type Tree = {
  strokes: CanopyStroke[];
  root: RootFilament[];
  cx: number;
  crownY: number;
  mobile: boolean;
};

const mainBranchWidth = 1.65;

function mulberry32(seed: number) {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function growLimb(
  strokes: Stroke[],
  x: number,
  y: number,
  angle: number,
  length: number,
  width: number,
  depth: number,
  maxDepth: number,
  birth: number,
  crownY: number,
  mobile: boolean,
  rng: () => number,
  tag: Pick<Stroke, "fanIndex" | "source"> = {}
) {
  const steps = Math.max(6, Math.round(length / (mobile ? 6.4 : 7.2)));
  const points: Point[] = [{ x, y }];
  let heading = angle;
  const outward = Math.cos(angle);
  const lift = depth < 2 ? -0.008 : 0.004;
  const droop = Math.abs(outward) > 0.72 ? 0.006 : 0;

  for (let i = 0; i < steps; i += 1) {
    heading += (rng() - 0.5) * (depth === 0 ? 0.035 : 0.06) + lift + droop * Math.sign(outward || 1);
    x += Math.cos(heading) * (length / steps);
    y += Math.sin(heading) * (length / steps);
    points.push({ x, y });
  }

  strokes.push({
    points,
    width,
    alpha: depth === 0 ? 0.94 : depth === 1 ? 0.8 : depth < 4 ? 0.64 : 0.48,
    birth,
    depth,
    ...tag
  });

  const tip = points[points.length - 1];
  if (tip.y > crownY + 10) return;

  if (depth < maxDepth - 1 && length > (mobile ? 36 : 48) && rng() > 0.28) {
    const splitAt = Math.max(2, Math.floor(points.length * (0.42 + rng() * 0.22)));
    const joint = points[splitAt];
    const prev = points[splitAt - 1];
    const jointHeading = Math.atan2(joint.y - prev.y, joint.x - prev.x);
    const side = rng() > 0.5 ? 1 : -1;
    growLimb(
      strokes,
      joint.x,
      joint.y,
      jointHeading + side * (0.38 + rng() * 0.28),
      length * (0.42 + rng() * 0.16),
      Math.max(0.28, width * 0.62),
      depth + 1,
      maxDepth,
      Math.min(0.9, birth + 0.1),
      crownY,
      mobile,
      rng,
      tag
    );
  }

  if (depth >= maxDepth || length < (mobile ? 11 : 13)) {
    const twigs = 2 + Math.floor(rng() * 3);
    for (let t = 0; t < twigs; t += 1) {
      let tx = tip.x;
      let ty = tip.y;
      let twigAngle = heading + (rng() - 0.5) * 1.45;
      const twigLen = (mobile ? 10 : 14) + rng() * (mobile ? 14 : 20);
      const twigPts: Point[] = [{ x: tx, y: ty }];
      const twigSteps = 4;
      for (let s = 0; s < twigSteps; s += 1) {
        twigAngle += (rng() - 0.5) * 0.18 + 0.02;
        tx += Math.cos(twigAngle) * (twigLen / twigSteps);
        ty += Math.sin(twigAngle) * (twigLen / twigSteps);
        if (ty > crownY + 8) break;
        twigPts.push({ x: tx, y: ty });
      }
      if (twigPts.length > 1) {
        strokes.push({
          points: twigPts,
          width: 0.28,
          alpha: 0.42,
          birth: Math.min(0.96, birth + 0.08),
          depth: depth + 1,
          ...tag
        });
      }
    }
    return;
  }

  const children = depth === 0 ? 2 : rng() > 0.55 ? 2 : 3;
  for (let child = 0; child < children; child += 1) {
    const spread = (child - (children - 1) / 2) * (depth === 0 ? 0.42 : 0.5) + (rng() - 0.5) * 0.16;
    const childAngle = heading + spread;
    const childLength = length * (0.7 + rng() * 0.12);
    const childWidth = Math.max(0.28, width * (0.68 + rng() * 0.08));
    growLimb(
      strokes,
      tip.x,
      tip.y,
      childAngle,
      childLength,
      childWidth,
      depth + 1,
      maxDepth,
      Math.min(0.9, birth + 0.12),
      crownY,
      mobile,
      rng,
      tag
    );
  }
}

function growCanopy(width: number, crownY: number, left: number, right: number, mobile: boolean, rng: () => number) {
  const strokes: Stroke[] = [];
  const maxDepth = mobile ? 4 : 5;
  const fan = mobile
    ? [-3.02, -2.74, -2.46, -2.18, -1.9, -1.62, -1.34, -1.06, -0.78, -0.5, -0.22]
    : [-3.12, -2.94, -2.76, -2.58, -2.4, -2.22, -2.04, -1.86, -1.68, -1.5, -1.32, -1.14, -0.96, -0.78, -0.6, -0.42, -0.24, -0.08];

  fan.forEach((angle, index) => {
    const origin = index < fan.length / 2 ? left : right;
    const edge = Math.abs(angle + Math.PI / 2);
    const reach = (mobile ? 92 : 148) + edge * (mobile ? 36 : 62) + (index % 3) * (mobile ? 8 : 12);
    const strokeWidth = mobile ? 0.95 : 1.22;
    growLimb(
      strokes,
      origin + (index % 2 === 0 ? -3 : 3),
      crownY - 8 - (index % 3) * 3,
      angle,
      reach,
      strokeWidth,
      0,
      maxDepth,
      0.04 + (index % 5) * 0.02,
      crownY,
      mobile,
      rng,
      { fanIndex: index, source: "fan" }
    );
  });

  const extra = mobile ? 5 : 8;
  for (let i = 0; i < extra; i += 1) {
    const angle = -2.85 + (i / Math.max(1, extra - 1)) * 2.5 + (rng() - 0.5) * 0.1;
    growLimb(
      strokes,
      (left + right) / 2,
      crownY - 4,
      angle,
      (mobile ? 78 : 124) + rng() * 28,
      mobile ? 0.64 : 0.78,
      1,
      maxDepth,
      0.16,
      crownY,
      mobile,
      rng,
      { fanIndex: i, source: "extra" }
    );
  }

  const fillers = mobile ? 8 : 14;
  for (let i = 0; i < fillers; i += 1) {
    const side = i % 2 === 0 ? left : right;
    const angle = -2.85 + rng() * 2.5;
    growLimb(
      strokes,
      side + (rng() - 0.5) * 6,
      crownY - 4 - rng() * 8,
      angle,
      (mobile ? 48 : 72) + rng() * 28,
      0.32,
      3,
      maxDepth,
      0.3,
      crownY,
      mobile,
      rng,
      { fanIndex: i, source: "filler" }
    );
  }

  const pruned = pruneLowerLeftBranches(strokes, left, crownY, mobile);
  pruned.sort((a, b) => a.width - b.width);
  return pruned;
}

function pruneLowerLeftBranches(strokes: Stroke[], left: number, crownY: number, mobile: boolean) {
  return strokes.flatMap((stroke) => {
    if (stroke.source !== "fan") return [stroke];
    // Drop the leftmost drooping limb that sits below the crown.
    if (stroke.fanIndex === 0) return [];
    if (stroke.fanIndex !== 1) return [stroke];
    const maxY = Math.max(...stroke.points.map((point) => point.y));
    // Drop the two drooping continuations of the next lower-left limb.
    if (maxY > crownY + 6) return [];
    // On mobile the fork is visible, so keep its parent all the way to the join.
    if (stroke.depth !== 0 || mobile) return [stroke];
    const kept = stroke.points.filter((point) => point.x >= left - 118);
    return kept.length > 1 ? [{ ...stroke, points: kept }] : [];
  });
}

function prepareCanopy(strokes: Stroke[], cx: number, crownY: number, mobile: boolean): CanopyStroke[] {
  const anchorRadius = mobile ? 32 : 46;
  const reach = mobile ? 145 : 237;
  const maxBend = mobile ? 1.8 : 3.2;
  return strokes.map(stroke => {
    let topY = Infinity;
    const points = stroke.points.map(point => {
      topY = Math.min(topY, point.y);
      const dx = point.x - cx;
      const dy = point.y - crownY;
      // One shared displacement field keeps adjoining strokes joined as their tips bend.
      const t = Math.max(0, Math.min(1, (Math.hypot(dx, dy) - anchorRadius) / reach));
      const bend = maxBend * t * t * (3 - 2 * t);
      const phase = dy * 0.008 - dx * 0.006;
      return { ...point, windSinWeight: bend * Math.cos(phase), windCosWeight: bend * Math.sin(phase) };
    });
    const headerFade = topY < 28 ? 0.5 : topY < 72 ? 0.76 : 1;
    return { ...stroke, points, curves: strokeCurves(points, stroke.width), headerFade };
  });
}

function mixWind(a: WindPoint, b: WindPoint, t: number): WindPoint {
  return {
    ...mix(a, b, t),
    windSinWeight: a.windSinWeight + (b.windSinWeight - a.windSinWeight) * t,
    windCosWeight: a.windCosWeight + (b.windCosWeight - a.windCosWeight) * t
  };
}

function strokeCurves(points: WindPoint[], width: number): SignalCurve[] {
  return points.slice(1).map((point, index) => {
    const next = points[index + 2];
    return {
      start: index ? mixWind(points[index], point, 0.5) : points[0],
      control: next ? point : undefined,
      end: next ? mixWind(point, next, 0.5) : point,
      width
    };
  });
}

function sliceCurve(curve: SignalCurve, a: number, b: number): SignalCurve {
  if (a === 0 && b === 1) return curve;
  if (!curve.control) return { ...curve, start: mixWind(curve.start, curve.end, a), end: mixWind(curve.start, curve.end, b) };
  const left = mixWind(curve.start, curve.control, b);
  const end = mixWind(left, mixWind(curve.control, curve.end, b), b);
  const control = mixWind(left, end, a / b);
  return { ...curve, start: mixWind(mixWind(curve.start, left, a / b), control, a / b), control, end };
}

const curveLength = ({ start, end }: SignalCurve) => Math.hypot(end.x - start.x, end.y - start.y);
const still = (point: Point): WindPoint => ({ ...point, windSinWeight: 0, windCosWeight: 0 });

function connectedBranches(strokes: CanopyStroke[]): BranchTrace[] {
  const tips = new Map<string, BranchTrace>();
  const branches: BranchTrace[] = [];
  const primary = strokes.filter(stroke => stroke.source === "fan")
    .sort((a, b) => (a.depth ?? 0) - (b.depth ?? 0));
  for (const stroke of primary) {
    const level = stroke.depth ?? 0;
    const key = (depth: number, p: Point) => `${stroke.fanIndex}:${depth}:${p.x}:${p.y}`;
    const parent = tips.get(key(level - 1, stroke.points[0]));
    // Only follow exact tip joins, so a signal cannot jump between crossing branches.
    if (!parent && level !== 0) continue;
    const { curves } = stroke;
    if (!curves.length) continue;
    const startDistance = parent?.endDistance ?? 0;
    const branch = { parent, curves, startDistance, endDistance: startDistance + curves.reduce((n, c) => n + curveLength(c), 0) };
    tips.set(key(level, curves[curves.length - 1].end), branch);
    branches.push(branch);
  }
  return branches;
}

function insidePill({ center, halfWidth, halfHeight }: SignalTarget, point: Point) {
  const x = Math.max(0, Math.abs(point.x - center.x) - (halfWidth - halfHeight));
  const y = point.y - center.y;
  return x * x + y * y <= (halfHeight - 3) ** 2;
}

function branchTo(branches: BranchTrace[], target: SignalTarget, entry: Point) {
  type Match = { branch: BranchTrace; index: number; at: number; score: number };
  let nearest: Match | undefined;
  let hit: Match | undefined;
  for (const branch of branches) {
    let distance = branch.startDistance;
    for (const [index, { start, end, control, width }] of branch.curves.entries()) {
      const dx = end.x - start.x, dy = end.y - start.y;
      const length = Math.hypot(dx, dy);
      if (!length) continue;
      const at = Math.max(0, Math.min(1, ((entry.x - start.x) * dx + (entry.y - start.y) * dy) / (length * length)));
      const gap = Math.hypot(entry.x - (start.x + dx * at), entry.y - (start.y + dy * at));
      const score = gap + (distance + length * at) * 0.035;
      if (!nearest || score < nearest.score) nearest = { branch, index, at, score };

      // Prefer branches that already enter the pill, rather than inventing a final hop.
      if (Math.abs(start.x - target.center.x) <= target.halfWidth + length &&
          Math.abs(start.y - target.center.y) <= target.halfHeight + length) {
        for (const t of [at, 0, 0.25, 0.5, 0.75, 1]) {
          const point = control ? mix(mix(start, control, t), mix(control, end, t), t) : mix(start, end, t);
          if (!insidePill(target, point) || distance + length * t < 8) continue;
          const cost = Math.hypot(entry.x - point.x, entry.y - point.y) + (distance + length * t) * 0.035 +
            Math.max(0, 0.9 - width) * 23;
          if (!hit || cost < hit.score) hit = { branch, index, at: t, score: cost };
        }
      }
      distance += length;
    }
  }
  const best = hit ?? nearest;
  if (!best) return null;
  const { branch, index, at } = best;
  const trail = [branch.curves.slice(0, index)];
  for (let parent = branch.parent; parent; parent = parent.parent) trail.push(parent.curves);
  const curves = trail.reverse().flat();
  const partial = at > 0 ? sliceCurve(branch.curves[index], 0, at) : null;
  if (partial) curves.push(partial);
  return { curves, tip: partial?.end ?? branch.curves[index].start, reachesPill: Boolean(hit) };
}

function targetEdge(target: SignalTarget, from: Point) {
  let inside = 0;
  let outside = 1;
  for (let i = 0; i < 12; i += 1) {
    const t = (inside + outside) / 2;
    if (insidePill(target, mix(target.center, from, t))) inside = t;
    else outside = t;
  }
  return still(mix(target.center, from, inside));
}

function signalPaths(tree: Tree, targets: SignalTarget[]): SignalPath[] {
  const crown = { x: tree.cx, y: tree.crownY };
  const joint = tree.root.find(filament => filament.fade)?.start ?? crown;
  const branches = targets.some(target => target.center.y <= tree.crownY) ? connectedBranches(tree.strokes) : [];
  return targets.flatMap(target => {
    const belowCanopy = target.center.y > tree.crownY;
    const entry = targetEdge(target, belowCanopy ? joint : crown);
    const branch = belowCanopy ? null : branchTo(branches, target, entry);
    const start = branch?.tip ?? still(joint);
    const end = branch ? targetEdge(target, start) : entry;
    const dx = end.x - start.x, dy = end.y - start.y;
    const last = branch?.curves.at(-1);
    const previous = last?.control ?? last?.start;
    const tx = previous ? start.x - previous.x : 0;
    const ty = previous ? start.y - previous.y : 0;
    const tangent = Math.hypot(tx, ty);
    const reach = tangent > 0 && tx * dx + ty * dy > 0 ? Math.hypot(dx, dy) * 0.42 / tangent : 0;
    const control = {
      ...mixWind(start, end, 0.5),
      x: start.x + (reach ? tx * reach : dx * (belowCanopy ? 0.27 : 0.5) - dy * 0.09),
      y: start.y + (reach ? ty * reach : dy * (belowCanopy ? 0.55 : 0.5) + dx * 0.09)
    };
    const lead = branch?.reachesPill ? undefined : {
      start, control, end, width: 0.7
    };
    const mainBranch = Boolean(branch);
    let length = 0;
    const segments = [...(branch?.curves ?? []), ...(lead ? [lead] : [])].flatMap(curve => {
      const span = curveLength(curve);
      if (span < 0.01) return [];
      const segment = { ...curve, width: mainBranch ? mainBranchWidth : curve.width, distance: length, length: span };
      length += span;
      return [segment];
    });
    return length > 0 ? [{ id: target.id, lead, mainBranch, segments, length }] : [];
  });
}

function buildTree(width: number, height: number): Tree {
  const rng = mulberry32(0x51f15e);
  const mobile = width < 720;
  const cx = width / 2;
  const crownY = height * (mobile ? 0.5 : 0.618);
  const spread = mobile ? 20 : 29;
  const strokes = prepareCanopy(growCanopy(width, crownY, cx - spread, cx + spread, mobile, rng), cx, crownY, mobile);
  return {
    strokes,
    root: buildSignalRoot(strokes, cx, crownY, height, spread, mobile),
    cx,
    crownY,
    mobile
  };
}

function buildSignalRoot(
  strokes: CanopyStroke[],
  cx: number,
  crownY: number,
  height: number,
  spread: number,
  mobile: boolean
): RootFilament[] {
  // Leave space for the chat composer and the stacked links on narrow screens.
  const room = Math.max(18, height - crownY - (mobile ? 240 : 130));
  const drop = Math.min(128, height * (mobile ? 0.18 : 0.14), room * 0.64);
  const joint = { x: cx + spread * 0.16, y: crownY + drop };
  const joins = [-1, 0, 1].map(side => ({
    x: cx + side * spread,
    y: crownY + drop * (side < 0 ? 0.17 : side > 0 ? 0.24 : 0.14)
  }));
  const root: RootFilament[] = [];
  const joined = new Set<string>();
  // Extend the existing fan origins into three bundles without moving the canopy.
  for (const stroke of strokes) {
    if (stroke.depth !== (stroke.source === "extra" ? 1 : 0)) continue;
    const [start, next] = stroke.points;
    if (!next) continue;
    const key = `${start.x}:${start.y}`;
    if (joined.has(key)) continue;
    joined.add(key);
    const end = joins[stroke.source === "extra" ? 1 : start.x < cx ? 0 : 2];
    root.push({
      start,
      control: [
        { x: start.x + (start.x - next.x) * 0.65, y: start.y + (end.y - start.y) * 0.28 },
        { x: end.x, y: start.y + (end.y - start.y) * 0.62 }
      ],
      end,
      width: 0.55,
      alpha: 0.32
    });
  }

  joins.forEach((start, index) => {
    const side = index - 1;
    for (const strand of [-1, 0, 1]) {
      const core = strand === 0;
      root.push({
        start,
        control: [
          { x: start.x + spread * (side ? side * 0.16 - 0.15 : -0.38) + strand * 4, y: start.y + drop * 0.37 },
          { x: joint.x + spread * (side * 0.44 - 0.11) + strand * 2, y: joint.y - drop * 0.21 }
        ],
        end: joint,
        width: core ? (mobile ? 0.86 : 1.04) : 0.42,
        alpha: core ? 0.68 : 0.24
      });
    }
  });

  const reach = Math.min(height * 0.09, mobile ? 56 : 84, room * 0.33);
  for (const [lean, depth, alpha] of [
    [-1.12, 0.67, 0.37], [-0.62, 0.8, 0.26], [-0.12, 1, 0.33], [0.49, 0.68, 0.3], [0.95, 0.73, 0.23]
  ]) {
    const dx = reach * lean;
    const dy = reach * depth;
    root.push({
      start: joint,
      control: [
        { x: joint.x + dx * 0.12, y: joint.y + dy * 0.49 },
        { x: joint.x + dx * 0.72, y: joint.y + dy * 0.76 }
      ],
      end: { x: joint.x + dx, y: joint.y + dy },
      width: 0.62,
      alpha,
      fade: true
    });
  }
  return root;
}

function drawSignalRoot(ctx: CanvasRenderingContext2D, root: RootFilament[], grow: number) {
  const appear = Math.min(1, Math.max(0, (grow - 0.04) / 0.24));
  if (!appear) return;
  for (const { start, control: [a, b], end, width, alpha, fade } of root) {
    const color = `rgba(232, 232, 232, ${alpha * appear})`;
    if (fade) {
      const falloff = ctx.createLinearGradient(start.x, start.y, end.x, end.y);
      falloff.addColorStop(0, color);
      falloff.addColorStop(0.45, `rgba(232, 232, 232, ${alpha * appear * 0.45})`);
      falloff.addColorStop(1, "rgba(232, 232, 232, 0)");
      ctx.strokeStyle = falloff;
    } else {
      ctx.strokeStyle = color;
    }
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(start.x, start.y);
    ctx.bezierCurveTo(a.x, a.y, b.x, b.y, end.x, end.y);
    ctx.stroke();
  }
}

function drawStroke(ctx: CanvasRenderingContext2D, stroke: CanopyStroke, bendX: (point: WindPoint) => number) {
  const [first] = stroke.curves;
  if (!first) return;
  ctx.beginPath();
  ctx.moveTo(bendX(first.start), first.start.y);
  for (const curve of stroke.curves) appendCurve(ctx, curve, bendX);
  ctx.stroke();
}

function mix(a: Point, b: Point, progress: number): Point {
  return { x: a.x + (b.x - a.x) * progress, y: a.y + (b.y - a.y) * progress };
}

function signalBeat(paths: SignalPath[], elapsed: number): SignalBeat {
  const travel = 1380;
  const lit = 740;
  const step = travel + lit + 150;
  const tour = paths.length * step;
  if (!tour || elapsed < 1600) return { active: null };
  const t = (elapsed - 1600) % (tour + 1500);
  const path = paths[Math.floor(t / step)];
  if (!path) return { active: null };
  const local = t % step;
  if (local < travel) return { active: null, pulse: { path, progress: local / travel } };
  return { active: local < travel + lit ? path.id : null };
}

function appendCurve(ctx: CanvasRenderingContext2D, { control, end }: SignalCurve, bendX: (point: WindPoint) => number) {
  if (control) ctx.quadraticCurveTo(bendX(control), control.y, bendX(end), end.y);
  else ctx.lineTo(bendX(end), end.y);
}

function drawSignalBranches(ctx: CanvasRenderingContext2D, paths: SignalPath[], grow: number, bendX: (point: WindPoint) => number) {
  ctx.strokeStyle = `rgba(232, 232, 232, ${Math.max(0, grow - 0.28) * 0.47})`;
  ctx.lineWidth = mainBranchWidth;
  ctx.beginPath();
  for (const { mainBranch, segments } of paths) {
    if (!mainBranch) continue;
    const { start } = segments[0];
    ctx.moveTo(bendX(start), start.y);
    for (const segment of segments) appendCurve(ctx, segment, bendX);
  }
  ctx.stroke();
  for (const { mainBranch, lead } of paths) {
    if (mainBranch || !lead) continue;
    ctx.lineWidth = lead.width;
    ctx.beginPath();
    ctx.moveTo(bendX(lead.start), lead.start.y);
    appendCurve(ctx, lead, bendX);
    ctx.stroke();
  }
}

function drawSignal(ctx: CanvasRenderingContext2D, path: SignalPath, progress: number, mobile: boolean, tight: boolean, bendX: (point: WindPoint) => number) {
  const head = path.length * progress;
  const tail = Math.max(0, head - Math.min(path.length * 0.33, mobile ? 32 : 56));
  if (head - tail < 0.5) return;
  const pieces: SignalCurve[] = [];
  for (const segment of path.segments) {
    if (segment.distance >= head) break;
    if (segment.distance + segment.length <= tail) continue;
    const a = Math.max(0, (tail - segment.distance) / segment.length);
    const b = Math.min(1, (head - segment.distance) / segment.length);
    pieces.push(sliceCurve(segment, a, b));
  }
  if (!pieces.length) return;
  const from = pieces[0].start, to = pieces[pieces.length - 1].end;
  const core = ctx.createLinearGradient(bendX(from), from.y, bendX(to), to.y);
  core.addColorStop(0, "rgba(34, 197, 94, 0)");
  if (tight) core.addColorStop(0.18, "rgba(37, 238, 101, 0.78)");
  core.addColorStop(0.58, tight ? "rgba(72, 255, 131, 1)" : "rgba(74, 222, 128, 0.78)");
  core.addColorStop(1, "rgba(190, 255, 208, 0.98)");
  if (tight) {
    // Match the stroke underneath the pulse instead of drawing a glow outside it.
    ctx.strokeStyle = core;
    let width = 0;
    for (const piece of pieces) {
      if (piece.width !== width) {
        if (width) ctx.stroke();
        width = piece.width;
        ctx.lineWidth = width;
        ctx.beginPath();
        ctx.moveTo(bendX(piece.start), piece.start.y);
      }
      appendCurve(ctx, piece, bendX);
    }
    ctx.stroke();
    return;
  }
  ctx.beginPath();
  ctx.moveTo(bendX(from), from.y);
  for (const piece of pieces) appendCurve(ctx, piece, bendX);
  const glow = ctx.createLinearGradient(bendX(from), from.y, bendX(to), to.y);
  glow.addColorStop(0, "rgba(34, 197, 94, 0)");
  glow.addColorStop(0.55, "rgba(34, 197, 94, 0.18)");
  glow.addColorStop(1, "rgba(74, 222, 128, 0.40)");
  ctx.strokeStyle = glow;
  ctx.lineWidth = mobile ? 4.2 : 5.5;
  ctx.stroke();
  ctx.strokeStyle = core;
  ctx.lineWidth = mobile ? 1.45 : 1.95;
  ctx.stroke();
}

function drawTree(
  ctx: CanvasRenderingContext2D,
  tree: Tree,
  width: number,
  height: number,
  time: number,
  grow: number,
  paths: SignalPath[],
  pulse: SignalBeat["pulse"],
  animateWind: boolean,
) {
  ctx.clearRect(0, 0, width, height);
  const { strokes, root, cx, crownY, mobile } = tree;

  const halo = ctx.createRadialGradient(cx, crownY - height * 0.04, 4, cx, crownY - 8, width * (mobile ? 0.22 : 0.13));
  halo.addColorStop(0, "rgba(162, 184, 173, 0.09)");
  halo.addColorStop(1, "rgba(162, 184, 173, 0)");
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, width, height);

  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  drawSignalRoot(ctx, root, grow);
  const breeze = animateWind ? 0.84 + Math.sin(time / 2700) * 0.16 : 0;
  const windSin = Math.sin(time / 1250) * breeze;
  const windCos = Math.cos(time / 1250) * breeze;
  const bendX = (point: WindPoint) => point.x + point.windSinWeight * windSin + point.windCosWeight * windCos;
  for (const stroke of strokes) {
    if (stroke.birth > grow) continue;
    const appear = Math.min(1, (grow - stroke.birth) / 0.1);
    ctx.strokeStyle = `rgba(232, 232, 232, ${stroke.alpha * stroke.headerFade * appear})`;
    ctx.lineWidth = stroke.width;
    drawStroke(ctx, stroke, bendX);
  }

  drawSignalBranches(ctx, paths, grow, bendX);
  if (pulse) drawSignal(ctx, pulse.path, pulse.progress, mobile, width > 768, bendX);
}

export function HeroTree({ targetsRef, onArrival }: {
  targetsRef: RefObject<HTMLDivElement | null>;
  onArrival: (id: string | null) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const labels = Array.from(targetsRef.current?.querySelectorAll<HTMLElement>("[data-signal-target]") ?? []);
    let frame = 0;
    let running = true;
    let visible = true;
    let tree: Tree | null = null;
    let paths: SignalPath[] = [];
    let viewWidth = 0;
    let viewHeight = 0;
    let lastArrival: string | null = null;
    const started = performance.now();

    const paint = (time: number) => {
      if (!tree) return;
      const reduce = motion.matches;
      const elapsed = time - started;
      const grow = reduce ? 1 : Math.min(1, Math.max(0, elapsed / 1700));
      const beat = reduce ? { active: null } : signalBeat(paths, elapsed);
      if (beat.active !== lastArrival) {
        lastArrival = beat.active;
        onArrival(beat.active);
      }
      drawTree(ctx, tree, viewWidth, viewHeight, reduce ? 0 : time, grow, paths, beat.pulse, !reduce);
    };

    const resize = () => {
      if (!running) return;
      const rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (!tree || viewWidth !== rect.width || viewHeight !== rect.height) tree = buildTree(rect.width, rect.height);
      viewWidth = rect.width;
      viewHeight = rect.height;
      canvas.width = Math.max(1, Math.floor(rect.width * dpr));
      canvas.height = Math.max(1, Math.floor(rect.height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      paths = signalPaths(tree, labels.flatMap(label => {
        const id = label.dataset.signalTarget;
        const box = label.getBoundingClientRect();
        return id && box.width && box.height ? [{
          id, center: { x: box.left + box.width / 2 - rect.left, y: box.top + box.height / 2 - rect.top },
          halfWidth: box.width / 2, halfHeight: box.height / 2
        }] : [];
      }));
      paint(performance.now());
    };

    const tick = (time: number) => {
      if (!running || motion.matches) return;
      if (visible) paint(time);
      frame = window.requestAnimationFrame(tick);
    };

    const refreshMotion = () => {
      window.cancelAnimationFrame(frame);
      paint(performance.now());
      if (!motion.matches) frame = window.requestAnimationFrame(tick);
    };

    resize();
    const layout = new ResizeObserver(resize);
    layout.observe(canvas);
    labels.forEach(label => layout.observe(label));
    const viewport = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; });
    viewport.observe(canvas);
    window.addEventListener("resize", resize);
    motion.addEventListener("change", refreshMotion);
    if (!motion.matches) frame = window.requestAnimationFrame(tick);
    return () => {
      running = false;
      window.cancelAnimationFrame(frame);
      layout.disconnect();
      viewport.disconnect();
      window.removeEventListener("resize", resize);
      motion.removeEventListener("change", refreshMotion);
    };
  }, [onArrival, targetsRef]);

  return <canvas ref={canvasRef} className="ck-hero-tree" aria-hidden="true" />;
}
