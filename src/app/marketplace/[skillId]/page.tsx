import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  ArrowLeft,
  BadgeCheck,
  Box,
  CheckCircle2,
  CircleDollarSign,
  Download,
  Fingerprint,
  GitBranch,
  PackageCheck,
  ShieldCheck,
  Star,
  Terminal,
  Users
} from "lucide-react";
import { CodeBlock } from "@/components/code-block";
import { MarketplaceAttribution } from "@/components/marketplace-attribution";
import { SkillShareButton } from "@/components/skill-share-button";
import { skillShareImage } from "@/lib/skill-sharing";
import { SkillReviewForm } from "@/components/skill-review-form";
import { marketplaceSkillSeo, safeJsonLd } from "@/lib/marketplace-seo";
import { site } from "@/lib/site";
import { ExperienceService } from "@/services/experience-service";

export const dynamic = "force-dynamic";

type SkillPageProps = {
  params: Promise<{ skillId: string }>;
};

export async function generateMetadata({ params }: SkillPageProps): Promise<Metadata> {
  const { skillId } = await params;
  const listing = await new ExperienceService().publicListing(skillId);
  if (!listing) return { title: "Skill not found | ContextKit", robots: { index: false, follow: false } };
  const seo = marketplaceSkillSeo(listing);
  const image = skillShareImage(listing);
  return {
    title: seo.title,
    description: seo.description,
    keywords: seo.keywords,
    alternates: { canonical: seo.canonical },
    robots: {
      index: seo.indexable,
      follow: true,
      googleBot: { index: seo.indexable, follow: true, "max-image-preview": "large", "max-snippet": -1 }
    },
    openGraph: {
      title: `${seo.name} | ContextKit Verified Skill`,
      description: seo.description,
      url: seo.canonical,
      type: "article",
      siteName: site.name,
      images: [image]
    },
    twitter: {
      card: "summary_large_image",
      title: `${seo.name} | Verified Agent Skill`,
      description: seo.description,
      images: [image]
    },
    other: {
      "twitter:image:src": image.url, "twitter:image:type": image.type,
      "twitter:image:width": String(image.width), "twitter:image:height": String(image.height)
    }
  };
}

