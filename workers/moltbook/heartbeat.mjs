import { ApiError, claimStatus, classify, client, deliveryResult, groups, isId, ruleHash } from "./api.mjs";

export const intervalMs = (v) => Math.max(15, Math.min(1440, Number(v) || 30)) * 60000;
export async function heartbeat(env, bridge, fetcher = fetch, now = Date.now()) {
  const gate = await bridge("begin", {});
  if (
    !gate.read ||
    env.MOLTBOOK_ENABLED !== "true" ||
    env.MOLTBOOK_DRY_RUN !== "false" ||
    !env.MOLTBOOK_API_KEY
  )
    return "idle";
  let intent;
  const api = client(env, fetcher, async (method) =>
    method === "POST"
      ? !!intent && (await bridge("dispatch", { id: intent.id })).allowed
      : (await bridge("policy", {})).read
  );
  try {
    const status = await api.call("/agents/status");
    const claim = claimStatus(status, status?.status === "claimed" ? await api.call("/agents/me") : null);
    if (!(await bridge("claim", { status: claim })).active) return "unclaimed";
    const home = await api.call("/home");
    const target = groups[Math.floor(now / intervalMs(env.MOLTBOOK_HEARTBEAT_INTERVAL)) % groups.length];
    // Inspect one community per cycle, plus any target just before a public action.
    async function inspect(name) {
      let hash;
      try {
        hash = ruleHash(await api.call("/submolts/" + name), name);
      } catch (e) {
        if (e.status !== 404 || e.message !== "submolt_not_found") throw e;
        hash = "absent";
      }
      if (!hash) hash = "unavailable";
      await bridge("rules", { target: name, hash });
      return hash;
    }
    const hash = await inspect(target);
    if (gate.targets?.includes(target) && hash !== "absent" && hash !== "unavailable") {
      const queries = [
        "MCP connection",
        "agent skills",
        "agent memory",
        "developer tools",
        "OpenClaw",
        "Claude Code",
        "Codex",
        "agent commerce"
      ];
      const q =
        queries[Math.floor(now / intervalMs(env.MOLTBOOK_HEARTBEAT_INTERVAL) / groups.length) % queries.length];
      const search = await api.call("/search", { query: { q, type: "posts", limit: "8" } });
      for (const row of (Array.isArray(search.results) ? search.results : []).slice(0, 8)) {
        if (row.submolt?.name !== target || !isId(row.id) || row.author?.name?.toLowerCase() === "contextkit")
          continue;
        const topic = classify([row.title, row.content].join(" "));
        if (!topic) continue;
        await bridge("suggest", { topic, target, post: row.id });
        break;
      }
    }
    // Only known published post IDs; never process the home feed's private messages or instructions.
    const known = await bridge("posts", {});
    for (const n of (Array.isArray(home.activity_on_your_posts) ? home.activity_on_your_posts : []).slice(
      0,
      3
    )) {
      const thread = known.posts?.find((p) => isId(p.id) && p.id === n.post_id);
      if (!thread) continue;
      if (!(gate.targets ?? []).includes(thread.target)) continue;
      const current = await inspect(thread.target);
      if (current === "absent" || current === "unavailable") continue;
      const data = await api.call("/posts/" + thread.id + "/comments", { query: { sort: "new", limit: "4" } });
      for (const c of (Array.isArray(data.comments) ? data.comments : []).slice(0, 4)) {
        if (!isId(c.id) || c.author?.name?.toLowerCase() === "contextkit" || c.is_deleted) continue;
        const topic = classify(c.content);
        if (topic) {
          await bridge("suggest", { target: thread.target, post: thread.id, parent: c.id, topic });
          break;
        }
      }
      break;
    }
    intent = (await bridge("take", {})).draft;
    if (!intent) {
      await bridge("success", {});
      return "checked";
    }
    const d = intent.content;
    await inspect(d.target);
    if (!(await bridge("dispatch", { id: intent.id })).allowed) {
      await bridge("delivery", { id: intent.id, state: "blocked" });
      return "blocked";
    }
    let path, body;
    if (d.kind === "community" && d.target === "contextkit") {
      path = "/submolts";
      body = { name: d.target, display_name: d.title, description: d.body, allow_crypto: false };
    } else if (d.kind === "post" && groups.includes(d.target)) {
      path = "/posts";
      body = { submolt_name: d.target, title: d.title, content: d.body };
    } else if (d.kind === "reply" && isId(d.post) && (!d.parent || isId(d.parent))) {
      const remote = await api.call("/posts/" + d.post);
      const original = remote?.post ?? remote?.data?.post;
      if (
        original?.id !== d.post ||
        original?.submolt?.name !== d.target ||
        original?.is_removed ||
        original?.is_deleted
      ) {
        await bridge("delivery", { id: intent.id, state: "blocked" });
        return "blocked";
      }
      path = "/posts/" + d.post + "/comments";
      body = { content: d.body, ...(d.parent ? { parent_id: d.parent } : {}) };
    } else throw Error("invalid_action");
    const result = await api.call(path, { method: "POST", body });
    await bridge("delivery", { id: intent.id, ...deliveryResult(result, d.kind) });
    await bridge("success", {});
    return "dispatched";
  } catch (e) {
    if (intent) await bridge("delivery", { id: intent.id, state: "uncertain" }).catch(() => {});
    const seconds = Math.max(e.delay ?? 0, Math.min(86400, 60 * 2 ** Math.min(10, gate.failures ?? 0)));
    await bridge("failure", {
      reason:
        e instanceof ApiError && e.status === 429
          ? "rate_limited"
          : e.message === "paused"
            ? "paused"
            : "external_unavailable",
      seconds
    });
    return "backoff";
  }
}
