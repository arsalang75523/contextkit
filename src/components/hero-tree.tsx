"use client";

import { useEffect, useRef } from "react";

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
type CanopyStroke = Omit<Stroke, "points"> & { points: WindPoint[]; headerFade: number };
type CurrentSegment = { end: WindPoint; control?: WindPoint; distance: number; length: number };
type CurrentCurve = { start: WindPoint; end: WindPoint; control?: WindPoint };
type BranchPath = { start: WindPoint; segments: CurrentSegment[]; length: number };
type BranchArm = { path: BranchPath; offshoots: BranchPath[] };
type BranchCurrent = { stem: BranchPath; arms: [BranchArm, BranchArm] };
type CurrentTiming = { start: number; fork: number; offshoots: number; end: number };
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
  currents: BranchCurrent[];
  currentTiming: CurrentTiming | null;
  root: RootFilament[];
  cx: number;
  crownY: number;
  mobile: boolean;
};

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
  const innerReach = mobile ? 72 : 118;
  return strokes.flatMap((stroke) => {
    if (stroke.source !== "fan") return [stroke];
    // Drop the leftmost drooping limb that sits below the crown.
    if (stroke.fanIndex === 0) return [];
    if (stroke.fanIndex !== 1) return [stroke];
    const maxY = Math.max(...stroke.points.map((point) => point.y));
    // Drop the two drooping continuations of the next lower-left limb.
    if (maxY > crownY + 6) return [];
    if (stroke.depth !== 0) return [stroke];
    // Keep the inner stub that feeds the remaining canopy, and clip the long horizontal extra branch.
    const kept = stroke.points.filter((point) => point.x >= left - innerReach);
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
    return { ...stroke, points, headerFade };
  });
}

function branchTipClearance(height: number) {
  return Math.min(96, height * 0.22);
}

function mixWind(a: WindPoint, b: WindPoint, t: number): WindPoint {
  return {
    ...mix(a, b, t),
    windSinWeight: a.windSinWeight + (b.windSinWeight - a.windSinWeight) * t,
    windCosWeight: a.windCosWeight + (b.windCosWeight - a.windCosWeight) * t
  };
}

function strokeCurves({ points }: CanopyStroke): CurrentCurve[] {
  return points.slice(1).map((point, index) => {
    const next = points[index + 2];
    return {
      start: index ? mixWind(points[index], point, 0.5) : points[0],
      control: next ? point : undefined,
      end: next ? mixWind(point, next, 0.5) : point
    };
  });
}

// Range bounds use a curve index plus a fractional position inside that curve.
function curveRange(curves: CurrentCurve[], from: number, to: number): CurrentCurve[] {
  return curves.flatMap((curve, index) => {
    const a = Math.max(0, from - index);
    const b = Math.min(1, to - index);
    if (b <= a) return [];
    if (a === 0 && b === 1) return [curve];
    if (!curve.control) return [{ start: mixWind(curve.start, curve.end, a), end: mixWind(curve.start, curve.end, b) }];
    const left = mixWind(curve.start, curve.control, b);
    const end = mixWind(left, mixWind(curve.control, curve.end, b), b);
    const control = mixWind(left, end, a / b);
    const start = mixWind(mixWind(curve.start, left, a / b), control, a / b);
    return [{ start, control, end }];
  });
}

function measureCurrent(curves: CurrentCurve[]): BranchPath {
  let length = 0;
  const segments = curves.map(({ start, control, end }) => {
    const span = Math.hypot(end.x - start.x, end.y - start.y);
    const segment = { control, end, distance: length, length: span };
    length += span;
    return segment;
  });
  return { start: curves[0].start, segments, length };
}

