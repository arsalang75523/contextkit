"use client";

import { useEffect, useRef } from "react";

type Branch = {
  x: number;
  y: number;
  angle: number;
  length: number;
  width: number;
  depth: number;
};

function drawTree(ctx: CanvasRenderingContext2D, width: number, height: number, time: number) {
  ctx.clearRect(0, 0, width, height);
  const mobile = width < 720;
  const originX = width / 2;
  const originY = height * (mobile ? 0.58 : 0.68);
  const sway = Math.sin(time / 1800) * 0.012;

  const glow = ctx.createRadialGradient(originX, originY - height * 0.28, 8, originX, originY - height * 0.22, width * 0.28);
  glow.addColorStop(0, "rgba(34, 197, 94, 0.22)");
  glow.addColorStop(1, "rgba(34, 197, 94, 0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);

  function branch(node: Branch) {
    const nextX = node.x + Math.cos(node.angle + sway * (node.depth + 1)) * node.length;
    const nextY = node.y + Math.sin(node.angle + sway * (node.depth + 1)) * node.length;
    ctx.beginPath();
    ctx.moveTo(node.x, node.y);
    ctx.lineTo(nextX, nextY);
    ctx.strokeStyle = `rgba(245, 245, 245, ${Math.max(0.18, 0.92 - node.depth * 0.1)})`;
    ctx.lineWidth = node.width;
    ctx.lineCap = "round";
    ctx.stroke();

    if (node.depth > 1 && node.depth < 6) {
      ctx.fillStyle = "rgba(245, 245, 245, 0.55)";
      ctx.fillRect(nextX - 1, nextY - 1, 2, 2);
    }

    if (node.depth >= (mobile ? 7 : 9) || node.length < 6) {
      ctx.beginPath();
      ctx.arc(nextX, nextY, 1.1, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(245, 245, 245, 0.7)";
      ctx.fill();
      return;
    }

    const spread = 0.42 + (node.depth % 3) * 0.08;
    branch({ x: nextX, y: nextY, angle: node.angle - spread, length: node.length * 0.78, width: Math.max(0.55, node.width * 0.7), depth: node.depth + 1 });
    branch({ x: nextX, y: nextY, angle: node.angle + spread * 0.94, length: node.length * 0.75, width: Math.max(0.55, node.width * 0.68), depth: node.depth + 1 });
    if (node.depth < 5) {
      branch({ x: nextX, y: nextY, angle: node.angle + (node.depth % 2 === 0 ? -0.12 : 0.16), length: node.length * 0.7, width: Math.max(0.45, node.width * 0.52), depth: node.depth + 1 });
    }
  }

  const trunkGap = mobile ? 12 : 18;
  const trunkHeight = mobile ? height * 0.16 : height * 0.2;
  for (const side of [-1, 1]) {
    const baseX = originX + side * trunkGap;
    ctx.beginPath();
    ctx.moveTo(baseX, originY + trunkHeight);
    ctx.lineTo(baseX, originY);
    ctx.strokeStyle = "rgba(245, 245, 245, 0.92)";
    ctx.lineWidth = mobile ? 2.4 : 3.2;
    ctx.stroke();
    for (let i = 0; i < 28; i += 1) {
      const y = originY + 6 + i * (trunkHeight / 28);
      ctx.fillStyle = "rgba(245, 245, 245, 0.5)";
      ctx.fillRect(baseX - 1, y, 2, 2);
    }
    branch({
      x: baseX,
      y: originY,
      angle: -Math.PI / 2 + side * 0.22,
      length: mobile ? height * 0.11 : height * 0.13,
      width: mobile ? 1.8 : 2.6,
      depth: 0
    });
    branch({
      x: baseX,
      y: originY + trunkHeight * 0.15,
      angle: -Math.PI / 2 + side * 0.85,
      length: mobile ? height * 0.08 : height * 0.1,
      width: mobile ? 1.2 : 1.6,
      depth: 1
    });
  }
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

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.floor(rect.width * dpr));
      canvas.height = Math.max(1, Math.floor(rect.height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawTree(ctx, rect.width, rect.height, reduce ? 0 : performance.now());
    };

    const tick = (time: number) => {
      if (!running) return;
      const rect = canvas.getBoundingClientRect();
      drawTree(ctx, rect.width, rect.height, time);
      frame = window.requestAnimationFrame(tick);
    };

    resize();
    window.addEventListener("resize", resize);
    if (!reduce) frame = window.requestAnimationFrame(tick);
    return () => {
      running = false;
      window.cancelAnimationFrame(frame);
      window.removeEventListener("resize", resize);
    };
  }, []);

  return <canvas ref={canvasRef} className="ck-hero-tree" aria-hidden="true" />;
}
