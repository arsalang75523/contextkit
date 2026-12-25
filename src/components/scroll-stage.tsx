"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

export function ScrollStage() {
  const stageRef = useRef<HTMLElement>(null);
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

  const scale = 1 + Math.min(progress, 0.45) * 3.2;
  const caption = Math.max(0, 1 - progress * 3);
  const wordOpacity = progress < 0.5 ? 1 : Math.max(0, 1 - (progress - 0.5) / 0.16);
  const after = Math.max(0, Math.min(1, (progress - 0.68) / 0.14));

  return (
    <section ref={stageRef} className="ck-scroll-stage" data-trunk-section>
      <div className="ck-scroll-stage-pin">
        <div className="ck-scroll-stage-word" style={{ transform: `scale(${scale})`, opacity: wordOpacity }}>
          SKILLS
        </div>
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
