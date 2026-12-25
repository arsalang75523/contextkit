"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { navigationState, site } from "@/lib/site";

const featured = new Set(["/marketplace", "/playground", "/pricing", "/docs", "/mcp-guide", "/dashboard"]);

export function SiteNavigation() {
  const pathname = usePathname();
  return (
    <nav aria-label="Site navigation" className="ck-site-nav hidden items-center xl:flex">
      {site.nav.filter(({ href }) => featured.has(href)).map(({ href, label }) => (
        <Link key={href} href={href} {...navigationState(pathname, href)} className="ck-tab whitespace-nowrap">
          {label}
        </Link>
      ))}
    </nav>
  );
}