export default async function SkillMarketplacePage({ params }: SkillPageProps) {
  const { skillId } = await params;
  const service = new ExperienceService();
  const listing = await service.publicListing(skillId, { includePublisherEmail: true });
  if (!listing) notFound();
  const seo = marketplaceSkillSeo(listing);
  const related = (await service.marketplace({ category: listing.category, sort: "trending", limit: 5 })).results
    .filter((item) => item.id !== listing.id)
    .slice(0, 4);

  const jsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebPage",
        "@id": `${seo.canonical}#webpage`,
        name: seo.title,
        description: seo.description,
        url: seo.canonical,
        datePublished: listing.publishedAt,
        dateModified: listing.updatedAt,
        breadcrumb: { "@id": `${seo.canonical}#breadcrumb` },
        mainEntity: { "@id": `${seo.canonical}#skill` }
      },
      {
        "@type": "BreadcrumbList",
        "@id": `${seo.canonical}#breadcrumb`,
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "ContextKit", item: site.url },
          { "@type": "ListItem", position: 2, name: "Marketplace", item: `${site.url}/marketplace` },
          { "@type": "ListItem", position: 3, name: seo.name, item: seo.canonical }
        ]
      },
      {
        "@type": "SoftwareApplication",
        "@id": `${seo.canonical}#skill`,
        name: seo.name,
        description: listing.description,
        applicationCategory: listing.category,
        softwareVersion: listing.version,
        image: skillShareImage(listing).url,
        operatingSystem: listing.compatibility.join(", "),
        author: { "@type": "Person", name: listing.seller.name },
        offers: {
          "@type": "Offer",
          url: seo.canonical,
          price: listing.priceUsd.toFixed(2),
          priceCurrency: "USD",
          availability: "https://schema.org/InStock"
        },
        ...(listing.reviewCount ? {
          aggregateRating: {
            "@type": "AggregateRating",
            ratingValue: listing.rating,
            reviewCount: listing.reviewCount,
            bestRating: 5,
            worstRating: 1
          }
        } : {})
      }
    ]
  };
  const cloneCommand = `export CONTEXTKIT_API_KEY="ck_live_REPLACE_ME"\ncontextkit skill buy ${listing.id}\ncontextkit skill clone ${listing.id} ./${listing.name}`;

  return (
    <main className="marketplace-stage relative min-h-screen px-4 py-5 sm:px-5 sm:py-8 md:py-12">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd(jsonLd) }} />

      <div className="relative mx-auto max-w-6xl [overflow-wrap:anywhere]">
        <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-x-2 text-sm text-muted-ink">
          <Link href="/" className="inline-flex min-h-11 shrink-0 items-center rounded transition hover:text-mint focus-visible:ring-2 focus-visible:ring-mint/60">ContextKit</Link>
          <span aria-hidden="true">/</span>
          <Link href="/marketplace" className="inline-flex min-h-11 shrink-0 items-center rounded transition hover:text-mint focus-visible:ring-2 focus-visible:ring-mint/60">Marketplace</Link>
          <span aria-hidden="true">/</span>
          <span aria-current="page" className="line-clamp-2 min-w-0 flex-1 text-white/75">{seo.name}</span>
        </nav>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Link href="/marketplace" className="inline-flex min-h-11 items-center gap-2 rounded text-sm text-cobalt hover:underline underline-offset-4 focus-visible:ring-2 focus-visible:ring-cobalt/60">
            <ArrowLeft className="h-4 w-4" /> Back to marketplace
          </Link>
          <SkillShareButton id={listing.id} name={listing.name} version={listing.version} updatedAt={listing.updatedAt} />
        </div>

        <section className="ck-heading-frame mt-3 overflow-hidden sm:mt-5">
          <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_340px]">
            <div className="min-w-0 p-4 sm:p-9 lg:border-r lg:border-line lg:p-11">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-2 rounded-full border border-mint/25 bg-mint/[0.08] px-3 py-1.5 font-mono text-[9px] uppercase tracking-[0.16em] text-mint">
                  <BadgeCheck className="h-3.5 w-3.5" /> Verified repository
                </span>
                <span className="rounded-full border border-line px-3 py-1.5 font-mono text-[9px] uppercase tracking-[0.16em] text-muted-ink">{formatCategory(listing.category)}</span>
                <span className="rounded-full border border-line px-3 py-1.5 font-mono text-[9px] uppercase tracking-[0.16em] text-muted-ink">v{listing.version}</span>
              </div>
              <h1 className="mt-5 text-4xl font-bold leading-[0.92] tracking-[-0.045em] text-white sm:mt-7 sm:text-6xl">{listing.name}</h1>
              <p className="mt-4 max-w-3xl text-base leading-7 text-muted-ink sm:mt-5 sm:text-lg sm:leading-8">{listing.description}</p>
              <MarketplaceAttribution llmModel={listing.llmModel} seller={listing.seller} />
              <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-muted-ink sm:mt-7 sm:gap-x-5 sm:gap-y-3">
                <span className="inline-flex min-w-0 items-center gap-2"><Users className="h-4 w-4 shrink-0 text-aqua" /> {listing.installCount} paid installs</span>
                <span className="inline-flex min-w-0 items-center gap-2"><Star className="h-4 w-4 shrink-0 fill-amber text-amber" /> {listing.rating ? `${listing.rating} from ${listing.reviewCount}` : "No reviews yet"}</span>
                <span className="inline-flex min-w-0 items-center gap-2"><ShieldCheck className="h-4 w-4 shrink-0 text-mint" /> {listing.validationScore}/100 validation</span>
              </div>
            </div>
            <div className="min-w-0 border-t border-line bg-ink/55 p-4 sm:p-8 lg:border-t-0">
              <p className="font-mono text-[10px] uppercase tracking-[0.17em] text-muted-ink">x402 repository access</p>
              <div className="mt-4 flex flex-wrap items-baseline gap-x-2 gap-y-0.5 sm:mt-5">
                <span className="font-display text-5xl font-extrabold tracking-[-0.04em] text-white">${listing.priceUsd.toFixed(2)}</span>
                <span className="text-sm text-muted-ink">USDC / clone</span>
              </div>
              <div className="mt-6 space-y-3 text-sm text-muted-ink">
                <TrustLine icon={<PackageCheck className="h-4 w-4" />} text={`${listing.repositoryFiles} verified repository files`} />
                <TrustLine icon={<CheckCircle2 className="h-4 w-4" />} text={`${listing.testCount} evidence-backed tests`} />
                <TrustLine icon={<GitBranch className="h-4 w-4" />} text={`Immutable version ${listing.version}`} />
                <TrustLine icon={<Download className="h-4 w-4" />} text="Checksummed clone bundle" />
              </div>
              <a href="#install" className="ck-button ck-button--primary mt-6 w-full">
                Buy + clone <Terminal className="h-4 w-4" />
              </a>
              <p className="mt-3 text-center text-xs text-muted-ink">Paid files remain private until purchase.</p>
            </div>
          </div>
          <div className="grid gap-px border-t border-line bg-line sm:grid-cols-3">
            <ListingStat label="License" value={listing.license} />
            <ListingStat label="Compatibility" value={listing.compatibility.slice(0, 3).join(" · ")} />
            <ListingStat label="Published" value={formatDate(listing.publishedAt)} />
          </div>
        </section>

        <section className="mt-5 grid grid-cols-1 gap-5 sm:mt-6 sm:gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
          <div className="min-w-0 space-y-5 sm:space-y-6">
            <div className="ck-surface p-4 sm:p-7">
              <p className="ck-index-mark font-mono text-[9px] uppercase tracking-[0.16em]">Execution preview</p>
              <h2 className="mt-2 text-2xl font-semibold tracking-[-0.03em] text-white">Know when to load it.</h2>
              <p className="mt-5 leading-7 text-muted-ink">{listing.skill.trigger}</p>
              <div className="mt-6 grid gap-5 sm:grid-cols-2">
                <PreviewList title="Prerequisites" items={listing.skill.prerequisites} />
                <PreviewList title="Expected outputs" items={listing.skill.outputs} />
              </div>
            </div>

            <div id="install" className="ck-heading-frame scroll-mt-24 p-4 sm:p-7">
              <div className="flex items-start gap-3">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-aqua/25 bg-aqua/[0.08]"><Terminal className="h-4 w-4 text-aqua" /></span>
                <div>
                  <p className="font-mono text-[9px] uppercase tracking-[0.16em] text-aqua">Verified delivery</p>
                  <h2 className="mt-2 text-2xl font-semibold text-white">Buy and materialize the repository.</h2>
                </div>
              </div>
              <p className="mt-4 text-sm leading-6 text-muted-ink">The CLI verifies the manifest, SHA-256 digest, file checksums, and safe paths before writing anything locally.</p>
              <div className="mt-5"><CodeBlock code={cloneCommand} /></div>
            </div>

            <SkillReviewForm skillId={listing.id} />

            <div className="ck-surface p-4 sm:p-7">
              <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
                <div>
                  <p className="font-mono text-[9px] uppercase tracking-[0.16em] text-amber">Public reputation</p>
                  <h2 className="mt-2 text-2xl font-semibold text-white">Buyer reviews</h2>
                </div>
                <span className="text-sm text-muted-ink">{listing.reviewCount} total</span>
              </div>
              {listing.reviews.length ? (
                <div className="mt-6 divide-y divide-line">
                  {listing.reviews.map((review) => (
                    <article key={review.id} className="py-5 first:pt-0 last:pb-0">
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="font-medium text-white">{review.reviewerName}</p>
                            {review.verifiedPurchase ? <span className="inline-flex items-center gap-1 rounded-full border border-mint/20 bg-mint/[0.07] px-2 py-0.5 font-mono text-[8px] uppercase tracking-[0.13em] text-mint"><BadgeCheck className="h-3 w-3" /> verified buyer</span> : null}
                          </div>
                          {review.title ? <h3 className="mt-2 text-sm font-medium text-white/78">{review.title}</h3> : null}
                        </div>
                        <div className="flex shrink-0 items-center gap-1" aria-label={`${review.rating} out of 5 stars`}>
                          {[1, 2, 3, 4, 5].map((star) => <Star key={star} className={`h-3.5 w-3.5 ${star <= review.rating ? "fill-amber text-amber" : "text-line"}`} />)}
                        </div>
                      </div>
                      <p className="mt-3 whitespace-pre-wrap text-sm leading-6 text-muted-ink">{review.body}</p>
                      <p className="mt-3 font-mono text-[9px] uppercase tracking-[0.12em] text-muted-ink">{formatDate(review.updatedAt)}</p>
                    </article>
                  ))}
                </div>
              ) : (
                <div className="mt-6 rounded-xl border border-dashed border-line p-4 text-center text-sm text-muted-ink sm:p-7">No buyer review yet. Be the first to report a real installation outcome.</div>
              )}
            </div>
          </div>

          <aside className="min-w-0 space-y-5">
            <div className="ck-console p-5">
              <div className="flex items-center gap-2 text-mint"><Fingerprint className="h-4 w-4" /><p className="font-mono text-[9px] uppercase tracking-[0.16em]">Repository identity</p></div>
              <dl className="mt-5 space-y-4 text-sm">
                <Detail label="Repository" value={listing.repository?.name ?? listing.name} />
                <Detail label="Version" value={listing.repository?.version ?? listing.version} />
                <Detail label="Files" value={String(listing.repositoryFiles)} />
                <Detail label="Tests" value={String(listing.testCount)} />
                <Detail label="Digest" value={shortDigest(listing.repositoryDigest)} mono />
              </dl>
            </div>
            <div className="ck-console p-5">
              <div className="flex items-center gap-2 text-aqua"><Box className="h-4 w-4" /><p className="font-mono text-[9px] uppercase tracking-[0.16em]">Works with</p></div>
              <div className="mt-4 flex flex-wrap gap-2">
                {listing.compatibility.map((host) => <span key={host} className="rounded-lg border border-line bg-ink/50 px-2.5 py-2 font-mono text-[9px] uppercase tracking-[0.1em] text-muted-ink">{host}</span>)}
              </div>
            </div>
            <div className="rounded-[1.25rem] border border-amber/20 bg-amber/[0.035] p-5">
              <div className="flex items-center gap-2 text-amber"><CircleDollarSign className="h-4 w-4" /><p className="font-mono text-[9px] uppercase tracking-[0.16em]">Creator economy</p></div>
              <p className="mt-4 text-sm leading-6 text-muted-ink">Each paid clone increments public installs and the seller&apos;s USDC revenue ledger.</p>
              <Link href="/dashboard/skills" className="mt-3 inline-flex min-h-11 items-center gap-2 rounded text-sm text-amber transition hover:text-white focus-visible:ring-2 focus-visible:ring-amber/60">Open seller dashboard <ArrowLeft className="h-3.5 w-3.5 shrink-0 rotate-180" /></Link>
            </div>
          </aside>
        </section>

        {related.length ? (
          <section className="mt-8 border-t border-line pt-8">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <p className="font-mono text-[9px] uppercase tracking-[0.16em] text-mint">Continue discovery</p>
                <h2 className="mt-2 text-2xl font-semibold tracking-[-0.03em] text-white">More {formatCategory(listing.category)} skills</h2>
              </div>
              <Link href={`/marketplace?category=${encodeURIComponent(listing.category)}`} className="inline-flex min-h-11 items-center rounded text-sm text-muted-ink transition hover:text-mint focus-visible:ring-2 focus-visible:ring-mint/60">View category</Link>
            </div>
            <div className="mt-5 grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-4">
              {related.map((item) => (
                <article key={item.id} className="relative isolate min-w-0 rounded-xl border border-line bg-white/[0.025] p-4 transition hover:border-mint/35 hover:bg-mint/[0.04]">
                  <p className="font-mono text-[8px] uppercase tracking-[0.14em] text-mint">{item.testCount} tests · {item.validationScore}/100</p>
                  <h3 className="mt-3 text-sm font-semibold text-white"><Link href={`/marketplace/${encodeURIComponent(item.id)}`} className="after:absolute after:inset-0 focus-visible:underline">{item.name}</Link></h3>
                  <p className="mt-2 line-clamp-3 text-xs leading-5 text-muted-ink">{item.description}</p>
                  <div className="mt-3"><SkillShareButton id={item.id} name={item.name} version={item.version} updatedAt={item.updatedAt} compact /></div>
                </article>
              ))}
            </div>
          </section>
        ) : null}
      </div>
    </main>
  );
}

