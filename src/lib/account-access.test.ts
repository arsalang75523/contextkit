import assert from "node:assert/strict";
import test from "node:test";
import { accountAccessHref, accountDestination, liveRequestNeedsSignIn } from "./account-access";

test("registration lands on the profile and returning users land on the dashboard", () => {
  assert.equal(accountDestination("signup"), "/dashboard/profile");
  assert.equal(accountDestination("signup", "/dashboard/keys"), "/dashboard/profile");
  assert.equal(accountDestination("login"), "/dashboard");
  assert.equal(accountDestination("login", "/dashboard/profile"), "/dashboard/profile");
});

test("only an explicit 401 session error opens the live request sign-in dialog", () => {
  const unauthorized = { error: { code: "unauthorized", message: "Session required." } };
  assert.equal(liveRequestNeedsSignIn(401, unauthorized), true);
  for (const status of [200, 403, 429, 500]) {
    assert.equal(liveRequestNeedsSignIn(status, unauthorized), false);
  }
  for (const payload of [null, {}, { error: "unauthorized" }, { error: { code: "invalid_api_key" } }]) {
    assert.equal(liveRequestNeedsSignIn(401, payload), false);
  }
});

test("OAuth continuations survive switching between sign-in and signup", () => {
  const target = "/oauth/authorize?client_id=demo&state=example";
  for (const intent of ["login", "signup"] as const) {
    assert.equal(accountDestination(intent, target), target);
    assert.equal(new URL(accountAccessHref(intent, target), "https://contextkit.pro").searchParams.get("returnTo"), target);
  }
});

test("live request sign-in can return to plain Demo and Playground pages", () => {
  for (const intent of ["login", "signup"] as const) {
    for (const path of ["/demo", "/playground"]) {
      assert.equal(accountDestination(intent, path), path);
      assert.equal(new URL(accountAccessHref(intent, path), "https://contextkit.pro").searchParams.get("returnTo"), path);
    }
  }
  for (const target of ["/playground/other", "/playground#run", "/playground?returnTo=https://evil.example", "/demo/other", "/demo#run", "/demo?returnTo=https://evil.example"]) {
    assert.equal(accountDestination("login", target), "/dashboard");
    assert.equal(accountDestination("signup", target), "/dashboard/profile");
  }
});

test("account pages never allow external, ambiguous, or recursive destinations", () => {
  for (const target of ["https://evil.example/dashboard", "//evil.example", "/\\evil.example", "/%2F%2Fevil.example", "/dashboard/login", "/dashboard/signup", "/oauth/authorize", "/oauth/authorize?x=1#external"]) {
    assert.equal(accountDestination("login", target), "/dashboard");
    assert.equal(accountDestination("signup", target), "/dashboard/profile");
  }
});
