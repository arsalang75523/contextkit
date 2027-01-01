import { NextResponse, type NextRequest } from "next/server";
import { canonicalPagePaths, markdownAlternates, prefersMarkdown } from "@/lib/crawl-policy";

const publicPreviewPaths = new Set(["/", "/share", "/share-card", "/social-card-v7.jpg"]);
const publicPreviewHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, User-Agent, X-Requested-With, Accept, Range",
  "Access-Control-Max-Age": "86400"
};
const noStorePreviewHeaders = {
  ...publicPreviewHeaders,
  "Cache-Control": "no-store, no-cache, max-age=0, must-revalidate",
  Pragma: "no-cache",
  Expires: "0"
};
const socialPreviewCrawlerPattern = /twitterbot|facebookexternalhit|linkedinbot|slackbot|discordbot/i;
const canonicalOrigin = "https://contextkit.pro";
const sitePages = new Set<string>([...canonicalPagePaths, "/docs/api", "/docs/redoc", "/share"]);

function isSitePage(path: string) {
  const page = path.replace(/\/$/, "") || "/";
  return sitePages.has(page) || page === "/dashboard" || page.startsWith("/dashboard/") ||
    /^\/marketplace\/[^/.]+$/.test(page);
}

function readerLinks(alternate: string) {
  return `<${alternate}>; rel="alternate"; type="text/markdown", </.well-known/contextkit.json>; rel="describedby"; type="application/json"`;
}

export function middleware(request: NextRequest) {
  const path = request.nextUrl.pathname;
  const safeMethod = request.method === "GET" || request.method === "HEAD";
  // Next can expose its Docker listener in nextUrl. The edge preserves Host.
  const host = (request.headers.get("host") ?? request.nextUrl.host).toLowerCase().replace(/:(?:443|80)$/, "");
  if (safeMethod && host === "www.contextkit.pro" && isSitePage(path)) {
    const target = new URL(canonicalOrigin);
    target.pathname = path;
    target.search = request.nextUrl.search;
    return NextResponse.redirect(target, { status: 308, headers: {
      "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer"
    } });
  }
  const alternate = markdownAlternates.get(path);
  const documentRequest = (request.method === "GET" || request.method === "HEAD") &&
    !request.headers.has("rsc") && !request.headers.has("next-router-prefetch") && !request.nextUrl.searchParams.has("_rsc");
  if (alternate && documentRequest && prefersMarkdown(request.headers.get("accept"))) {
    // Serve the public file internally: a reverse proxy's upstream hostname must never reach the reader.
    const target = request.nextUrl.clone();
    target.pathname = alternate;
    target.search = "";
    return NextResponse.rewrite(target, {
      headers: { ...publicPreviewHeaders, Vary: "Accept", "Cache-Control": "private, no-store",
        "Content-Type": "text/markdown; charset=utf-8", "Content-Location": alternate, Link: `<${path}>; rel="canonical"` }
    });
  }

  if (publicPreviewPaths.has(path)) {
    if (request.method === "OPTIONS") {
      return new NextResponse(null, {
        status: 204,
        headers: publicPreviewHeaders
      });
    }

    if (
      path === "/" && documentRequest && socialPreviewCrawlerPattern.test(request.headers.get("user-agent") ?? "")
    ) {
      const shareUrl = request.nextUrl.clone();
      shareUrl.pathname = "/share-card";
      const response = NextResponse.rewrite(shareUrl);
      for (const [key, value] of Object.entries(noStorePreviewHeaders)) {
        response.headers.set(key, value);
      }
      response.headers.set("X-ContextKit-Preview-Rewrite", "/share-card");
      response.headers.set("Vary", "Accept, User-Agent");
      return response;
    }

    const response = NextResponse.next();
    const responseHeaders =
      request.nextUrl.pathname === "/" && ["GET", "HEAD"].includes(request.method)
        ? noStorePreviewHeaders
        : publicPreviewHeaders;
    for (const [key, value] of Object.entries(responseHeaders)) {
      response.headers.set(key, value);
    }
    if (path === "/" && alternate) {
      response.headers.set("Vary", "Accept, User-Agent");
      response.headers.set("Link", readerLinks(alternate));
    }
    if (path === "/share" || (path === "/share-card" && !socialPreviewCrawlerPattern.test(request.headers.get("user-agent") ?? ""))) {
      response.headers.set("X-Robots-Tag", "noindex, follow");
    }
    return response;
  }

  if (alternate) {
    const response = NextResponse.next();
    // Next can replace Vary on prerendered HTML. Do not let a CDN pin one format over the other.
    response.headers.set("Cache-Control", "private, no-store");
    response.headers.set("Vary", "Accept");
    response.headers.set("Link", readerLinks(alternate));
    return response;
  }

  const publicAuthPaths = new Set(["/dashboard/login", "/dashboard/signup", "/dashboard/verify-email", "/dashboard/reset-password"]);
  if ((request.nextUrl.pathname === "/dashboard" || request.nextUrl.pathname.startsWith("/dashboard/")) && !publicAuthPaths.has(request.nextUrl.pathname)) {
    const session = request.cookies.get("ck_session")?.value;
    if (!session) {
      const loginUrl = new URL("/dashboard/login", host === "contextkit.pro" ? canonicalOrigin : request.url);
      if (request.nextUrl.pathname !== "/dashboard") {
        loginUrl.searchParams.set("returnTo", request.nextUrl.pathname + request.nextUrl.search);
      }
      return NextResponse.redirect(loginUrl);
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/", "/ai-agents", "/api-reference", "/benchmarks", "/contact-dev", "/demo",
    "/docs", "/docs/api", "/docs/redoc", "/examples", "/integrations", "/kit", "/marketplace",
    "/marketplace/:skillId", "/mcp-guide", "/playground", "/pricing", "/roadmap", "/staking", "/x402",
    "/share", "/share-card", "/social-card-v7.jpg", "/dashboard/:path*"]
};