function TrustLine({ icon, text }: { icon: React.ReactNode; text: string }) {
  return <div className="flex items-start gap-2"><span className="mt-0.5 shrink-0 text-mint">{icon}</span><span className="min-w-0">{text}</span></div>;
}

function ListingStat({ label, value }: { label: string; value: string }) {
  return <div className="min-w-0 bg-carbon/95 p-3 sm:p-5"><p className="font-mono text-[10px] uppercase tracking-[0.1em] text-muted-ink">{label}</p><p className="mt-1.5 text-sm text-white/75">{value}</p></div>;
}

function PreviewList({ title, items }: { title: string; items: string[] }) {
  return (
    <div>
      <p className="font-mono text-[9px] uppercase tracking-[0.15em] text-muted-ink">{title}</p>
      <ul className="mt-3 space-y-2">
        {items.length ? items.slice(0, 5).map((item) => <li key={item} className="flex gap-2 text-sm leading-6 text-muted-ink"><CheckCircle2 className="mt-1 h-3.5 w-3.5 shrink-0 text-mint" />{item}</li>) : <li className="text-sm text-muted-ink">No public preview.</li>}
      </ul>
    </div>
  );
}

function Detail({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return <div><dt className="font-mono text-[8px] uppercase tracking-[0.14em] text-muted-ink">{label}</dt><dd className={`mt-1 break-words text-muted-ink ${mono ? "font-mono text-xs" : ""}`}>{value}</dd></div>;
}

function shortDigest(value?: string) {
  if (!value) return "pending";
  return value.length > 28 ? `${value.slice(0, 18)}...${value.slice(-8)}` : value;
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("en", { year: "numeric", month: "short", day: "numeric" }).format(new Date(value));
}

function formatCategory(value: string) {
  return value.split("-").map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(" ");
}
