import type { BillableEndpoint } from "@/types/api";

export const corePriceUsd = 0.19;
export const skillCompilePriceUsd = 0.29;
export const skillWritePriceUsd = 0.01;
export const skillSearchPriceUsd = 0.05;
export const skillReviewPriceUsd = 0.49;
export const skillBuyPriceUsd = 0.99;
export const skillSellerShareUsd = 0.80;

export const endpointPricing: Record<BillableEndpoint, number> = {
  summarize: corePriceUsd,
  "compress-context": corePriceUsd,
  handoff: corePriceUsd,
  "extract-profile": corePriceUsd,
  "memory-enrichment": corePriceUsd,
  "skill-compile": skillCompilePriceUsd,
  "experience-save": skillWritePriceUsd,
  "experience-publish": skillWritePriceUsd,
  "experience-search": skillSearchPriceUsd,
  "experience-buy": skillBuyPriceUsd
};

export function usdcMicros(priceUsd: number) {
  return Math.round(priceUsd * 1_000_000);
}

export function formatPrice(priceUsd: number) {
  return `$${priceUsd.toFixed(2)}`;
}
