import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const root = new URL("../", import.meta.url);
const compose = spawnSync("docker", ["compose", "version"]).status === 0 ? ["docker", "compose"]
  : spawnSync("docker-compose", ["version"]).status === 0 ? ["docker-compose"] : null;

test("staging explicitly isolates production variables, storage, ports and publishing", { skip: !compose }, () => {
  const sentinel = "production-should-not-be-inherited";
  const rendered = spawnSync(compose[0], [...compose.slice(1), "-f", "compose.builders-staging.yml",
    "--env-file", "/dev/null", "config", "--format", "json"], {
    cwd: root, encoding: "utf8",
    env: { PATH: process.env.PATH, HOME: tmpdir(), BUILDER_STAGE_DB_PASSWORD: "stage-fixture", BUILDER_STAGE_WEBHOOK_SECRET: "stage-secret",
      POSTGRES_PASSWORD: sentinel, DATABASE_URL: sentinel, CONTEXTKIT_ADMIN_TOKEN: sentinel, MOLTBOOK_API_KEY: sentinel,
      BANKR_LLM_KEY: sentinel, AMBASSADOR_ADMIN_ACCOUNT_IDS: sentinel, MOLTBOOK_ENABLED: "true", CONTEXTKIT_AUTO_PAYOUTS_ENABLED: "true" }
  });
  assert.equal(rendered.status, 0, rendered.stderr);
  assert.ok(!rendered.stdout.includes(sentinel));
  const config = JSON.parse(rendered.stdout), { app, postgres } = config.services, e = app.environment;
  assert.deepEqual(Object.keys(config.services).sort(), ["app", "postgres"]);
  assert.equal(config.name, "contextkit-builder-staging");
  assert.equal(config.volumes.builder_stage_data.name, "contextkit-builder-staging_builder_stage_data");
  assert.deepEqual(app.ports.map(p => [p.host_ip, String(p.published), p.target]), [["127.0.0.1", "3100", 3000]]);
  assert.equal(postgres.ports?.length ?? 0, 0);
  assert.equal(config.networks.storage.internal, true);
  assert.deepEqual(Object.keys(postgres.networks), ["storage"]);
  assert.equal(e.MOLTBOOK_ENABLED, "false");
  assert.equal(e.MOLTBOOK_DRY_RUN, "true");
  assert.equal(e.MOLTBOOK_AUTO_PUBLISH, "false");
  assert.equal(e.CONTEXTKIT_AUTO_PAYOUTS_ENABLED, "false");
  assert.equal(e.CONTEXTKIT_CREDIT_TOPUPS_PAUSED, "true");
  assert.equal(e.CONTEXTKIT_SETTLEMENT_WORKER_ENABLED, "false");
  assert.equal(e.LLM_DAILY_BUDGET_USD, "0");
});

test("staging launcher refuses a checkout with a .env before attempting Docker", t => {
  const dir = mkdtempSync(join(tmpdir(), "ck-stage-guard-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "scripts"));
  copyFileSync(new URL("scripts/builder-staging.sh", root), join(dir, "scripts/builder-staging.sh"));
  writeFileSync(join(dir, ".env"), "UNUSED=fixture\n");
  const result = spawnSync("sh", ["scripts/builder-staging.sh", "up"], { cwd: dir, encoding: "utf8" });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /separate clean checkout/);
});
