import assert from "node:assert/strict";
import test from "node:test";
import * as route from "@/app/.well-known/contextkit.json/route";
import { bankrEndpoints } from "@/content/docs";
import { mcpToolNames } from "@/content/mcp-tools";
import { agentDiscoveryManifest, agentDiscoveryPath } from "@/lib/agent-discovery";
import { bankrHostedUrl } from "@/lib/bankr-x402";
import { site } from "@/lib/site";

test("anonymous GET is stable JSON; HEAD exposes only its public headers", async (t) => {
  const outbound = t.mock.method(globalThis, "fetch", () => { throw Error("unexpected network request"); });
  const get: (request: Request) => Response = route.GET;
  const received = new Request("https://untrusted.invalid/?q=request-marker", {
    headers: { cookie: "session=request-marker", authorization: "Bearer request-marker", "x-forwarded-host": "untrusted.invalid" }
  });
  const response = get(received);
  const head = route.HEAD();
  assert.equal(response.status, 200);
  assert.equal(head.status, 200);
  assert.deepEqual([...head.headers], [...response.headers]);
  assert.match(response.headers.get("content-type") ?? "", /^application\/json\b/);
  assert.match(response.headers.get("cache-control") ?? "", /public, max-age=[1-9]\d*/);
  assert.equal(response.headers.get("access-control-allow-origin"), "*");
  assert.equal(response.headers.get("set-cookie"), null);
  assert.equal(head.body, null);
  const body = await response.text();
  assert.equal(body, await route.GET().text());
  assert.deepEqual(JSON.parse(body), agentDiscoveryManifest);
  assert.doesNotMatch(body, /request-marker|untrusted\.invalid|\/dashboard|\/api\/(?:admin|internal)\/|"(?:publishToken|messages|contextId|state|files|listings)":/);
  assert.deepEqual(Object.keys(route).filter((key) => /^[A-Z]+$/.test(key)).sort(), ["GET", "HEAD"]);
  assert.equal(outbound.mock.callCount(), 0);
});

test("discovery advertises the authenticated MCP catalog and the actual Bankr price per POST", () => {
  const { discovery, mcp, bankrX402 } = agentDiscoveryManifest;
  assert.equal(discovery.authentication, "none");
  assert.equal(discovery.paymentRequired, false);
  assert.equal(discovery.manifest, site.url + agentDiscoveryPath);
  for (const url of Object.values(discovery.documentation)) assert.equal(new URL(url).origin, site.url);
  assert.equal(mcp.url, site.url + "/mcp");
  assert.equal(mcp.authentication.scheme, "Bearer");
  assert.deepEqual(mcp.authentication.credentials, ["api_key", "oauth_access_token"]);
  assert.equal(mcp.authentication.protectedResourceMetadata, site.url + "/.well-known/oauth-protected-resource/mcp");
  assert.equal(mcp.authentication.authorizationServerMetadata, site.url + "/.well-known/oauth-authorization-server");
  assert.equal(mcp.tools.length, 16);
  assert.deepEqual(mcp.tools, mcpToolNames);

  assert.equal(bankrX402.paymentRequired, true);
  assert.equal(bankrX402.network, "base");
  assert.equal(bankrX402.currency, "USDC");
  assert.equal(bankrX402.services.length, 5);
  assert.deepEqual(
    Object.fromEntries(bankrX402.services.map(({ name, price }) => [name, "$" + price])),
    Object.fromEntries(bankrEndpoints.map(({ slug, price }) => [slug, price]))
  );
  for (const service of bankrX402.services) {
    assert.deepEqual(service.methods, ["POST"]);
    if (!process.env.NEXT_PUBLIC_BANKR_X402_BASE_URL) assert.equal(service.url, bankrHostedUrl(service.name));
    if (service.url !== undefined) {
      assert.match(service.url, /^https:\/\/x402\.bankr\.bot\/0x[\da-f]{40}\/[a-z0-9-]+$/i);
      assert.ok(service.url.endsWith("/" + service.name));
    }
  }
});

test("free marketplace discovery describes GET filters and previews, not a paid search or live listings", () => {
  const { page, search, preview } = agentDiscoveryManifest.discovery.marketplace;
  assert.equal(page, site.url + "/marketplace");
  assert.equal(search.method, "GET");
  assert.equal(search.url, site.url + "/api/public/marketplace");
  assert.deepEqual(Object.keys(search.parameters).sort(), ["category", "featured", "limit", "q", "sort"]);
  assert.deepEqual(search.parameters.sort.enum, ["trending", "latest", "rating", "installs"]);
  assert.equal(search.parameters.sort.default, "trending");
  assert.equal(search.parameters.featured.default, false);
  assert.deepEqual(search.parameters.limit, { type: "integer", minimum: 1, maximum: 100, default: 24 });
  const example = new URL(search.exampleUrl);
  assert.equal(example.origin + example.pathname, search.url);
  assert.deepEqual(Object.fromEntries(example.searchParams), { q: "handoff", limit: "5" });
  assert.equal(preview.method, "GET");
  assert.match(preview.skillId, /results\[\]\.id/);
  assert.equal(preview.urlTemplate, site.url + "/api/public/skills/{skillId}");
  assert.equal(preview.pageUrlTemplate, page + "/{skillId}");
});
