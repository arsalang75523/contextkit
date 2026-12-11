import { createHash } from "node:crypto";
import { createElement } from "react";
import { ImageResponse } from "next/og";
import { SkillShareArt } from "@/components/skill-share-art";
import { skillCardEdition, skillCardSize } from "@/lib/skill-sharing";
import { ExperienceService } from "@/services/experience-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Params = { params: Promise<{ skillId: string }> };

async function card(request: Request, { params }: Params, head: boolean) {
  const { skillId } = await params;
  const skill = /^exp_[a-f0-9]{24}$/.test(skillId) ? await new ExperienceService().publicShareCard(skillId) : null;
  if (!skill) return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });

  const hash = createHash("sha256").update(skillCardEdition).update(JSON.stringify(skill)).digest("hex");
  const etag = `W/"${hash}"`;
  const headers = {
    "Content-Type": "image/png", "Cache-Control": "public, max-age=0, must-revalidate", ETag: etag,
    "X-Content-Type-Options": "nosniff"
  };
  // Visibility is checked even for conditional requests and old, versioned URLs.
  if (request.headers.get("if-none-match")?.split(",").some(value => {
    const tag = value.trim(); return tag === "*" || tag.replace(/^W\//, "") === `"${hash}"`;
  })) return new Response(null, { status: 304, headers });
  if (head) return new Response(null, { headers });
  return new ImageResponse(createElement(SkillShareArt, { skill }), { ...skillCardSize, headers });
}

export function GET(request: Request, params: Params) { return card(request, params, false); }
export function HEAD(request: Request, params: Params) { return card(request, params, true); }