function prepareBranchCurrents(strokes: CanopyStroke[], width: number, height: number, mobile: boolean): BranchCurrent[] {
  const joins = new Map<string, CanopyStroke[]>();
  const joinKey = (fan: number, depth: number, point: Point) => `${fan}:${depth}:${point.x}:${point.y}`;
  for (const stroke of strokes) {
    if (stroke.source !== "fan" || stroke.fanIndex === undefined || !stroke.depth) continue;
    const key = joinKey(stroke.fanIndex, stroke.depth, stroke.points[0]);
    const atJoint = joins.get(key);
    if (atJoint) atJoint.push(stroke);
    else joins.set(key, [stroke]);
  }

  const tipOf = (stroke: CanopyStroke) => stroke.points[stroke.points.length - 1];
  function outgoing(stroke: CanopyStroke, point: Point) {
    if (stroke.fanIndex === undefined || stroke.depth === undefined) return [];
    return joins.get(joinKey(stroke.fanIndex, stroke.depth + 1, point)) ?? [];
  }

  function forkAtTip(fanIndex: number) {
    const stem = strokes.find(stroke => stroke.source === "fan" && stroke.fanIndex === fanIndex && stroke.depth === 0);
    if (!stem) return null;
    const arms = [...outgoing(stem, tipOf(stem))].sort((a, b) => tipOf(a).y - tipOf(b).y);
    if (arms.length < 2) return null;
    return { stem: strokeCurves(stem), upper: arms[0], lower: arms[1] };
  }

  const compact = width < 365 || height < 640;
  const left = forkAtTip(mobile ? 3 : 4);
  const right = forkAtTip(mobile ? (compact ? 6 : 7) : 16);
  if (!left || !right) return [];

  const leftStop = mobile ? (compact ? 0.59 : 0.93) : 0.94;
  const rightStop = mobile ? (compact ? 0.53 : 0.94) : 0.96;
  const isVisible = (point: Point) => point.x > 4 && point.x < width - 4 &&
    point.y > branchTipClearance(height) + height * 0.04;
  function makeArm(stroke: CanopyStroke, stop: number, route = strokeCurves(stroke)): BranchArm {
    const marked = measureCurrent(curveRange(route, 0, route.length * stop));
    const children = outgoing(stroke, tipOf(stroke));
    if (children.length !== 3 || !isVisible(tipOf(stroke))) return { path: marked, offshoots: [] };

    const next = children.map(child => {
      const curves = strokeCurves(child);
      const joint = child.points.findIndex((point, index) => index > 0 && outgoing(child, point).length > 0);
      // Interior shoots start at a control point; stop on the curve at that joint.
      const end = joint < 0 || joint === child.points.length - 1 ? curves.length : joint === 1 ? 2 / 3 : joint - 0.5;
      return curveRange(curves, 0, end);
    });
    if (next.some(curves => !curves.length || !isVisible(curves[curves.length - 1].end))) return { path: marked, offshoots: [] };
    return { path: measureCurrent(route), offshoots: next.map(measureCurrent) };
  }

  let lowerRight = makeArm(right.lower, rightStop);
  const rise = !mobile ? forkAtTip(17)?.upper : undefined;
  if (rise) {
    // The marked lower-right route changes limbs at their visible crossing.
    // These fractions identify the crossing in the seeded desktop canopy.
    const curves = strokeCurves(rise);
    const route = [...curveRange(strokeCurves(right.lower), 0, 14.0067), ...curveRange(curves, 10.2825, curves.length)];
    lowerRight = makeArm(rise, 1, route);
  }
  return [
    { stem: measureCurrent(left.stem), arms: [makeArm(left.upper, leftStop), makeArm(left.lower, mobile ? leftStop : 0.952)] },
    { stem: measureCurrent(right.stem), arms: [makeArm(right.upper, rightStop), lowerRight] }
  ];
}

function buildTree(width: number, height: number): Tree {
  const rng = mulberry32(0x51f15e);
  const mobile = width < 720;
  const cx = width / 2;
  const crownY = height * (mobile ? 0.5 : 0.618);
  const spread = mobile ? 20 : 29;
  const strokes = prepareCanopy(growCanopy(width, crownY, cx - spread, cx + spread, mobile, rng), cx, crownY, mobile);
  const currents = prepareBranchCurrents(strokes, width, height, mobile);
  return {
    strokes,
    currents,
    currentTiming: getCurrentTiming(currents, height),
    root: buildSignalRoot(strokes, cx, crownY, height, spread, mobile),
    cx,
    crownY,
    mobile
  };
}

