import { notFound } from "next/navigation";
import { BuilderBoard } from "@/components/builder-board";
import { slugSchema } from "@/lib/builder-campaign";
import { campaignView, CampaignError, publicCampaign } from "@/services/builder-campaign";
export const dynamic = "force-dynamic";
export const metadata = { title: "Builder challenge leaderboard" };
export default async function BuilderDetail({
  params,
  searchParams
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ ref?: string }>;
}) {
  const { slug } = await params;
  if (!slugSchema.safeParse(slug).success) notFound();
  try {
    const view = publicCampaign(await campaignView(slug));
    return <BuilderBoard initial={view} source={(await searchParams).ref} />;
  } catch (e) {
    if (e instanceof CampaignError && e.message === "not_found") notFound();
    throw e;
  }
}
