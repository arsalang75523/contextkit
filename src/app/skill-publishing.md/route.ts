import { skillPublishingGuideMarkdown, skillPublishingGuideUrl } from "@/content/skill-publishing";

const headers = {
  "Content-Type": "text/markdown; charset=utf-8",
  "Cache-Control": "no-store",
  "Access-Control-Allow-Origin": "*",
  "X-Content-Type-Options": "nosniff",
  Link: `<${skillPublishingGuideUrl}>; rel="canonical", </.well-known/contextkit.json>; rel="describedby"; type="application/json"`
};

export function GET() {
  return new Response(skillPublishingGuideMarkdown, { headers });
}

export function HEAD() {
  return new Response(null, { headers });
}
