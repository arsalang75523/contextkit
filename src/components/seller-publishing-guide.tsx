import { ArrowRight } from "lucide-react";
import Link from "next/link";
import React from "react";
import { CodeBlock } from "@/components/code-block";
import { skillPublishingFilePath, skillPublishingGuidePath, skillPublishingPrompt, skillPublishingSteps } from "@/content/skill-publishing";

export function SellerPublishingGuide() {
  return (
    <section aria-labelledby="seller-publishing-heading" className="ck-surface grid min-w-0 gap-5 p-4 sm:p-6 xl:grid-cols-2 xl:items-start">
      <div>
        <p className="ck-kicker text-mint">Seller quickstart</p>
        <h2 id="seller-publishing-heading" className="mt-1 text-xl font-semibold text-white">Publish a skill with your agent</h2>
        <p className="mt-2 text-sm leading-relaxed text-muted-ink">Copy the short prompt into your workspace agent. It reads the complete publishing instructions, builds and tests the actual files before paid Compile, and advances only when each checkpoint passes.</p>
        <ol aria-label="Publishing steps" className="mt-4 grid gap-x-3 gap-y-2 text-xs text-muted-ink sm:grid-cols-2">
          {skillPublishingSteps.map(({ id, title }, index) => (
            <li key={id} className="flex items-center gap-2">
              <span aria-hidden="true" className="font-mono font-semibold text-mint">{String(index + 1).padStart(2, "0")}</span>
              {title}
            </li>
          ))}
        </ol>
        <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
          <Link href={skillPublishingGuidePath} className="ck-button ck-button--quiet">
            Open full publishing guide <ArrowRight aria-hidden="true" className="h-4 w-4" />
          </Link>
          <a href={skillPublishingFilePath} type="text/markdown" className="text-sm font-medium text-mint underline decoration-mint/30 underline-offset-4">Agent instructions (.md)</a>
        </div>
      </div>
      <CodeBlock code={skillPublishingPrompt} variant="prompt" scrollLabel="Skill publishing agent prompt" />
    </section>
  );
}
