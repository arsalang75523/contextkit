"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { navigationState, site } from "@/lib/site";

export function SiteNavigation() {
  const pathname = usePathname();
  return (
    <nav aria-label="Site navigation" className="ck-rail ck-site-nav hidden items-center gap-0.5 p-0.5 text-sm font-medium xl:flex">
      {site.nav.map(({ href, label }) => (
        <Link key={href} href={href} {...navigationState(pathname, href)} className="ck-tab whitespace-nowrap">
          {label}
        </Link>
      ))}
    </nav>
  );
}