function getCurrentTiming(currents: BranchCurrent[], height: number): CurrentTiming | null {
  if (!currents.length) return null;
  const arms = currents.flatMap(current => current.arms);
  const offshoots = arms.flatMap(arm => arm.offshoots);
  const tips = (offshoots.length ? offshoots : arms.map(arm => arm.path))
    .map(path => path.segments[path.segments.length - 1].end.y);
  const start = height * 0.006;
  const headerInset = Math.min(64, height * 0.12);
  const visibleTravel = Math.max(4, Math.min(...tips) - headerInset - start);
  // Reach every split while the upper tips are still visible; finish as the lowest lit tip leaves.
  const end = Math.max(start + visibleTravel, Math.max(...tips) - headerInset);
  return {
    start,
    fork: start + visibleTravel * (offshoots.length ? 0.45 : 0.57),
    offshoots: offshoots.length ? start + visibleTravel * 0.79 : end,
    end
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
  const points = stroke.points;
  if (points.length < 2) return;
  ctx.beginPath();
  ctx.moveTo(bendX(points[0]), points[0].y);
  let x = bendX(points[1]);
  for (let i = 1; i < points.length - 1; i += 1) {
    const nextX = bendX(points[i + 1]);
    const midY = (points[i].y + points[i + 1].y) / 2;
    ctx.quadraticCurveTo(x, points[i].y, (x + nextX) / 2, midY);
    x = nextX;
  }
  ctx.lineTo(x, points[points.length - 1].y);
  ctx.stroke();
}

function mix(a: Point, b: Point, progress: number): Point {
  return { x: a.x + (b.x - a.x) * progress, y: a.y + (b.y - a.y) * progress };
}

function drawCurrentPath(
  ctx: CanvasRenderingContext2D,
  path: BranchPath,
  progress: number,
  strength: number,
  head: number,
  mobile: boolean,
  bendX: (point: WindPoint) => number
) {
  const distance = path.length * progress;
  if (distance <= 0) return;
  const from = { x: bendX(path.start), y: path.start.y };
  let to = from;
  ctx.beginPath();
  ctx.moveTo(from.x, from.y);
  for (const segment of path.segments) {
    if (segment.distance >= distance) break;
    const end = { x: bendX(segment.end), y: segment.end.y };
    const t = Math.min(1, (distance - segment.distance) / segment.length);
    if (segment.control) {
      const control = { x: bendX(segment.control), y: segment.control.y };
      const first = t === 1 ? control : mix(to, control, t);
      to = t === 1 ? end : mix(first, mix(control, end, t), t);
      ctx.quadraticCurveTo(first.x, first.y, to.x, to.y);
    } else {
      to = t === 1 ? end : mix(to, end, t);
      ctx.lineTo(to.x, to.y);
    }
  }

  const glow = ctx.createLinearGradient(from.x, from.y, to.x, to.y);
  glow.addColorStop(0, `rgba(34, 197, 94, ${strength * 0.08})`);
  glow.addColorStop(0.75, `rgba(34, 197, 94, ${strength * 0.15})`);
  glow.addColorStop(1, `rgba(74, 222, 128, ${strength * (0.17 + head * 0.13)})`);
  ctx.strokeStyle = glow;
  ctx.lineWidth = mobile ? 4 : 5.2;
  ctx.stroke();

  const core = ctx.createLinearGradient(from.x, from.y, to.x, to.y);
  core.addColorStop(0, `rgba(34, 197, 94, ${strength * 0.23})`);
  core.addColorStop(0.66, `rgba(34, 197, 94, ${strength * 0.51})`);
  core.addColorStop(1, `rgba(182, 255, 202, ${strength * (0.55 + head * 0.39)})`);
  ctx.strokeStyle = core;
  ctx.lineWidth = mobile ? 1.05 : 1.4;
  ctx.stroke();
}

function drawBranchCurrents(
  ctx: CanvasRenderingContext2D,
  tree: Tree,
  width: number,
  height: number,
  scroll: number,
  grow: number,
  bendX: (point: WindPoint) => number
) {
  const timing = tree.currentTiming;
  if (!timing || scroll <= timing.start || scroll >= height || grow <= 0.32) return;
  const phase = (from: number, to: number) => Math.max(0, Math.min(1, (scroll - from) / (to - from)));
  const stemProgress = phase(timing.start, timing.fork);
  const armProgress = phase(timing.fork, timing.offshoots);
  const offshootPhase = timing.offshoots < timing.end ? phase(timing.offshoots, timing.end) : 0;
  const offshootProgress = 1 - (1 - offshootPhase) ** 2;
  const strength = Math.min(1, (grow - 0.32) / 0.18) * Math.min(1, stemProgress / 0.16);

  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, width, tree.crownY);
  ctx.clip();
  for (const { stem, arms } of tree.currents) {
    drawCurrentPath(ctx, stem, stemProgress, strength, Math.max(0, 1 - armProgress * 8), tree.mobile, bendX);
    for (const { path, offshoots } of arms) {
      drawCurrentPath(ctx, path, armProgress, strength, offshoots.length ? Math.max(0, 1 - offshootProgress * 8) : 1, tree.mobile, bendX);
      for (const offshoot of offshoots) drawCurrentPath(ctx, offshoot, offshootProgress, strength, 1, tree.mobile, bendX);
    }
  }
  ctx.restore();
}

