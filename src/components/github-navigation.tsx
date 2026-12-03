"use client";

import { Github, Star } from "lucide-react";
import { useEffect, useState } from "react";
import { MobileNavigation } from "@/components/mobile-navigation";

const compactNumber = new Intl.NumberFormat("en-US", { notation: "compact" });

export function GitHubNavigation({ githubUrl }: { githubUrl: string }) {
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

  return (
    <>
      <a
        href={githubUrl}
        className="hidden h-9 shrink-0 items-center gap-2 rounded-lg border border-mint/25 bg-mint/[0.07] px-3 text-sm text-mint transition hover:border-mint/65 hover:bg-mint/15 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-mint xl:inline-flex"
      >
        <Github className="h-4 w-4" aria-hidden="true" />
        <span>GitHub</span>
        {starCount}
      </a>
      <MobileNavigation githubUrl={githubUrl} githubStarCount={starCount} />
    </>
  );
}
