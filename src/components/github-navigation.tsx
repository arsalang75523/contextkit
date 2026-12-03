"use client";

import { Github, Star } from "lucide-react";
import { useEffect, useState } from "react";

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
        // The link stays available if the count cannot be loaded.
      }
    }
    void loadStars();
    return () => controller.abort();
  }, []);

  return (
    <a
      href={githubUrl}
      className="inline-flex h-9 shrink-0 items-center gap-2 rounded-lg border border-mint/25 bg-mint/[0.07] px-3 text-sm text-mint transition hover:border-mint/65 hover:bg-mint/15 hover:text-white"
    >
      <Github className="h-4 w-4" aria-hidden="true" />
      <span className="sr-only sm:not-sr-only">GitHub</span>
      {stars !== null && (
        <span className="inline-flex items-center gap-1 border-l border-current/20 pl-2 font-mono text-xs tabular-nums" title={`${stars.toLocaleString("en-US")} GitHub stars`}>
          <Star className="h-3 w-3" aria-hidden="true" />
          <span aria-hidden="true">{compactNumber.format(stars)}</span>
          <span className="sr-only">{stars.toLocaleString("en-US")} {stars === 1 ? "star" : "stars"}</span>
        </span>
      )}
    </a>
  );
}
