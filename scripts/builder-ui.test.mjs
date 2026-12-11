import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import postgres from "postgres";

const address = process.env.CK_COMMUNITY_TEST_ORIGIN;
const local =
  address &&
  /^http:\/\/127\.0\.0\.1:[0-9]+$/.test(address) &&
  /^postgres:\/\/\/ambassador_test(?:_\d+)?$/.test(process.env.DATABASE_URL ?? "") &&
  process.env.PGHOST?.startsWith("/") &&
  process.env.AMBASSADOR_ADMIN_ACCOUNT_IDS === "acct_c0ffee001" &&
  !process.env.MOLTBOOK_API_KEY;
test(
  "private local browser: countdown and standings fit both screens, operator session is required, no live writes",
  { skip: !local },
  async (t) => {
    const { chromium } = await import(process.env.CONTEXTKIT_PLAYWRIGHT_MODULE || "playwright");
    const browser = await chromium.launch({ executablePath: process.env.CONTEXTKIT_TEST_CHROME || undefined });
    t.after(() => browser.close());
    const store = postgres(process.env.DATABASE_URL, { max: 1 });
    const owner = "acct_c0ffee001",
      sid = randomUUID();
    const fixtures = [
      { key: "account:" + owner, value: store.json({ id: owner, name: "Test operator" }) },
      {
        key: "dashboard-session:" + sid,
        value: store.json({ accountId: owner, createdAt: new Date().toISOString() })
      }
    ];
    await store`insert into kv_store ${store(fixtures, "key", "value")}`;
    t.after(async () => {
      await store`delete from kv_store where key in (${"account:" + owner},${"dashboard-session:" + sid})`;
      await store.end();
    });
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route("**/*", (route) =>
      new URL(route.request().url()).origin === address ? route.continue() : route.abort()
    );
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 860 });
      const r = await page.goto(address + "/builders/make-your-ai-agent-earn");
      assert.equal(r.status(), 200);
      assert.equal(await page.getByRole("heading", { level: 1 }).textContent(), "Make Your AI Agent Earn");
      assert.equal(await page.getByText("Entries are not open yet.").count(), 1);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
    }
    assert.equal((await page.request.get(address + "/api/ambassador/admin/status")).status(), 401);
    await page
      .context()
      .addCookies([{ name: "ck_session", value: sid, url: address, httpOnly: true, sameSite: "Strict" }]);
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 860 });
      await page.goto(address + "/dashboard/ambassador");
      await page.getByRole("heading", { name: "Editorial desk" }).waitFor();
      assert.equal(await page.getByRole("button", { name: "Pause all external activity" }).count(), 1);
      assert.equal(
        await page.getByText("Can Your AI Agent Build Something People Want to Buy?", { exact: true }).count(),
        1
      );
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
    }
    assert.deepEqual(errors, []);
  }
);
