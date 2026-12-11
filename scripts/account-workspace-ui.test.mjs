import assert from "node:assert/strict";
import test from "node:test";

// Optional browser regression against a locally built app. No live identity, wallet or payment is used.
const base = process.env.CONTEXTKIT_UI_TEST_ORIGIN;
test("account forms and linked Credits in the browser", { skip: !base, timeout: 90000 }, async t => {
  assert.equal(new URL(base).hostname, "127.0.0.1");
  const { chromium } = await import(process.env.CONTEXTKIT_PLAYWRIGHT_MODULE || "playwright");
  const browser = await chromium.launch({ executablePath: process.env.CONTEXTKIT_TEST_CHROME || undefined });
  t.after(() => browser.close());
  const json = (route, data) => route.fulfill({ json: data });
  const context = await browser.newContext({ serviceWorkers: "block" });
  await context.route("**/*", route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(7000);

  await t.test("signup submit stays inside the card and submits its form", async () => {
    await page.route("**/api/dashboard/auth/providers", route => json(route, { google: true, wallet: true }));
    for (const [width, height] of [[320, 568], [390, 844], [844, 390], [1366, 768], [1440, 900]]) {
      await page.setViewportSize({ width, height });
      await page.goto(base + "/dashboard/signup");
      await page.waitForSelector('button[aria-label="Sign up with Google"]:enabled');
      await page.evaluate(() => document.fonts.ready);
      const geometry = await page.getByRole("button", { name: "Sign up with email" }).evaluate(button => {
        const box = button.getBoundingClientRect(), card = button.closest(".ck-account-card").getBoundingClientRect();
        const content = document.querySelector(".ck-account-content");
        const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
        return { top: box.top, bottom: box.bottom, cardTop: card.top, cardBottom: card.bottom, height: box.height,
          overflow: content.scrollHeight - content.clientHeight,
          clickable: hit === button || button.contains(hit), form: button.form?.id };
      });
      assert.ok(geometry.top >= Math.max(geometry.cardTop, 0) && geometry.bottom <= Math.min(geometry.cardBottom, height),
        JSON.stringify({ width, height, geometry }));
      assert.ok(geometry.clickable && geometry.height >= 44);
      assert.equal(geometry.form, "ck-account-entry");
      if (height >= 568) assert.ok(geometry.overflow <= 1, JSON.stringify({ width, height, geometry }));
    }
    let submitted;
    await page.route("**/api/dashboard/signup", route => {
      submitted = route.request().postDataJSON(); return json(route, { emailVerificationRequired: true });
    });
    for (const input of ["click", "keyboard"]) {
      await page.goto(base + "/dashboard/signup");
      await page.getByLabel("Full name").fill("Fixture User");
      await page.getByLabel("Email address").fill(input + "@example.test");
      await page.locator("#account-secret").fill("Local-browser-fixture");
      if (input === "click") await page.getByRole("button", { name: "Sign up with email" }).click();
      else await page.locator("#account-secret").press("Enter");
      await page.getByRole("heading", { name: "Check your email" }).waitFor();
      assert.equal(submitted.email, input + "@example.test");
    }
  });

  await t.test("Credits shows both balances automatically and retains the active workspace and history", async () => {
    await context.addCookies([{ name: "ck_session", value: "browser-fixture", url: base, sameSite: "Strict", httpOnly: true }]);
    let proved = false, starts = 0;
    const asOf = new Date().toISOString(), active = "fixture-main";
    await page.route(base + "/api/**", route => {
      switch (new URL(route.request().url()).pathname) {
        case "/api/dashboard/me": return json(route, { authenticated: true, account: { id: active, name: "Fixture main" }, signInOptions: "both-with-original" });
        case "/api/auth/credits": return json(route, { ownerId: active, balanceUsd: 1.7, events: [
          { id: "event", type: "grant", amountUsd: 1.7, balanceAfterUsd: 1.7, createdAt: asOf, note: "Fixture history" }] });
        case "/api/dashboard/credits/linked-review/start":
          starts++; return json(route, { authorizationUrl: "https://accounts.google.com/o/oauth2/v2/auth?state=local" });
        case "/api/dashboard/credits/linked-review/finish":
          return proved ? json(route, { main: { amountUsd: 1.7, asOf }, original: { amountUsd: 2, asOf }, combinedUsd: 3.7 }) :
            route.fulfill({ status: 204 });
        default: return json(route, {});
      }
    });
    await page.route("https://accounts.google.com/**", route => route.fulfill({ contentType: "text/html",
      body: '<a href="' + base + '/fixture-return">Verify test identity</a>' }));
    await page.route(base + "/fixture-return", route => {
      proved = true;
      return route.fulfill({ contentType: "text/html", body: '<meta http-equiv="refresh" content="0;url=/dashboard/credits?review=ready">' });
    });
    await page.goto(base + "/dashboard/credits");
    await page.getByRole("button", { name: "Compare both balances" }).click();
    await page.getByText("Verify test identity").waitFor();
    await page.goBack();
    await page.getByRole("button", { name: "Compare both balances" }).click();
    await page.getByText("Verify test identity").click();
    for (let visit = 0; visit < 2; visit++) {
      const comparison = page.getByRole("region", { name: "Credit comparison" });
      await comparison.waitFor();
      for (const amount of ["$1.70", "$2.00", "$3.70"]) assert.ok((await comparison.innerText()).includes(amount));
      assert.ok(await page.getByText("Fixture history", { exact: true }).isVisible());
      assert.ok(await page.getByRole("button", { name: "Refresh comparison" }).isVisible());
      if (!visit) await page.reload();
    }
    assert.equal(starts, 2);
    assert.equal((await context.cookies(base)).find(c => c.name === "ck_session")?.value, "browser-fixture");
  });
});
