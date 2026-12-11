import { setTimeout as wait } from "node:timers/promises";
import { heartbeat, intervalMs } from "./heartbeat.mjs";
import { jsonResponse } from "./api.mjs";

const key = process.env.AMBASSADOR_WORKER_TOKEN;
if (!key || key.length < 32) throw Error("scoped_worker_token_required");
const stop = new AbortController();
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => stop.abort());
async function bridge(action, data) {
  const r = await fetch("http://app:3000/api/ambassador/internal/" + action, {
    method: "POST",
    headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
    body: JSON.stringify(data),
    redirect: "error",
    signal: AbortSignal.any([stop.signal, AbortSignal.timeout(15000)])
  });
  if (!r.ok) throw Error("internal_service_unavailable");
  return jsonResponse(r);
}
while (!stop.signal.aborted) {
  try {
    await heartbeat(process.env, bridge);
  } catch {
    console.error("Ambassador heartbeat unavailable; no automatic replay.");
  }
  await wait(intervalMs(process.env.MOLTBOOK_HEARTBEAT_INTERVAL), undefined, { signal: stop.signal }).catch(
    () => {}
  );
}
