import React from "react";
import Link from "next/link";
import { BookOpen, Download } from "lucide-react";

type LibraryVersion = { listingId: string; version: string; digest?: string };
type LibraryEntry = { skillId: string; skill: { title: string; summary?: string }; versions: LibraryVersion[] };

export function BuyerSkillLibrary({ data }: { data: Record<string, unknown> }) {
  const entries = Array.isArray(data.results) ? data.results as LibraryEntry[] : [];
  if (!entries.length) return (
    <section aria-labelledby="library-empty" className="ck-surface p-5 sm:p-7">
      <BookOpen className="h-5 w-5 text-mint" aria-hidden="true" />
      <h2 id="library-empty" className="mt-3 text-lg font-semibold text-white">No completed skill purchases yet</h2>
      <p className="mt-2 text-sm text-muted-ink">A skill appears here after its first purchase settles. Later versions are included.</p>
      <Link href="/marketplace" className="ck-button ck-button--quiet mt-4">Browse Marketplace</Link>
    </section>
  );
  return (
    <section aria-label="Purchased skills" className="grid min-w-0 gap-4">
      {entries.map(({ skillId, skill, versions }) => (
        <article key={skillId} aria-labelledby={`library-title-${skillId}`} className="ck-surface min-w-0 p-4 sm:p-6">
          <p className="ck-kicker text-mint">Permanent access</p>
          <h2 id={`library-title-${skillId}`} className="mt-1 break-words text-xl font-semibold text-white">{skill.title}</h2>
          {skill.summary ? <p className="mt-2 text-sm leading-6 text-muted-ink">{skill.summary}</p> : null}
          <ul aria-label="Published versions" className="mt-4 divide-y divide-line border-y border-line">
            {versions.map(({ listingId, version, digest }, index) => (
              <li key={listingId} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <div className="flex min-w-0 flex-wrap items-center gap-x-2 text-sm">
                  <span className="font-mono font-semibold text-white">v{version}</span>
                  {index === 0 ? <span className="ck-kicker text-mint">Latest</span> : null}
                </div>
                <a
                  href={`/api/dashboard/skills/library/${encodeURIComponent(listingId)}/download`}
                  download
                  aria-label={`Download ${skill.title}, version ${version}`}
                  className="ck-button ck-button--quiet ck-button--compact"
                >
                  <Download aria-hidden="true" className="h-4 w-4" /> {digest ? "Download bundle" : "Download SKILL.md"}
                </a>
              </li>
            ))}
          </ul>
        </article>
      ))}
    </section>
  );
}
