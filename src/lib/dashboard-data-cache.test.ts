import assert from "node:assert/strict";
import test from "node:test";
import { DashboardDataCache, pendingDashboardData } from "./dashboard-data-cache";

function gate() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => { release = resolve; });
  return { release, promise };
}

test("a warm dashboard tab renders its snapshot without another request", async () => {
  let reads = 0;
  const cache = new DashboardDataCache(async () => ({ data: { reads: ++reads } }));
  const prefetch = cache.load("usage", { background: true });
  assert.equal(cache.load("usage"), prefetch);
  await prefetch;
  assert.deepEqual(cache.get("usage").data, { reads: 1 });
  assert.equal(cache.get("usage").loading, false);
  await cache.load("usage");
  assert.equal(reads, 1);
});

test("foreground tabs jump the queue without starting more than two requests", async () => {
  const releases = new Map(["overview", "usage", "payments", "keys"].map((key) => [key, gate()]));
  const order: string[] = [];
  const cache = new DashboardDataCache(async (key) => {
    order.push(key);
    await releases.get(key)!.promise;
    return { data: { key } };
  });
  const first = cache.load("overview");
  const second = cache.load("usage", { background: true });
  const third = cache.load("payments", { background: true });
  const fourth = cache.load("keys", { background: true });
  assert.equal(cache.load("keys"), fourth);
  assert.deepEqual(order, ["overview", "usage"]);
  releases.get("overview")!.release();
  await first;
  await Promise.resolve();
  assert.deepEqual(order, ["overview", "usage", "keys"]);
  for (const key of ["usage", "payments", "keys"]) releases.get(key)!.release();
  await Promise.all([second, third, fourth]);
  assert.deepEqual(order, ["overview", "usage", "keys", "payments"]);
});

test("refresh retains the snapshot on a temporary failure but removes it after an access denial", async () => {
  let attempt = 0;
  const cache = new DashboardDataCache(async () => {
    attempt++;
    if (attempt === 2) return { error: "Temporarily unavailable", status: 503 };
    if (attempt === 3) return { error: "Access denied", status: 403 };
    return { data: { balance: 10 } };
  });
  await cache.load("credits");
  const refresh = cache.load("credits", { force: true });
  assert.deepEqual(cache.get("credits").data, { balance: 10 });
  await refresh;
  assert.deepEqual(cache.get("credits").data, { balance: 10 });
  assert.equal(cache.get("credits").status, 503);
  await cache.load("credits", { force: true });
  assert.equal(cache.get("credits").data, null);
  assert.equal(cache.get("credits").status, 403);
});

test("clearing an old dashboard session aborts reads and discards late results", async () => {
  const loaded = gate();
  let signal: AbortSignal | undefined;
  const cache = new DashboardDataCache(async (_key, requestSignal) => {
    signal = requestSignal;
    await loaded.promise;
    return { data: { name: "Previous workspace" } };
  });
  const read = cache.load("skills");
  cache.clear();
  assert.equal(signal?.aborted, true);
  assert.equal(cache.get("skills"), pendingDashboardData);
  loaded.release();
  await read;
  assert.equal(cache.get("skills"), pendingDashboardData);
});
