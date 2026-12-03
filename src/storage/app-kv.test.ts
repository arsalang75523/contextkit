import test from "node:test";
import assert from "node:assert/strict";
import { AppKV } from "./app-kv";

test("KV listing and getMany follow cursors past 1000 keys and empty intermediate pages", async () => {
  const keys = Array.from({ length: 1001 }, (_, index) => `audit:${String(index).padStart(4, "0")}`);
  const calls: Array<{ prefix: string; cursor?: string }> = [];
  const namespace = {
    async list(options: { prefix: string; cursor?: string }) {
      calls.push(options);
      assert.equal(options.prefix, "audit:");
      if (!options.cursor) return { keys: keys.slice(0, 1000).map((name) => ({ name })), list_complete: false, cursor: "empty-page" };
      if (options.cursor === "empty-page") return { keys: [], list_complete: false, cursor: "last-page" };
      assert.equal(options.cursor, "last-page");
      return { keys: [{ name: keys[1000] }], list_complete: true };
    },
    async get(key: string) { return { key }; }
  } as unknown as KVNamespace;
  const kv = new AppKV(namespace);
  assert.deepEqual(await kv.list("audit:"), keys);
  assert.deepEqual(calls.map((call) => call.cursor), [undefined, "empty-page", "last-page"]);
  assert.deepEqual(await kv.getMany("audit:"), keys.map((key) => ({ key })));
});

test("KV listing stops on a complete empty page without following a leftover cursor", async () => {
  let calls = 0;
  const namespace = {
    async list() { calls += 1; return { keys: [], list_complete: true, cursor: "ignored" }; }
  } as unknown as KVNamespace;
  assert.deepEqual(await new AppKV(namespace).list("absent:"), []);
  assert.equal(calls, 1);
});

test("KV pagination fails closed instead of returning partial data for missing or repeated cursors", async () => {
  for (const repeated of [false, true]) {
    const namespace = {
      async list() { return { keys: [], list_complete: false, ...(repeated ? { cursor: "stuck" } : {}) }; }
    } as unknown as KVNamespace;
    await assert.rejects(new AppKV(namespace).list("audit:"), /kv_list_cursor_invalid/);
  }
});

test("KV listing propagates later-page failures rather than returning partial financial records", async () => {
  const namespace = {
    async list({ cursor }: { cursor?: string }) {
      if (cursor) throw new Error("storage unavailable");
      return { keys: [{ name: "audit:first" }], list_complete: false, cursor: "next" };
    }
  } as unknown as KVNamespace;
  await assert.rejects(new AppKV(namespace).list("audit:"), /storage unavailable/);
});
