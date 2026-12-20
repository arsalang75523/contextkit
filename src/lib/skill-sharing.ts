import { site } from "./site";

export type SkillShareRef = { id: string; name: string; version: string; updatedAt: string };
export const skillCardEdition = "folio-2-double-page-fit";
export const skillCardSize = { width: 1200, height: 630 } as const;

export function skillShareLinks({ id, version, updatedAt }: Pick<SkillShareRef, "id" | "version" | "updatedAt">) {
  const path = `/marketplace/${encodeURIComponent(id)}`;
  const revision = new URLSearchParams({ card: skillCardEdition, v: version, t: updatedAt });
  const imagePath = `${path}/share.png?${revision}`;
  return { path, url: site.url + path, imagePath, imageUrl: site.url + imagePath };
}

export function skillShareImage(ref: SkillShareRef) {
  const { imageUrl } = skillShareLinks(ref);
  return { url: imageUrl, secureUrl: imageUrl, ...skillCardSize, type: "image/png",
    alt: `${ref.name} · ${ref.version} | ContextKit Skill Marketplace` };
}
