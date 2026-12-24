import assert from "node:assert/strict";
import test from "node:test";
import { unstable_doesMiddlewareMatch as matches } from "next/experimental/testing/server";
import { NextRequest } from "next/server";
import { config, middleware } from "../middleware";
import { canonicalPagePaths } from "./crawl-policy";

const apex = "https://contextkit.pro";
const alias = "https://www.contextkit.pro";

test("the public alias redirects page reads, before login and content negotiation", () => {
  for (const path of [...canonicalPagePaths, "/docs/api", "/docs/redoc", "/share", "/marketplace/exp_demo",
    "/dashboard/credits", "/dashboard/login", "/dashboard/signup", "/dashboard/verify-email", "/dashboard/reset-password"]) {
    const url = alias + path + "?q=hello%20there&q=2";
    assert.ok(matches({ config, url }), path);
    for (const method of ["GET", "HEAD"]) {
      const res = middleware(new NextRequest(url, { method, headers: { accept: "text/markdown" } }));
      assert.equal(res.status, 308);
      assert.equal(res.headers.get("location"), apex + path + "?q=hello%20there&q=2");
      assert.match(res.headers.get("cache-control") ?? "", /no-store/);
    }
  }
});

test("behind TLS termination both hops keep the public hostname and the post-login destination", () => {
  const listener = "http://localhost:3000/dashboard/credits?tab=balance";
  const aliasHop = middleware(new NextRequest(listener, { headers: { host: "WWW.ContextKit.pro:443" } }));
  assert.equal(aliasHop.headers.get("location"), apex + "/dashboard/credits?tab=balance");
  const loginHop = middleware(new NextRequest(listener, { headers: { host: "contextkit.pro" } }));
  assert.equal(loginHop.headers.get("location"), apex + "/dashboard/login?returnTo=%2Fdashboard%2Fcredits%3Ftab%3Dbalance");
  const signedIn = middleware(new NextRequest(listener, { headers: { host: "contextkit.pro", cookie: "ck_session=fixture" } }));
  assert.equal(signedIn.headers.get("location"), null);
});

test("protocol, callback, payment, discovery and static resource routes have no alias redirect", () => {
  for (const path of ["/mcp", "/oauth/authorize", "/oauth/token", "/oauth/register",
    "/.well-known/oauth-protected-resource/mcp", "/api/dashboard/auth/google/callback",
    "/api/dashboard/credits/checkout", "/api/dashboard/credits/top-up", "/api/dashboard/credits/authorize", "/api/dashboard/credits/verify",
    "/api/skills/compile", "/marketplace/exp_demo/share.png", "/_next/static/file.js", "/openapi.json"]) {
    assert.equal(matches({ config, url: alias + path }), false, path);
  }
  for (const path of ["/share-card", "/social-card-v7.jpg"]) {
    assert.equal(middleware(new NextRequest(alias + path)).headers.get("location"), null);
  }
});

test("only safe methods and the exact www host can trigger the canonical redirect", () => {
  for (const method of ["POST", "PUT", "PATCH", "DELETE", "OPTIONS"]) {
    assert.equal(middleware(new NextRequest(alias + "/dashboard/login", { method })).headers.get("location"), null);
  }
  for (const host of ["contextkit.pro", "localhost:3000", "www.contextkit.pro.example"]) {
    const req = new NextRequest("https://" + host + "/pricing", { headers: { host, "x-forwarded-host": "www.contextkit.pro" } });
    assert.equal(middleware(req).headers.get("location"), null);
  }
});
