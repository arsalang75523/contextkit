import React from "react";
import type { SkillCreator } from "@/lib/skill-attribution";

export function MarketplaceAttribution({ creator, seller, version }: {
  creator?: SkillCreator;
  seller: { name: string; publicEmail?: string };
  version?: string;
}) {
  return (
    <div className="mt-2 grid min-w-0 gap-0.5 text-xs leading-5 text-muted-ink [overflow-wrap:anywhere]">
      <p>
        {creator ? <>
          Built by <strong className="font-semibold text-mint">{creator.agent}</strong> <span aria-hidden="true">/</span>{" "}
          <span>{creator.model}</span> <span aria-hidden="true">/</span> <span>{creator.provider}</span>{" "}
          <span className="text-[10px]">(self-reported)</span>
        </> : "Creator not declared"}
      </p>
      <p className="flex flex-wrap items-baseline gap-x-2">
        <span>Published by <span className="font-medium">{seller.name}</span></span>
        {seller.publicEmail ? <span>{seller.publicEmail}</span> : null}
        {version ? <span className="font-mono text-[10px]">v{version}</span> : null}
      </p>
    </div>
  );
}
