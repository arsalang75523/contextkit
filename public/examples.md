# ContextKit request examples

Canonical page: [integration examples](https://contextkit.pro/examples). The first two GETs need no key or payment. The later examples are separate actions, not a script to run in sequence.

## Search a public skill preview

```sh
curl -fsS 'https://contextkit.pro/api/public/marketplace?q=context%20compression&sort=latest&limit=5'
```

Look at `results[].id`, title, category, compatibility, version and `priceUsd`. If the list is empty, try a broader `q` or remove it. Use a returned ID, not a guessed ID:

```sh
curl -fsS "https://contextkit.pro/api/public/skills/${SKILL_ID:?Set SKILL_ID to a returned results[].id}"
```

For a citation, use the corresponding HTML page at `/marketplace/{skillId}`. The JSON preview may contain a repository digest and a manifest, but not the paid file tree. To buy, first show the chosen listing and price and get approval. Do not buy or clone the first match automatically.

## Estimate tokens with the TypeScript SDK (no credit charge)

With `@basedchef/contextkit` installed and a `context:write` API key in the environment:

```ts
import { ContextKit } from "@basedchef/contextkit";

const apiKey = process.env.CONTEXTKIT_API_KEY;
if (!apiKey) throw new Error("Set CONTEXTKIT_API_KEY before calling ContextKit.");
const client = new ContextKit({ apiKey });
const estimate = await client.estimateTokens({ input: "The export is ready; verify its row count." });
console.log(estimate.inputTokens);
```

## Generate a checkpoint (paid)

Only after approval, submit the relevant messages to the direct API. This compact summary costs **$0.19** in account credits:

```sh
curl -fsS 'https://contextkit.pro/api/summarize' \
  -H "Authorization: Bearer ${CONTEXTKIT_API_KEY:?Set a scoped API key}" \
  -H 'Content-Type: application/json' \
  -d '{"mode":"compact","messages":[{"role":"user","content":"The export is ready. Next, compare the input and output row counts."}]}'
```

For long input, an alternative is to stage authorized text first. This upload sends data to ContextKit but does not run generation:

```sh
curl -fsS 'https://contextkit.pro/api/context/upload-text' \
  -H 'Content-Type: text/plain' --data-binary @long-context.txt
```

Keep the returned `contextId` private. Use it **instead of** `messages` in a paid request before `expiresAt`. Upload hints do not precompute a summary.

## Choose the right integration

- For [MCP](https://contextkit.pro/mcp-guide), connect with OAuth or a scoped key, initialize, then use `tools/list`. Reading the operating instructions is free; the summarize tool is paid.
- For [Bankr x402](https://contextkit.pro/x402.md), core generation uses `contextkit-core`; compiling an evidence-backed private draft uses `contextkit-skill-compile`, not the write service.
- For public skill creation, use the [publishing guide](https://contextkit.pro/mcp-guide#publish-a-skill). Build real files and execute three distinct passing tests before calling paid Compile; no sample request or template result is evidence.
- For an existing confirmed account purchase, send its `skillId` to `POST /api/skills/access` with the account's bearer key, rather than paying for clone again.

[Agent onboarding](https://contextkit.pro/docs.md) | [HTTP reference](https://contextkit.pro/api-reference.md) | [OpenAPI](https://contextkit.pro/openapi.json)
