import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { db } from "@/db/client";
import { ambassadorDrafts, competitions, kvStore } from "@/db/schema";
import { initialRules } from "@/lib/builder-campaign";
import { markBuilderConnection } from "@/services/builder-connection";
import * as C from "@/services/builder-campaign";
import * as A from "@/services/ambassador";
import { ambassadorRoutes } from "@/routes/ambassador";
const local =
  process.env.AMBASSADOR_PG_TEST === "1" &&
  /^postgres:\/\/\/ambassador_test(?:_\d+)?$/.test(process.env.DATABASE_URL ?? "") &&
  !!process.env.PGHOST?.startsWith("/") &&
  !process.env.BANKR_LLM_KEY;
const hex = () => randomBytes(12).toString("hex");

test(
  "Postgres: opt-in inference reserves its daily allowance atomically and reports only explicit provider cost",
  { skip: !local },
  async (t) => {
    const env = process.env,
      reserve = 0.01;
    const settings = {
      MOLTBOOK_ENABLED: "true",
      MOLTBOOK_DRY_RUN: "false",
      LLM_PROVIDER: "bankr",
      LLM_MODEL: "fixture-model",
      AMBASSADOR_LLM_KEY: "mock-inference-only",
      AMBASSADOR_LLM_PROVIDER_CAP_CONFIRMED: "true",
      AMBASSADOR_LLM_MAX_CALL_USD: String(reserve)
    };
    const old = Object.fromEntries([...Object.keys(settings), "LLM_DAILY_BUDGET_USD"].map((k) => [k, env[k]]));
    t.after(() => {
      for (const [k, v] of Object.entries(old)) {
        if (v === undefined) delete env[k];
        else env[k] = v;
      }
    });
    Object.assign(env, settings);
    await A.configure({ paused: false, dryRun: false, permission: "mock-inference" });
    const previous = (await A.operatorView()).control.spent;
    const baseline = previous?.day === new Date().toISOString().slice(0, 10) ? previous.micros : 0;
    env.LLM_DAILY_BUDGET_USD = ((baseline + 10000) / 1000000).toFixed(6);
    let calls = 0;
    t.mock.method(globalThis, "fetch", async (url: string, opts: RequestInit) => {
      assert.equal(url, "https://llm.bankr.bot/v1/chat/completions");
      assert.ok(!String(opts.body).includes("http://"));
      calls++;
      return Response.json({
        choices: [{ finish_reason: "stop", message: { content: '{"choice":1}' } }],
        usage: { prompt_tokens: 41, completion_tokens: 5, cost_usd: 0.001 }
      });
    });
    const results = await Promise.allSettled([
      A.assistedDraft("build", "mcp"),
      A.assistedDraft("build", "mcp")
    ]);
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    assert.equal(calls, 1);
    const actual = (await A.operatorView()).control.spent!;
    assert.equal(actual.micros, baseline + 10000);
    assert.ok((actual.tokens ?? 0) >= 46);
    assert.ok((actual.reportedMicros ?? 0) >= 1000);
  }
);

test(
  "Postgres: ownership, MCP opt-in, real canonical ledger, refund, late results, all builder skills, frozen awards",
  { skip: !local },
  async () => {
    const store = db(),
      suffix = hex(),
      slug = "test-" + suffix,
      owner = "acct_" + hex(),
      buyer = "acct_" + hex(),
      other = "acct_" + hex(),
      skill = "exp_" + hex(),
      second = "exp_" + hex();
    const put = (key: string, value: unknown) => store.insert(kvStore).values({ key, value });
    const since = (n: number) => new Date(Date.now() - n * 1000).toISOString();
    await C.createCampaign({ slug, title: "Test competition", rules: initialRules });
    await assert.rejects(
      C.createCampaign({ slug, title: "Duplicate name", rules: initialRules }),
      /slug_in_use/
    );
    assert.equal((await C.campaignView(slug)).state, "draft");
    await C.startCampaign(slug);
    await store
      .update(competitions)
      .set({ starts: new Date(since(120)) })
      .where(eq(competitions.slug, slug));
    const entry = {
      alias: "Local Builder",
      marketplace: "https://contextkit.pro/marketplace/" + skill,
      share: "https://x.com/test/status/123"
    };
    for (const id of [skill, second]) {
      await put("experience:" + id, {
        id,
        kind: "verified-skill",
        ownerId: owner,
        visibility: "public",
        validation: { eligible: true },
        repository: { validation: { publishEligible: true } },
        skill: { name: "Public fixture" },
        createdAt: since(100),
        publishedAt: since(90)
      });
      await put("experience-public:" + id, { id });
    }
    await assert.rejects(C.submitSkill(slug, owner, entry), /enable_mcp/);
    await C.requestMcpCheck(slug, owner);
    await markBuilderConnection(other);
    await assert.rejects(C.submitSkill(slug, owner, entry), /enable_mcp/);
    await markBuilderConnection(owner);
    await C.submitSkill(slug, owner, entry);
    await C.submitSkill(slug, owner, entry);
    await C.requestMcpCheck(slug, other);
    await markBuilderConnection(other);
    await assert.rejects(C.submitSkill(slug, other, entry), /eligible_owned/);
    async function receipt(
      skillId: string,
      idBuyer: string,
      mode: "valid" | "refund" | "pending" | "fake" | "late" | "self"
    ) {
      const id = "buy_" + hex(),
        hash = "0x" + randomBytes(32).toString("hex"),
        req = "req_" + hex();
      const sale = {
        id,
        experienceId: skillId,
        buyerId: idBuyer,
        sellerId: owner,
        identityStrength: "account",
        amountUsd: 0.99,
        billingRequestId: req,
        bankrPayer: "0x" + "2".repeat(40),
        createdAt: since(70),
        ...(mode === "pending"
          ? {}
          : {
              settledAt: mode === "late" ? new Date(Date.now() + 8 * 86400000).toISOString() : since(50),
              settledTxHash: hash
            })
      };
      await put("seller-sale:" + owner + ":" + id, sale);
      await put("experience-purchase:" + idBuyer + ":" + id, sale);
      if (!["pending", "fake"].includes(mode)) await put("skill-sale-verified-tx:" + hash, { purchaseId: id });
      if (mode === "refund")
        await put("credit-event:cred_" + hex(), {
          type: "refund",
          ownerId: idBuyer,
          amountUsd: 0.99,
          requestId: req
        });
    }
    await receipt(skill, buyer, "valid");
    await receipt(second, other, "valid");
    await receipt(second, "acct_" + hex(), "refund");
    await receipt(second, "acct_" + hex(), "pending");
    await receipt(second, "acct_" + hex(), "fake");
    await receipt(second, "acct_" + hex(), "late");
    await receipt(skill, owner, "self");
    const v = await C.campaignView(slug);
    assert.equal(v.board.sales, 2);
    assert.equal(v.board.volumeMicros, 1980000);
    assert.equal(v.board.skills, 2);
    assert.equal(v.board.rows[0].prize, 15);
    assert.equal(v.audit.self, 1);
    assert.equal(v.audit.excluded, 4);
    assert.equal(JSON.stringify(C.publicCampaign(v)).includes(owner), false);
    await store
      .update(competitions)
      .set({ ends: new Date(since(1)) })
      .where(eq(competitions.slug, slug));
    await assert.rejects(C.campaignView(slug, true), /review_closed/);
    const [a, b] = await Promise.all([C.campaignView(slug), C.campaignView(slug)]);
    assert.equal(a.state, "review");
    assert.deepEqual(a.board, b.board);
    await receipt(skill, "acct_" + hex(), "valid");
    assert.deepEqual((await C.campaignView(slug, true)).board, v.board);
    assert.equal((await C.campaignView(slug)).state, "confirmed");
    await assert.rejects(C.submitSkill(slug, owner, entry), /closed/);
  }
);

