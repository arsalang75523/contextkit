"use client";

import { ChevronDown } from "lucide-react";
import { useRef } from "react";

export function MobileDocToc({ items }: { items: readonly { href: string; label: string }[] }) {
  const detailsRef = useRef<HTMLDetailsElement>(null);

  return (
    <details ref={detailsRef} className="group rounded-xl border border-line bg-carbon/80">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-xl px-4 py-3 text-sm font-medium text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-mint [&::-webkit-details-marker]:hidden">
        <span className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className="ck-index-mark">On this page</span>
          <span className="font-mono text-xs font-normal text-muted-ink">{items.length} sections</span>
        </span>
        <ChevronDown aria-hidden="true" className="h-4 w-4 shrink-0 text-cobalt group-open:rotate-180" />
      </summary>
      <nav aria-label="On this page" className="border-t border-line p-2">
        <ul className="grid gap-x-2 sm:grid-cols-2">
          {items.map(({ href, label }) => (
            <li key={href}>
              <a
                href={href}
                className="flex min-h-11 items-center rounded-lg px-2 py-2 text-sm text-white/75 transition hover:bg-white/[0.05] hover:text-mint focus-visible:outline focus-visible:outline-2 focus-visible:outline-mint"
                onClick={(event) => {
                  if (!event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey && detailsRef.current) {
                    detailsRef.current.open = false;
                  }
                }}
              >
                {label}
              </a>
            </li>
          ))}
        </ul>
      </nav>
    </details>
  );
}
