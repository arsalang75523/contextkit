import assert from "node:assert/strict";
import test from "node:test";
import { accountAccessHref, accountDestination } from "./account-access";

test("registration lands on the profile and returning users land on the dashboard", () => {
  assert.equal(accountDestination("signup"), "/dashboard/profile");
  assert.equal(accountDestination("signup", "/dashboard/keys"), "/dashboard/profile");
  assert.equal(accountDestination("login"), "/dashboard");
  assert.equal(accountDestination("login", "/dashboard/profile"), "/dashboard/profile");
});

test("OAuth continuations survive switching between sign-in and signup", () => {
  const target = "/oauth/authorize?client_id=demo&state=example";
  for (const intent of ["login", "signup"] as const) {
    assert.equal(accountDestination(intent, target), target);
    assert.equal(new URL(accountAccessHref(intent, target), "https://contextkit.pro").searchParams.get("returnTo"), target);
  }
});

test("Playground sign-in can return only to the plain Playground page", () => {
  for (const intent of ["login", "signup"] as const) {
    assert.equal(accountDestination(intent, "/playground"), "/playground");
    assert.equal(new URL(accountAccessHref(intent, "/playground"), "https://contextkit.pro").searchParams.get("returnTo"), "/playground");
  }
  for (const target of ["/playground/other", "/playground#run", "/playground?returnTo=https://evil.example"]) {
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