test(
  "Postgres: draft-only seed, rule changes, manual release, atomic reservation, pause and human reconciliation",
  { skip: !local },
  async (t) => {
    const e = process.env;
    e.MOLTBOOK_ENABLED = "true";
    e.MOLTBOOK_DRY_RUN = "false";
    e.MOLTBOOK_AUTO_PUBLISH = "false";
    // This test owns an explicitly disposable database and uses no external fetch.
    const [guard] = await db().execute<{ db: string }>(sql`select current_database() db`);
    assert.match(guard.db, /^ambassador_test(?:_\d+)?$/);
    await A.prepare();
    await A.prepare();
    assert.equal(
      (
        await db()
          .select()
          .from(ambassadorDrafts)
          .where(sql`content->>'kind'='campaign'`)
      ).length,
      1
    );
    await A.configure({ permission: "mock-permission", dryRun: false, paused: false });
    await A.recordClaim("claimed");
    const target = "mcp",
      post = randomUUID(),
      h = "a".repeat(64);
    await A.observeRule(target, h);
    await A.configure({ target, hash: h });
    await Promise.all([
      A.suggestTopic("connect", target, post, undefined, true),
      A.suggestTopic("connect", target, post, undefined, true)
    ]);
    const rows = await db()
      .select()
      .from(ambassadorDrafts)
      .where(sql`content->>'post'=${post}`);
    assert.equal(rows.length, 1);
    const id = rows[0].id;
    t.after(async () => {
      await db().delete(ambassadorDrafts).where(eq(ambassadorDrafts.id, id));
    });
    await A.decision(id, "approve");
    assert.equal(await A.take(), null);
    await A.observeRule(target, "b".repeat(64));
    await assert.rejects(A.decision(id, "release"), /policy|transition/);
    await A.configure({ target, hash: "b".repeat(64) });
    await A.decision(id, "approve");
    await A.decision(id, "release");
    const leases = await Promise.all([A.take(), A.take()]);
    assert.equal(leases.filter(Boolean).length, 1);
    assert.equal(await A.dispatchAllowed(id), true);
    await A.configure({ paused: true });
    assert.equal(await A.dispatchAllowed(id), false);
    await A.delivery(id, "uncertain");
    assert.equal(await A.take(), null);
    await A.reconcile(id, randomUUID());
    await assert.rejects(A.reconcile(id, randomUUID()), /not_awaiting/);
    const publicDraft = (await A.operatorView()).drafts.find(
      (x) => (x.content as { kind: string }).kind === "campaign"
    )!;
    await assert.rejects(A.decision(publicDraft.id, "approve"), /policy/);
    const k = "a".repeat(48);
    e.AMBASSADOR_WORKER_TOKEN = k;
    assert.equal(
      (
        await ambassadorRoutes.request("/ambassador/internal/policy", {
          method: "POST",
          headers: { Authorization: "Bearer " + k, "Content-Type": "application/json" },
          body: "{}"
        })
      ).status,
      200
    );
    assert.equal(
      (
        await ambassadorRoutes.request("/ambassador/admin/status", {
          headers: { Authorization: "Bearer " + k }
        })
      ).status,
      401
    );
  }
);
