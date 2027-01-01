"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import styles from "./kit.module.css";

function measureGrove(root: HTMLDivElement) {
  const bounds = root.getBoundingClientRect();
  const segments = root.querySelectorAll<SVGSVGElement>("svg[data-kit-stem]");
  if (!bounds.width || !bounds.height || !segments.length) return null;

  let path = "";
  let lastX = 0;
  let lastY = 0;
  for (const segment of segments) {
    const { width, height } = segment.viewBox.baseVal;
    const box = segment.getBoundingClientRect();
    const values = segment.dataset.kitStem?.split(" ").map(Number) ?? [];
    if (values.length !== 8 || values.some(value => !Number.isFinite(value)) || !width || !height || !box.width || !box.height) return null;

    const points = values.map((value, index) => index % 2 === 0
      ? box.left - bounds.left + value * box.width / width
      : box.top - bounds.top + value * box.height / height);
    if (path && Math.hypot(points[0] - lastX, points[1] - lastY) > 1) return null;
    if (!path) path = `M${points[0]} ${points[1]}`;
    path += "C" + points.slice(2).join(" ");
    [lastX, lastY] = points.slice(6);
  }

  return { path, viewBox: `0 0 ${bounds.width} ${bounds.height}` };
}

export function KitGrove({ children }: { children: ReactNode }) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [grove, setGrove] = useState<ReturnType<typeof measureGrove>>(null);

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root || typeof ResizeObserver === "undefined") return;
    const refresh = () => {
      const measured = measureGrove(root);
      setGrove(previous => previous?.path === measured?.path && previous?.viewBox === measured?.viewBox ? previous : measured);
    };
    refresh();
    const observer = new ResizeObserver(refresh);
    observer.observe(root);
    root.querySelectorAll("svg[data-kit-stem]").forEach(segment => observer.observe(segment));
    return () => observer.disconnect();
  }, []);

  return (
    <div className={styles.grove} data-joined={grove ? "true" : undefined} ref={rootRef}>
      {children}
      {grove && (
        <svg className={styles.joinedStem} viewBox={grove.viewBox} preserveAspectRatio="none" fill="none" aria-hidden="true" focusable="false">
          <path className={styles.groveFilament} transform="translate(2 0)" d={grove.path} />
          <path className={styles.groveStem} d={grove.path} />
          <path className={styles.joinedSignal} d={grove.path} pathLength="100" />
        </svg>
      )}
    </div>
  );
}
