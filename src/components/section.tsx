import type { ReactNode } from "react";

export function Section({ eyebrow, title, children }: { eyebrow?: string; title: string; children: ReactNode }) {
  return (
    <section className="border-t border-line px-4 py-12 sm:px-5 md:py-20">
      <div className="mx-auto max-w-7xl">
        <div className="border-l-2 border-amber/65 pl-4 sm:pl-6">
          {eyebrow ? <p className="ck-kicker mb-2 text-mint">{eyebrow}</p> : null}
          <h2 className="max-w-3xl text-balance text-3xl font-semibold leading-[0.98] tracking-[-0.05em] text-white md:text-5xl">{title}</h2>
        </div>
        <div className="mt-6 min-w-0 sm:mt-9">{children}</div>
      </div>
    </section>
  );
}
