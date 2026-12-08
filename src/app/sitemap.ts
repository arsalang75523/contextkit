import type { MetadataRoute } from "next";
import { canonicalPagePaths } from "@/lib/crawl-policy";
import { marketplaceSkillSeo } from "@/lib/marketplace-seo";
import { site } from "@/lib/site";
import { ExperienceService } from "@/services/experience-service";

export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const marketplace = await new ExperienceService().marketplaceSeoListings();
  const entries: MetadataRoute.Sitemap = canonicalPagePaths.map(path => ({ url: new URL(path, site.url).href }));
  const seen = new Set<string>();
  for (const listing of marketplace) {
    if (!/^exp_[a-f0-9]{24}$/.test(listing.id) || seen.has(listing.id)) continue;
    const seo = marketplaceSkillSeo(listing);
    if (!seo.indexable) continue;
    const timestamp = Date.parse(listing.updatedAt);
    entries.push({ url: seo.canonical, ...(Number.isFinite(timestamp) ? { lastModified: new Date(timestamp) } : {}) });
    seen.add(listing.id);
  }
  return entries;
}
