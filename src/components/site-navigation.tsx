"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Fragment, type ReactNode } from "react";
import { contactDevLink, navigationState, site } from "@/lib/site";

export function SiteNavigation({ github }: { github: ReactNode }) {
  const pathname = usePathname();
  return (
    <nav aria-label="Site navigation" className="ck-rail ck-site-nav hidden items-center gap-0.5 p-0.5 text-sm font-medium xl:flex">
      {site.nav.map(({ href, label }) => (
        <Fragment key={href}>
          {href === contactDevLink.href ? github : null}
          <Link href={href} {...navigationState(pathname, href)} className="ck-tab whitespace-nowrap">
            {label}
          </Link>
        </Fragment>
      ))}
    </nav>
  );
}
