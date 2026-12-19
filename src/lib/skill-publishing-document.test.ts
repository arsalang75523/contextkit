import assert from "node:assert/strict";
import test from "node:test";
import { GET, HEAD } from "@/app/skill-publishing.md/route";
import { skillPublishingGuideMarkdown, skillPublishingGuideUrl } from "@/content/skill-publishing";

test("the complete guide is a free, anonymous Markdown document with a body-free HEAD", async t => {
  const outbound = t.mock.method(globalThis, "fetch", () => { throw Error("unexpected network request"); });
  const get: (request: Request) => Response = GET;
  const response = get(new Request("https://untrusted.invalid/skill-publishing.md?marker=untrusted", {
    headers: { cookie: "session=untrusted", authorization: "Bearer untrusted" }
  }));
  const head = HEAD();
  assert.equal(response.status, 200);
  assert.equal(head.status, 200);
  assert.deepEqual([...head.headers], [...response.headers]);
  assert.equal(head.body, null);
  assert.match(response.headers.get("content-type") ?? "", /^text\/markdown\b/);
  assert.match(response.headers.get("cache-control") ?? "", /no-store/);
  assert.equal(response.headers.get("access-control-allow-origin"), "*");
  assert.equal(response.headers.get("set-cookie"), null);
  assert.ok(response.headers.get("link")?.includes(skillPublishingGuideUrl));
  assert.equal(await response.text(), skillPublishingGuideMarkdown);
  assert.equal(await GET().text(), skillPublishingGuideMarkdown);
  assert.equal(outbound.mock.callCount(), 0);
});
