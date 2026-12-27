"use client";

import { ArrowUpRight, Github, Menu, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { homeNavigation } from "@/lib/home-navigation";
import { contactDevLink, dashboardLink, navigationGroups, navigationState } from "@/lib/site";

export function MobileNavigation({ githubUrl, githubStarCount }: { githubUrl: string; githubStarCount?: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const isHome = pathname === "/";
  const groups = isHome ? [{ title: "Explore", links: homeNavigation.header }] : navigationGroups;

  useEffect(() => {
    dialog.current?.close();
  }, [pathname]);

  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 1280px)");
    function closeOnDesktop(event: MediaQueryListEvent) {
      const menu = dialog.current;
      if (!event.matches || !menu?.open) return;

      const focusedHref = menu.querySelector<HTMLAnchorElement>("a:focus")?.href;
      menu.close();
      // The dialog trigger is now hidden, so native focus restoration cannot reach it.
      const links = Array.from(document.querySelectorAll<HTMLAnchorElement>(".ck-site-nav a, a.ck-site-github"));
      const target = links.find((link) => link.href === focusedHref)
        ?? links.find((link) => link.matches("[aria-current], [data-active-section]"))
        ?? links[0];
      target?.focus({ preventScroll: true });
    }
    desktop.addEventListener("change", closeOnDesktop);
    return () => desktop.removeEventListener("change", closeOnDesktop);
  }, []);

  function closeMenu() {
    dialog.current?.close();
  }

  return (
    <div className="flex shrink-0 items-center gap-2 xl:hidden">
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
        className="ck-button ck-button--quiet ck-button--compact w-11"
      >
        <Menu className="h-5 w-5" aria-hidden="true" />
      </button>
      <dialog
        id="mobile-navigation"
        ref={dialog}
        aria-labelledby="mobile-navigation-title"
        className="site-menu ck-surface fixed inset-x-3 bottom-auto top-3 m-0 ml-auto max-h-[calc(100dvh-1.5rem)] w-auto max-w-md overflow-y-auto overscroll-contain p-0 text-white backdrop:bg-scrim/55 sm:inset-x-5 sm:top-5 sm:max-h-[calc(100dvh-2.5rem)]"
        onClose={() => setOpen(false)}
        onClick={(event) => { if (event.target === event.currentTarget) closeMenu(); }}
      >
        <div className="p-4 sm:p-5">
          <div className="mb-4 flex items-center justify-between gap-4 border-b border-line pb-3">
            <h2 id="mobile-navigation-title" className="text-base font-semibold">ContextKit menu</h2>
            <button type="button" onClick={closeMenu} aria-label="Close navigation" className="ck-button ck-button--quiet ck-button--compact w-11">
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
          <nav aria-label="Mobile site navigation" className="space-y-3">
            {isHome ? null : (
              <Link
                href={dashboardLink.href}
                onClick={closeMenu}
                {...navigationState(pathname, dashboardLink.href)}
                className="ck-button ck-button--secondary w-full"
              >
                {dashboardLink.label}
              </Link>
            )}
            {groups.map(({ title, links }) => (
              <Fragment key={title}>
              {links.some(({ href }) => href === contactDevLink.href) ? (
                <a href={githubUrl} onClick={closeMenu} className="ck-button ck-button--secondary w-full !justify-start">
                  <Github className="h-4 w-4" aria-hidden="true" /> GitHub {githubStarCount}
                  <ArrowUpRight className="ml-auto h-4 w-4" aria-hidden="true" />
                </a>
              ) : null}
              <div>
                <h3 className="ck-kicker mb-1.5 text-muted-ink">{title}</h3>
                <div className={`ck-rail grid gap-1 p-1 ${links.length === 3 ? "grid-cols-3" : "grid-cols-2"}`}>
                  {links.map(({ href, label }) => (
                    <Link
                      key={href}
                      href={href}
                      onClick={closeMenu}
                      {...navigationState(pathname, href)}
                      className="ck-tab min-w-0 !px-1.5 text-center text-sm font-medium [overflow-wrap:anywhere]"
                    >
                      {label}
                    </Link>
                  ))}
                </div>
              </div>
              </Fragment>
            ))}
          </nav>
        </div>
      </dialog>
    </div>
  );
}
