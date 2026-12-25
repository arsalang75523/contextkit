"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Github } from "lucide-react";
import { ContextMark } from "@/components/context-mark";
import { GitHubNavigation } from "@/components/github-navigation";
import { site } from "@/lib/site";

export function SiteHeader({ githubUrl }: { githubUrl: string }) {
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <header className={`ck-site-header fixed inset-x-0 top-0 z-40 ${scrolled ? "is-scrolled" : ""}`}>
      <div className="px-[5vw]">
        <div className="ck-site-header-inner mx-auto grid max-w-[1360px] grid-cols-[1fr_auto] items-center gap-3 xl:grid-cols-[1fr_auto_1fr]">
          <Link href="/" className="group flex min-h-11 shrink-0 items-center gap-2.5 rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-mint">
            <ContextMark className="h-9 w-9 shrink-0 rounded-md" />
            <span className="font-display text-[18px] font-semibold leading-none tracking-[-0.07em] text-white">{site.name}</span>
          </Link>
          <div className="hidden xl:flex xl:justify-center">
            <GitHubNavigation githubUrl={githubUrl} variant="desktop" />
          </div>
          <div className="flex items-center justify-end gap-2">
            <a href={githubUrl} className="ck-header-icon hidden sm:inline-flex" aria-label="GitHub">
              <Github className="h-4 w-4" aria-hidden="true" />
            </a>
            <Link href="/dashboard" className="ck-header-cta inline-flex whitespace-nowrap px-3 sm:px-5">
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
