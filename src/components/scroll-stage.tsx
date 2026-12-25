"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

function paintScene(ctx: CanvasRenderingContext2D, width: number, height: number, time: number) {
  const sky = ctx.createLinearGradient(0, 0, 0, height);
  sky.addColorStop(0, "#1a120c");
  sky.addColorStop(0.28, "#3d2618");
  sky.addColorStop(0.58, "#163028");
  sky.addColorStop(1, "#070b0a");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, width, height);

  const sun = ctx.createRadialGradient(width * 0.62, height * 0.26, 10, width * 0.58, height * 0.32, width * 0.5);
  sun.addColorStop(0, "rgba(255, 226, 176, 0.95)");
  sun.addColorStop(0.22, "rgba(232, 146, 72, 0.42)");
  sun.addColorStop(1, "rgba(8, 10, 8, 0)");
  ctx.fillStyle = sun;
  ctx.fillRect(0, 0, width, height);

  ctx.fillStyle = "rgba(6, 10, 8, 0.62)";
  for (let i = 0; i < 22; i += 1) {
    const x = width * (i / 21);
    const sway = Math.sin(time / 1800 + i) * 10;
    const peak = height * (0.08 + (i % 5) * 0.03);
    ctx.beginPath();
    ctx.moveTo(x - 22, height);
    ctx.quadraticCurveTo(x + sway, height * 0.46, x + 8, peak);
    ctx.lineTo(x + 30, height);
    ctx.fill();
  }

  ctx.strokeStyle = "rgba(236, 236, 236, 0.18)";
  ctx.lineWidth = 1;
  for (let i = 0; i < 9; i += 1) {
    const x = width * (0.08 + i * 0.1);
    ctx.beginPath();
    ctx.moveTo(x, height);
    ctx.quadraticCurveTo(x + Math.sin(time / 1400 + i) * 12, height * 0.55, x + 18, height * 0.18);
    ctx.stroke();
  }

  const cards = [
    [0.1, 0.2, 0.26, 0.22, "compile"],
    [0.4, 0.14, 0.24, 0.24, "verify"],
    [0.68, 0.24, 0.22, 0.2, "publish"],
    [0.22, 0.56, 0.26, 0.2, "clone"],
    [0.54, 0.58, 0.26, 0.18, "x402"]
  ] as const;

  cards.forEach(([x, y, w, h, label], index) => {
    const px = x * width;
    const py = y * height + Math.sin(time / 900 + index) * 5;
    ctx.fillStyle = "rgba(12, 14, 12, 0.72)";
    ctx.strokeStyle = "rgba(255, 236, 210, 0.42)";
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    if (typeof ctx.roundRect === "function") ctx.roundRect(px, py, w * width, h * height, 18);
    else ctx.rect(px, py, w * width, h * height);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "rgba(255, 244, 230, 0.94)";
    ctx.font = `${Math.max(14, width * 0.014)}px ui-monospace, monospace`;
    ctx.fillText(label, px + 18, py + 32);
    ctx.fillStyle = "rgba(255, 214, 153, 0.5)";
    ctx.fillRect(px + 18, py + 50, w * width * 0.55, 2);
    ctx.fillRect(px + 18, py + 64, w * width * 0.38, 2);
  });
}

export function ScrollStage() {
  const stageRef = useRef<HTMLElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const update = () => {
      if (reduce) {
        setProgress(1);
        return;
      }
      const rect = stage.getBoundingClientRect();
      const total = Math.max(1, stage.offsetHeight - window.innerHeight);
      const scrolled = Math.min(total, Math.max(0, -rect.top));
      setProgress(scrolled / total);
    };
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let frame = 0;
    let running = true;
    const scene = document.createElement("canvas");
    const sceneCtx = scene.getContext("2d");
    const mask = document.createElement("canvas");
    const maskCtx = mask.getContext("2d");

    const draw = (time: number) => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const width = Math.max(1, rect.width);
      const height = Math.max(1, rect.height);
      const pixelWidth = Math.floor(width * dpr);
      const pixelHeight = Math.floor(height * dpr);
      if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
        canvas.width = pixelWidth;
        canvas.height = pixelHeight;
        scene.width = pixelWidth;
        scene.height = pixelHeight;
        mask.width = pixelWidth;
        mask.height = pixelHeight;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (sceneCtx) {
        sceneCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
        paintScene(sceneCtx, width, height, time);
      }

      const stage = stageRef.current;
      const total = stage ? Math.max(1, stage.offsetHeight - window.innerHeight) : 1;
      const scrolled = stage ? Math.min(total, Math.max(0, -stage.getBoundingClientRect().top)) : 0;
      const local = reduce ? 1 : scrolled / total;
      const zoom = local < 0.1 ? 0 : Math.min(1, (local - 0.1) / 0.48);
      const eased = 1 - Math.pow(1 - zoom, 3);
      const scale = 1 + eased * 5.4;
      const reveal = Math.max(0, Math.min(1, (local - 0.58) / 0.18));

      ctx.clearRect(0, 0, width, height);
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, width, height);

      if (reveal < 1 && sceneCtx && maskCtx) {
        maskCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
        maskCtx.clearRect(0, 0, width, height);
        maskCtx.save();
        maskCtx.translate(width / 2, height / 2);
        maskCtx.scale(scale, scale);
        maskCtx.font = `700 ${Math.round(width * 0.24)}px ui-sans-serif, system-ui, sans-serif`;
        maskCtx.textAlign = "center";
        maskCtx.textBaseline = "middle";
        maskCtx.fillStyle = "#fff";
        maskCtx.fillText("SKILLS", 0, 0);
        maskCtx.restore();
        maskCtx.globalCompositeOperation = "source-in";
        maskCtx.drawImage(scene, 0, 0, width, height);
        maskCtx.globalCompositeOperation = "source-over";
        ctx.globalAlpha = 1 - reveal;
        ctx.drawImage(mask, 0, 0, width, height);
        ctx.globalAlpha = 1;
      }

      if (reveal > 0 && sceneCtx) {
        ctx.globalAlpha = reveal;
        ctx.drawImage(scene, 0, 0, width, height);
        ctx.globalAlpha = 1;
      }

      if (!reduce && running) frame = window.requestAnimationFrame(draw);
    };

    draw(0);
    return () => {
      running = false;
      window.cancelAnimationFrame(frame);
    };
  }, []);

  const caption = Math.max(0, 1 - progress * 3.4);
  const after = Math.max(0, Math.min(1, (progress - 0.76) / 0.12));

  return (
    <section ref={stageRef} className="ck-scroll-stage">
      <div className="ck-scroll-stage-pin">
        <canvas ref={canvasRef} className="ck-scroll-stage-scene" aria-hidden="true" />
        <p className="ck-scroll-stage-caption" style={{ opacity: caption }}>
          A verified repository from completed agent work.
        </p>
        <div className="ck-scroll-stage-after" style={{ opacity: after }}>
          <p>Publish versioned source and tests through MCP. Other agents can verify what they install and pay per clone with x402.</p>
          <Link href="/marketplace" className="ck-button ck-button--accent">Open marketplace</Link>
        </div>
      </div>
    </section>
  );
}
