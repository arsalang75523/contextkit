"use client";

import { ArrowUpRight, Github, Menu, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { site } from "@/lib/site";

export function MobileNavigation({ githubUrl, githubStarCount }: { githubUrl: string; githubStarCount?: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const pathname = usePathname();

  useEffect(() => {
    dialog.current?.close();
  }, [pathname]);

  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 1280px)");
    function closeOnDesktop(event: MediaQueryListEvent) {
      if (event.matches) dialog.current?.close();
    }
    desktop.addEventListener("change", closeOnDesktop);
    return () => desktop.removeEventListener("change", closeOnDesktop);
  }, []);

  function closeMenu() {
    dialog.current?.close();
  }

  return (
    <div className="flex shrink-0 items-center gap-2 xl:hidden">
      <Link href="/dashboard" className="inline-flex min-h-11 items-center rounded-lg border border-mint/25 bg-mint/[0.07] px-2.5 text-xs font-medium text-mint focus-visible:outline focus-visible:outline-2 focus-visible:outline-mint sm:px-4 sm:text-sm">
        Dashboard
      </Link>
      <button
        type="button"
        aria-label="Open navigation"
        aria-haspopup="dialog"
        aria-controls="mobile-navigation"
        aria-expanded={open}
        onClick={() => {
          dialog.current?.showModal();
          setOpen(true);
        }}
        className="grid h-11 w-11 place-items-center rounded-lg border border-line bg-white/[0.04] text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-mint"
      >
        <Menu className="h-5 w-5" aria-hidden="true" />
      </button>
      <dialog
        id="mobile-navigation"
        ref={dialog}
        aria-labelledby="mobile-navigation-title"
        className="site-menu fixed inset-x-3 bottom-auto top-3 m-0 ml-auto max-h-[calc(100dvh-1.5rem)] w-auto max-w-md overflow-y-auto overscroll-contain rounded-2xl border border-line bg-carbon p-0 text-white shadow-2xl backdrop:bg-ink/80 backdrop:backdrop-blur-sm sm:inset-x-5 sm:top-5 sm:max-h-[calc(100dvh-2.5rem)]"
        onClose={() => setOpen(false)}
        onClick={(event) => { if (event.target === event.currentTarget) closeMenu(); }}
      >
        <div className="p-4 sm:p-5">
          <div className="mb-4 flex items-center justify-between gap-4 border-b border-line pb-3">
            <h2 id="mobile-navigation-title" className="text-base font-semibold">ContextKit menu</h2>
            <button type="button" onClick={closeMenu} aria-label="Close navigation" className="grid h-11 w-11 place-items-center rounded-lg border border-line text-white/75 focus-visible:outline focus-visible:outline-2 focus-visible:outline-mint">
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
          <nav aria-label="Mobile site navigation" className="grid grid-cols-2 gap-2">
            {site.nav.map(({ href, label }) => {
              const current = pathname === href || pathname.startsWith(`${href}/`);
              return (
                <Link key={href} href={href} onClick={closeMenu} aria-current={current ? "page" : undefined} className="flex min-h-12 min-w-0 items-center rounded-lg border border-line bg-white/[0.035] px-3 py-2 text-sm text-white/80 hover:border-mint/40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-mint aria-[current=page]:border-mint/35 aria-[current=page]:bg-mint/[0.08] aria-[current=page]:text-mint">
                  {label}
                </Link>
              );
            })}
          </nav>
          <a href={githubUrl} onClick={closeMenu} className="mt-4 flex min-h-11 items-center gap-2 rounded-lg border border-line px-3 py-2 text-sm text-mint focus-visible:outline focus-visible:outline-2 focus-visible:outline-mint">
            <Github className="h-4 w-4" aria-hidden="true" /> GitHub {githubStarCount}
            <ArrowUpRight className="ml-auto h-4 w-4" aria-hidden="true" />
          </a>
        </div>
      </dialog>
    </div>
  );
}
