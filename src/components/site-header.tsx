"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { Github, Star } from "lucide-react";
import { ContextMark } from "@/components/context-mark";
import { GitHubNavigation } from "@/components/github-navigation";
import { dashboardLink, site } from "@/lib/site";

export function SiteHeader({ githubUrl }: { githubUrl: string }) {
  const isHome = usePathname() === "/";
  const [scrolled, setScrolled] = useState(false);
  const [stars, setStars] = useState<number | null>(null);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    async function loadStars() {
      try {
        const response = await fetch("/api/public/github-stars", { signal: controller.signal });
        if (!response.ok) return;
        const payload = await response.json() as { stars?: unknown };
        if (!controller.signal.aborted && typeof payload.stars === "number" && Number.isSafeInteger(payload.stars) && payload.stars >= 0) {
          setStars(payload.stars);
        }
      } catch {
        // Keep the GitHub link visible without a count when the API is unavailable.
      }
    }
    void loadStars();
    return () => controller.abort();
  }, []);

  return (
    <header data-home={isHome ? "" : undefined} className={`ck-site-header fixed inset-x-0 top-0 z-40 ${scrolled ? "is-scrolled" : ""}`}>
      <div className="px-[5vw]">
        <div className="ck-site-header-inner mx-auto grid max-w-[1360px] grid-cols-[1fr_auto] items-center gap-3 xl:grid-cols-[1fr_auto_1fr]">
          <Link href="/" className="ck-site-brand group flex min-h-11 shrink-0 items-center gap-2.5 rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-mint">
            <ContextMark className="ck-site-brand-mark h-9 w-9 shrink-0 rounded-md" />
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
              <span className="font-display text-[18px] font-semibold leading-none tracking-[-0.07em] text-white">{site.name}</span>
              {isHome ? <span className="rounded-full border border-mint/25 bg-ink/80 px-[5px] py-0.5 font-mono text-[9px] font-medium leading-none text-mint">Beta</span> : null}
            </span>
          </Link>
          <div className="hidden xl:flex xl:justify-center">
            <GitHubNavigation githubUrl={githubUrl} variant="desktop" />
          </div>
          <div className="flex items-center justify-end gap-2">
            <a
              href={githubUrl}
              className={`ck-header-icon hidden ${isHome ? "xl:inline-flex" : "sm:inline-flex"}`}
              aria-label={stars === null ? "GitHub" : `GitHub, ${stars.toLocaleString("en-US")} stars`}
            >
              <Github className="h-4 w-4" aria-hidden="true" />
              {stars === null ? null : (
                <>
                  <span className="font-mono text-xs tabular-nums">{stars.toLocaleString("en-US")}</span>
                  <Star className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                </>
              )}
            </a>
            <Link href={dashboardLink.href} className="ck-header-cta inline-flex whitespace-nowrap px-3 sm:px-5" aria-label="Open dashboard">
              <span className="sm:hidden">Open</span>
              <span className="hidden sm:inline">Open dashboard</span>
            </Link>
            <div className="xl:hidden">
              <GitHubNavigation githubUrl={githubUrl} variant="mobile" />
            </div>
          </div>
        </div>
      </div>
    </header>
  );
}
