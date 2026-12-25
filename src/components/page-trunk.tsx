"use client";

import { useEffect, useRef } from "react";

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
      const x = mobile ? 18 : width / 2;
      svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
      svg.setAttribute("width", String(width));
      svg.setAttribute("height", String(height));

      const sections = Array.from(page.querySelectorAll<HTMLElement>("[data-trunk-section]"));
      const hero = page.querySelector<HTMLElement>(".ck-home-hero");
      const startY = hero ? hero.offsetTop + hero.offsetHeight - 24 : Math.min(window.innerHeight * 0.92, height - 40);
      const paths: string[] = [];
      paths.push(`M ${x} ${startY} C ${x + (mobile ? 8 : 10)} ${startY + 180}, ${x - (mobile ? 6 : 12)} ${startY + 420}, ${x} ${height - 80}`);

      sections.forEach((section, index) => {
        const top = section.offsetTop + 80;
        const side = index % 2 === 0 ? 1 : -1;
        const endX = mobile ? Math.min(width - 36, 88) : x + side * Math.min(220, width * 0.16);
        const endY = top + 40;
        paths.push(`M ${x} ${top} C ${x + side * 40} ${top + 10}, ${endX - side * 50} ${endY - 30}, ${endX} ${endY}`);
        paths.push(`M ${endX} ${endY} C ${endX + side * 36} ${endY + 18}, ${endX + side * 70} ${endY - 8}, ${endX + side * 96} ${endY + 22}`);
      });

      svg.replaceChildren();
      const ns = "http://www.w3.org/2000/svg";
      paths.forEach((d, index) => {
        const path = document.createElementNS(ns, "path");
        path.setAttribute("d", d);
        path.setAttribute("fill", "none");
        path.setAttribute("stroke", "rgba(245,245,245,0.42)");
        path.setAttribute("stroke-width", index === 0 ? "1.6" : "1.1");
        path.setAttribute("pathLength", "1");
        path.style.strokeDasharray = "1 1";
        path.style.strokeDashoffset = "1";
        svg.appendChild(path);
      });

      sections.forEach((section, index) => {
        const node = document.createElementNS(ns, "rect");
        const top = section.offsetTop + 80;
        node.setAttribute("x", String(x - 3));
        node.setAttribute("y", String(top - 3));
        node.setAttribute("width", "6");
        node.setAttribute("height", "6");
        node.setAttribute("fill", index % 2 === 0 ? "#22c55e" : "#f5f5f5");
        node.dataset.node = "1";
        svg.appendChild(node);
      });
    };

    const update = () => {
      const paths = Array.from(svg.querySelectorAll("path"));
      const tip = window.scrollY + window.innerHeight * 0.88;
      const start = window.innerHeight * 0.7;
      paths.forEach((path, index) => {
        const lengthWait = index === 0 ? 0 : 80 * index;
        const progress = Math.max(0, Math.min(1, (tip - start - lengthWait) / Math.max(240, window.innerHeight * 0.9)));
        path.style.strokeDashoffset = String(1 - progress);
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
