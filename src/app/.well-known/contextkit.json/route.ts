import { agentDiscoveryManifest } from "@/lib/agent-discovery";

export const runtime = "edge";

const headers = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "public, max-age=300, s-maxage=3600, stale-while-revalidate=300",
  "Access-Control-Allow-Origin": "*"
};

export function GET() {
  return Response.json(agentDiscoveryManifest, { headers });
}

export function HEAD() {
  return new Response(null, { headers });
}
