"use client";

import { Github, Star } from "lucide-react";
import { useEffect, useState } from "react";
import { MobileNavigation } from "@/components/mobile-navigation";
import { SiteNavigation } from "@/components/site-navigation";

const compactNumber = new Intl.NumberFormat("en-US", { notation: "compact" });

export function GitHubNavigation({ githubUrl, variant = "desktop" }: { githubUrl: string; variant?: "desktop" | "mobile" }) {
  const [stars, setStars] = useState<number | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    async function loadStars() {
      try {
        const response = await fetch("/api/public/github-stars", { signal: controller.signal });
        if (!response.ok) return;
        const { stars } = await response.json() as { stars?: unknown };
        if (!controller.signal.aborted && typeof stars === "number" && Number.isSafeInteger(stars) && stars >= 0) {
          setStars(stars);
        }
      } catch {
        // GitHub is still reachable from the link when the count is unavailable.
      }
    }
    void loadStars();
    return () => controller.abort();
  }, []);

  const starCount = stars === null ? null : (
    <span className="inline-flex items-center gap-1 border-l border-current/20 pl-2 font-mono text-xs tabular-nums" title={`${stars.toLocaleString("en-US")} GitHub stars`}>
      <Star className="h-3 w-3" aria-hidden="true" />
      <span aria-hidden="true">{compactNumber.format(stars)}</span>
      <span className="sr-only">{stars.toLocaleString("en-US")} {stars === 1 ? "star" : "stars"}</span>
    </span>
  );

  if (variant === "mobile") {
    return <MobileNavigation githubUrl={githubUrl} githubStarCount={starCount} />;
  }

  return (
    <div className="flex items-center gap-5">
      <SiteNavigation />
      <a href={githubUrl} className="ck-header-icon" aria-label="GitHub">
        <Github className="h-4 w-4" aria-hidden="true" />
        {starCount}
      </a>
    </div>
  );
}
