import { ArrowRight, CheckCircle2 } from "lucide-react";
import type { Metadata } from "next";
import { websiteCard } from "@/lib/social-card";
import Link from "next/link";
import { bankrEndpoints } from "@/content/docs";
import { PricingEndpointStats } from "@/components/pricing-live";
import { ProductHero, productLink } from "@/components/product-surface";
import { unstable_cache } from "next/cache";
import { connection } from "next/server";
import { hasDatabaseUrl } from "@/db/client";
import { AnalyticsService } from "@/services/analytics-service";
import { formatPrice, skillBuyPriceUsd, skillSellerShareUsd } from "@/lib/pricing";
import { pricingUsageSnapshot } from "@/lib/pricing-usage";

const loadUsageSnapshot = unstable_cache(async () => {
  return pricingUsageSnapshot(await new AnalyticsService().endpointStats({ activityAsOfMs: Date.now() }));
}, ["pricing-usage-v4"], { revalidate: 60 });

export const metadata: Metadata = {
  title: "Pricing: Pay Per Agent Context Call",
  description: "Compare ContextKit Bankr x402 endpoint prices for core context operations and evidence-gated skill marketplace actions.",
  alternates: { canonical: "/pricing" },
  openGraph: {
    ...websiteCard,
    title: "ContextKit Pricing",
    description: "Clear USDC prices for context compute and verified agent skill workflows.",
    url: "/pricing"
  }
};

const laneLabels: Record<string, { title: string; tone: string }> = {
  "contextkit-core": { title: "Core context", tone: "text-mint" },
  "contextkit-skill-compile": { title: "Compile a Skill", tone: "text-aqua" },
  "contextkit-experience-write": { title: "Push or publish", tone: "text-aqua" },
  "contextkit-experience-search": { title: "Search the registry", tone: "text-amber" },
  "contextkit-experience-buy": { title: "Install a skill", tone: "text-coral" }
};

export default async function PricingPage() {
  // Docker provides the analytics database at runtime, not during the build.
  await connection();
  const usage = hasDatabaseUrl() ? await loadUsageSnapshot().catch(() => null) : null;
  return (
    <main className="px-4 py-6 sm:px-5 sm:py-8 md:py-10">
      <section className="mx-auto max-w-7xl">
        <ProductHero
          label="Pricing / usage-based"
          channel="USDC on Base"
          title={<>Pay for the work. <span className="text-mint">Not a subscription.</span></>}
          description="Pay per request with Bankr x402, or use account credits with the SDK and a scoped API key. Payment is validated before compute starts."
          telemetry={[{ label: "Billing", value: "Per request" }, { label: "Published lanes", value: bankrEndpoints.length }, { label: "Settlement", value: "Base USDC" }]}
          actions={<Link href="/x402" className={productLink}>How x402 works <ArrowRight aria-hidden="true" className="h-4 w-4" /></Link>}
        />

        <section className="ck-surface mt-6 overflow-hidden" aria-labelledby="usage-rates">
          <div className="ck-kicker ck-code-toolbar flex flex-wrap items-center justify-between gap-2 px-4 py-3 sm:px-6">
            <h2 id="usage-rates" className="ck-kicker ck-index-mark !font-mono">Published rates</h2>
            <span className="text-mint">USD / per successful request</span>
          </div>
          <div className="divide-y divide-line">
          {bankrEndpoints.map((endpoint, index) => {
            const lane = laneLabels[endpoint.slug] ?? { title: endpoint.slug, tone: "text-mint" };
            return (
              <article key={endpoint.slug} className="grid min-w-0 gap-x-6 gap-y-3 p-4 [overflow-wrap:anywhere] hover:bg-white/[0.025] sm:grid-cols-[minmax(0,1fr)_10rem] sm:p-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)_10rem] lg:items-start">
                <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-3">
                  <span aria-hidden="true" className={`ck-console grid h-9 w-9 place-items-center font-mono text-xs ${lane.tone}`}>{String(index + 1).padStart(2, "0")}</span>
                  <div><h3 className="text-[1.4rem] font-bold leading-tight tracking-tight text-white">{lane.title}</h3><p className={`mt-1 font-mono text-xs ${lane.tone}`}>{endpoint.slug}</p></div>
                </div>
                <div className="sm:col-start-1 sm:row-start-2 lg:col-start-2 lg:row-start-1">
                  <p className="text-sm leading-6 text-white/70">{endpoint.description}</p>
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {endpoint.modes.map((mode) => (
                      <span key={mode} className="ck-console min-w-0 px-2 py-1 font-mono text-[11px] text-muted-ink">{mode}</span>
                    ))}
                  </div>
                  <PricingEndpointStats lane={endpoint.slug} usage={usage === null ? null : usage[endpoint.slug]} />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3 sm:col-start-2 sm:row-span-2 sm:row-start-1 sm:flex-col sm:items-end sm:border-0 sm:pt-0 lg:col-start-3">
                  <p className="font-display text-[2.25rem] font-extrabold leading-none tabular-nums tracking-tight text-white">{endpoint.price}</p>
                  <Link href="/api-reference" className="ck-button ck-button--quiet ck-button--compact">API details <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" /></Link>
                </div>
              </article>
            );
          })}
            <article className="grid gap-3 p-4 sm:grid-cols-[minmax(0,1fr)_10rem] sm:p-6">
              <div>
                <h3 className="text-xl font-bold text-white">Draft evidence repair</h3>
                <p className="mt-1 text-sm leading-6 text-white/70">Correct the test proof on the same compiled draft before pushing, without paying for Compile again. No additional model call is required.</p>
              </div>
              <p className="self-center text-3xl font-bold text-mint sm:text-right">Free</p>
            </article>
            <article className="grid gap-3 p-4 sm:grid-cols-[minmax(0,1fr)_10rem] sm:p-6">
              <div>
                <h3 className="text-xl font-bold text-white">Public Skill review</h3>
                <p className="mt-1 text-sm leading-6 text-white/70">Included with the private compile. Where enabled, pushing the final eligible bundle starts its review automatically. Structural validation remains free.</p>
              </div>
              <p className="self-center text-3xl font-bold text-white sm:text-right">Included</p>
            </article>
          </div>
          <p className="border-t border-line px-4 py-3 text-xs leading-5 text-muted-ink sm:px-6">Usage reflects ContextKit request logs. The 24-hour and 7-day counts use recorded completion times. Recorded payments are not a Bankr settlement or payout report.</p>
        </section>

        <div className="mt-6 grid grid-cols-1 gap-px overflow-hidden rounded-xl border border-line bg-line sm:mt-8 sm:grid-cols-2 lg:grid-cols-4">
          <PricingNote title="No subscription" text="Only pay when an agent calls a paid context endpoint." />
          <PricingNote title="Two payment paths" text="Use hosted Bankr x402 or pre-funded SDK account credits." />
          <PricingNote title="Compute protected" text="Payment validation happens before model execution starts." />
          <PricingNote title="Seller proceeds" text={`Each ${formatPrice(skillBuyPriceUsd)} Skill purchase credits ${formatPrice(skillSellerShareUsd)} to the seller after settlement.`} />
        </div>
      </section>
    </main>
  );
}

function PricingNote({ title, text }: { title: string; text: string }) {
  return <div className="flex gap-3 bg-carbon/95 p-4 sm:p-5"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-mint" /><div><p className="text-sm font-medium text-white">{title}</p><p className="mt-1 text-sm leading-6 text-muted-ink">{text}</p></div></div>;
}
