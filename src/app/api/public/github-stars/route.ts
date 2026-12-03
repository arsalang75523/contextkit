import { site } from "@/lib/site";

const revalidateSeconds = 3600;

export async function GET() {
  try {
    const response = await fetch(`https://api.github.com/repos/${site.githubRepository}`, {
      headers: { Accept: "application/vnd.github+json" },
      next: { revalidate: revalidateSeconds },
      signal: AbortSignal.timeout(3500)
    });
    if (response.ok) {
      const { stargazers_count: stars } = await response.json() as { stargazers_count?: unknown };
      if (typeof stars === "number" && Number.isSafeInteger(stars) && stars >= 0) {
        return Response.json({ stars }, {
          headers: { "Cache-Control": "public, max-age=300, s-maxage=3600, stale-while-revalidate=86400" }
        });
      }
    }
  } catch {
    // Let the header render without a count while GitHub is unavailable.
  }
  return Response.json({ stars: null }, {
    status: 503,
    headers: { "Cache-Control": "no-store" }
  });
}
