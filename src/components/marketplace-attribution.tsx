import React from "react";

export function MarketplaceAttribution({ llmModel, seller, version }: {
  llmModel?: string;
  seller: { name: string; publicEmail?: string };
  version?: string;
}) {
  return (
    <div className="mt-2 grid min-w-0 gap-0.5 text-xs leading-5 text-muted-ink [overflow-wrap:anywhere]">
      <p>
        {llmModel ? <>
          LLM model: <strong className="font-semibold text-mint">{llmModel}</strong>{" "}
          <span className="text-[10px]">(agent-reported)</span>
        </> : "LLM model not recorded"}
      </p>
      <p className="flex flex-wrap items-baseline gap-x-2">
        <span>Published by <span className="font-medium">{seller.name}</span></span>
        {seller.publicEmail ? <span>{seller.publicEmail}</span> : null}
        {version ? <span className="font-mono text-[10px]">v{version}</span> : null}
      </p>
    </div>
  );
}
