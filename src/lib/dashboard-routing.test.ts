import test from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { middleware } from "../middleware";

test("signed-out registration, login, verification, and recovery are accessible", () => {
  for (const path of ["/dashboard/verify-email?token=example", "/dashboard/reset-password?token=example", "/dashboard/login", "/dashboard/signup"]) {
    const response = middleware(new NextRequest(`https://contextkit.pro${path}`));
    assert.equal(response.headers.get("location"), null);
    assert.equal(response.headers.get("x-middleware-next"), "1");
  }
});

test("signed-out private dashboard still redirects to login", () => {
  const response = middleware(new NextRequest("https://contextkit.pro/dashboard/profile"));
  assert.equal(response.status, 307);
  assert.equal(response.headers.get("location"), "https://contextkit.pro/dashboard/login?returnTo=%2Fdashboard%2Fprofile");
});
