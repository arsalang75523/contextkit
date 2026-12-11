import { freezeDue } from "./builder-campaign";
let started = false;
export function startBuilderWorker() {
  if (started) return;
  started = true;
  async function tick() {
    try {
      await freezeDue();
    } catch {
      console.warn("Builder leaderboard freeze deferred.");
    }
    setTimeout(tick, 30000).unref();
  }
  setTimeout(tick, 1000).unref();
}
