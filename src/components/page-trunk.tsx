"use client";

import { useEffect, useRef } from "react";

function wobble(x: number, y: number, amount: number) {
  return x + Math.sin(y * 0.0058) * amount + Math.sin(y * 0.015) * amount * 0.46 + Math.sin(y * 0.037) * amount * 0.18;
}

export function PageTrunk() {
  const svgRef = useRef<SVGSVGElement>(null);

  useEffect(() => {
    const svg = svgRef.current;
    const page = svg?.closest(".ck-home-page");
    if (!svg || !(page instanceof HTMLElement)) return;

    const draw = () => {
      const height = Math.max(page.scrollHeight, window.innerHeight);
      const width = page.clientWidth;
      const mobile = width < 768;
      const baseX = mobile ? 16 : width / 2;
      svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
      svg.setAttribute("width", String(width));
      svg.setAttribute("height", String(height));

      const composer = page.querySelector<HTMLElement>(".ck-hero-composer");
      const close = page.querySelector<HTMLElement>(".ck-home-close");
      const pageTop = page.getBoundingClientRect().top + window.scrollY;
      const startY = composer
        ? composer.getBoundingClientRect().bottom + window.scrollY - pageTop + 2
        : window.innerHeight;
      const endY = close ? Math.max(startY + 80, close.offsetTop - 18) : height - 36;
      const sections = Array.from(page.querySelectorAll<HTMLElement>("[data-trunk-section]")).filter(
        (section) => !section.classList.contains("ck-scroll-stage")
      );
      const ns = "http://www.w3.org/2000/svg";
      svg.replaceChildren();

      const strands = mobile ? [-2.6, -1.2, 0.2, 1.6, 2.8] : [-6.4, -4.6, -2.8, -1.1, 0.6, 2.4, 4.2, 5.8];
      strands.forEach((offset, strandIndex) => {
        const spine: string[] = [`M ${wobble(baseX + offset, startY, mobile ? 2.8 : 7.2)} ${startY}`];
        for (let y = startY + 5; y <= endY; y += 5) {
          spine.push(`L ${wobble(baseX + offset, y, mobile ? 3.2 : 8.4)} ${y}`);
        }
        const spinePath = document.createElementNS(ns, "path");
        spinePath.setAttribute("d", spine.join(" "));
        spinePath.setAttribute("fill", "none");
        spinePath.setAttribute(
          "stroke",
          strandIndex === Math.floor(strands.length / 2) ? "rgba(245,245,245,0.92)" : "rgba(245,245,245,0.34)"
        );
        spinePath.setAttribute("stroke-width", mobile ? "0.8" : strandIndex === Math.floor(strands.length / 2) ? "1.15" : "0.7");
        spinePath.setAttribute("pathLength", "1");
        spinePath.dataset.kind = "spine";
        spinePath.style.strokeDasharray = "1 1";
        spinePath.style.strokeDashoffset = "1";
        svg.appendChild(spinePath);
      });

      sections.forEach((section, index) => {
        const top = Math.max(startY + 36, section.offsetTop + 28);
        if (top > endY - 40) return;
        const side = index % 2 === 0 ? 1 : -1;
        const nodeX = wobble(baseX, top, mobile ? 1.5 : 3.6);
        const reach = mobile ? 22 : Math.min(520, width * 0.34);
        const addBranch = (d: string, stroke: string, strokeWidth: string, y: number) => {
          const path = document.createElementNS(ns, "path");
          path.setAttribute("d", d);
          path.setAttribute("fill", "none");
          path.setAttribute("stroke", stroke);
          path.setAttribute("stroke-width", strokeWidth);
          path.setAttribute("pathLength", "1");
          path.dataset.kind = "branch";
          path.dataset.y = String(y);
          path.style.strokeDasharray = "1 1";
          path.style.strokeDashoffset = "1";
          svg.appendChild(path);
        };

        addBranch(
          `M ${nodeX} ${top} C ${nodeX + side * 86} ${top - 62}, ${nodeX + side * reach * 0.52} ${top - 8}, ${nodeX + side * reach} ${top + 36}`,
          "rgba(245,245,245,0.78)",
          "0.95",
          top
        );
        addBranch(
          `M ${nodeX} ${top + 12} C ${nodeX + side * 42} ${top + 48}, ${nodeX + side * reach * 0.64} ${top + 22}, ${nodeX + side * reach * 0.9} ${top + 108}`,
          "rgba(245,245,245,0.46)",
          "0.75",
          top + 8
        );
        addBranch(
          `M ${nodeX} ${top + 18} C ${nodeX - side * 72} ${top - 22}, ${nodeX - side * reach * 0.4} ${top + 18}, ${nodeX - side * reach * 0.72} ${top + 98}`,
          "rgba(245,245,245,0.38)",
          "0.8",
          top + 8
        );
        addBranch(
          `M ${nodeX + side * 1.4} ${top + 20} C ${nodeX + side * 8} ${top + 150}, ${nodeX - side * 6} ${top + 250}, ${nodeX + side * 2} ${top + 340}`,
          "rgba(245,245,245,0.22)",
          "0.62",
          top + 12
        );

        const hairs = mobile ? 3 : 5;
        for (let hair = 0; hair < hairs; hair += 1) {
          const hx = nodeX + side * (reach * (0.22 + hair * 0.13));
          const hy = top - 4 + hair * 7;
          const drop = 36 + hair * 16;
          addBranch(
            `M ${hx} ${hy} C ${hx + side * 1.2} ${hy + drop * 0.45}, ${hx - side * 1.2} ${hy + drop * 0.75}, ${hx} ${hy + drop}`,
            "rgba(245,245,245,0.28)",
            "0.6",
            top + 8
          );
        }

        const node = document.createElementNS(ns, "rect");
        node.setAttribute("x", String(nodeX - 3));
        node.setAttribute("y", String(top - 3));
        node.setAttribute("width", "6");
        node.setAttribute("height", "6");
        node.setAttribute("fill", "#f5f5f5");
        node.dataset.node = "1";
        node.dataset.y = String(top);
        node.style.opacity = "0";
        svg.appendChild(node);

        const spark = document.createElementNS(ns, "circle");
        spark.setAttribute("cx", String(nodeX + side * reach * 0.58));
        spark.setAttribute("cy", String(top - 10));
        spark.setAttribute("r", "2.7");
        spark.setAttribute("fill", "#22c55e");
        spark.dataset.node = "1";
        spark.dataset.y = String(top);
        spark.style.opacity = "0";
        svg.appendChild(spark);
      });
    };

    const update = () => {
      const tip = window.scrollY + window.innerHeight * 0.96;
      svg.querySelectorAll<SVGPathElement>("path[data-kind='spine']").forEach((spine) => {
        const start = Number(spine.getPointAtLength(0).y || window.innerHeight);
        const length = spine.getTotalLength();
        const endPoint = spine.getPointAtLength(length);
        const end = Math.max(start + 1, endPoint.y);
        const progress = Math.max(0, Math.min(1, (tip - start) / (end - start)));
        spine.style.strokeDashoffset = String(1 - progress);
      });
      svg.querySelectorAll<SVGPathElement>("path[data-kind='branch']").forEach((path) => {
        const y = Number(path.dataset.y || 0);
        const progress = Math.max(0, Math.min(1, (tip - y) / 260));
        path.style.strokeDashoffset = String(1 - progress);
      });
      svg.querySelectorAll<SVGElement>("[data-node]").forEach((node) => {
        const y = Number(node.dataset.y || 0);
        node.style.opacity = tip > y ? "1" : "0";
      });
    };

    draw();
    update();
    const resize = () => {
      draw();
      update();
    };
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", resize);
    const observer = new ResizeObserver(resize);
    observer.observe(page);
    return () => {
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", resize);
      observer.disconnect();
    };
  }, []);

  return <svg ref={svgRef} className="ck-page-trunk" aria-hidden="true" />;
}