function drawTree(
  ctx: CanvasRenderingContext2D,
  tree: Tree,
  width: number,
  height: number,
  time: number,
  grow: number,
  scroll: number,
  animateWind: boolean
) {
  ctx.clearRect(0, 0, width, height);
  const { strokes, root, cx, crownY, mobile } = tree;
  const lift = Math.min(1, scroll / Math.max(1, height * 0.42));

  const halo = ctx.createRadialGradient(cx, crownY - height * 0.04, 4, cx, crownY - 8, width * (mobile ? 0.22 : 0.13));
  halo.addColorStop(0, `rgba(34, 197, 94, ${0.22 + lift * 0.18})`);
  halo.addColorStop(0.55, `rgba(34, 197, 94, ${0.06 + lift * 0.06})`);
  halo.addColorStop(1, "rgba(34, 197, 94, 0)");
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

  if (animateWind) drawBranchCurrents(ctx, tree, width, height, scroll, grow, bendX);
}

export function HeroTree() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let frame = 0;
    let running = true;
    let tree: Tree | null = null;
    let viewWidth = 0;
    let viewHeight = 0;
    let scrollY = window.scrollY;
    const started = performance.now();

    const paint = (time: number) => {
      if (!tree) return;
      const grow = reduce ? 1 : Math.min(1, (time - started) / 1700);
      drawTree(ctx, tree, viewWidth, viewHeight, reduce ? 0 : time, grow, scrollY, !reduce);
    };

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      viewWidth = rect.width;
      viewHeight = rect.height;
      canvas.width = Math.max(1, Math.floor(rect.width * dpr));
      canvas.height = Math.max(1, Math.floor(rect.height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      tree = buildTree(rect.width, rect.height);
      paint(performance.now());
    };

    const onScroll = () => {
      scrollY = window.scrollY;
    };

    const tick = (time: number) => {
      if (!running) return;
      paint(time);
      frame = window.requestAnimationFrame(tick);
    };

    resize();
    window.addEventListener("resize", resize);
    window.addEventListener("scroll", onScroll, { passive: true });
    if (!reduce) frame = window.requestAnimationFrame(tick);
    return () => {
      running = false;
      window.cancelAnimationFrame(frame);
      window.removeEventListener("resize", resize);
      window.removeEventListener("scroll", onScroll);
    };
  }, []);

  return <canvas ref={canvasRef} className="ck-hero-tree" aria-hidden="true" />;
}
