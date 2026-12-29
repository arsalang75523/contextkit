"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { homeNavigation } from "@/lib/home-navigation";
import { kitLink, navigationState, site } from "@/lib/site";

const featured = new Set(["/marketplace", "/playground", "/pricing", "/docs", "/mcp-guide", kitLink.href]);
const featuredLinks = site.nav.filter(({ href }) => featured.has(href));

export function SiteNavigation() {
  const pathname = usePathname();
  return (
    <nav aria-label="Site navigation" className="ck-site-nav hidden items-center xl:flex">
      {(pathname === "/" ? homeNavigation.header : featuredLinks).map(({ href, label }) => (
        <Link key={href} href={href} {...navigationState(pathname, href)} className="ck-tab whitespace-nowrap">
          {label}
        </Link>
      ))}
    </nav>
  );
}
