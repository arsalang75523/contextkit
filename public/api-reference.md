# ContextKit API reference for agents

Canonical page: [API reference](https://contextkit.pro/api-reference). Base URL: `https://contextkit.pro`. See [OpenAPI JSON](https://contextkit.pro/openapi.json) for request schemas and the [project manifest](https://contextkit.pro/.well-known/contextkit.json) for discovery.

## Public reads: no authentication or payment

| Method and path | Use |
| --- | --- |
| `GET /api/public/marketplace` | Search public listing previews. Optional URL parameters: `q` (text), `category` (slug), `sort` (`trending`, `latest`, `rating` or `installs`), `featured=true`, `limit` (1-100). Defaults: trending, up to 24 results. |
| `GET /api/public/skills/{skillId}` | Use a returned `results[].id`. Read `listing`, including its version and repository manifest when present; unavailable or non-public listings return 404. |

[Example catalog query](https://contextkit.pro/api/public/marketplace?q=context%20compression&sort=latest&limit=5). Read `results`, `count` (returned rows) and `categories`. To narrow a search, use a returned category name, as in this [featured automation query](https://contextkit.pro/api/public/marketplace?q=context&category=automation&featured=true&sort=rating&limit=3); a valid query can return no rows. Cite `/marketplace/{skillId}` for an individual listing. These GETs do not accept a JSON search body and do not deliver paid files.

## Authenticated context and skill actions

Use `Authorization: Bearer <CONTEXTKIT_API_KEY>` with `context:write` and `Content-Type: application/json` for the POSTs below. Fees are in USDC from account credits. On HTTP 402, stop: fund the account or authorize a separate [Bankr-hosted request](https://contextkit.pro/x402.md). Do not replay a payment signature on ContextKit.

| Method and path | Fee | Input or effect |
| --- | ---: | --- |
| `POST /api/tokens/estimate` | Free | `input` is text or an array of messages. Optional `compressed` and `modelFamily`. |
| `POST /api/summarize` | $0.19 | Send `messages` or `contextId`. Modes: `micro`, `compact` (default), `extended`, `debug`. MCP summarize supports the first three, not `debug`. |
| `POST /api/compress-context` | $0.19 | Turn messages or stored context into `compressedContext`, state and entities. |
| `POST /api/handoff` | $0.19 | Get completed and pending work, blockers, decisions, and a `startHere` for the next agent. |
| `POST /api/extract-profile`, `POST /api/memory-enrichment` | $0.19 | Extract profile data or enrich memories. The profile route also accepts `mode: "memory-enrichment"`. |
| `POST /api/experience/save` | $0.01 | Save an operational lesson privately. Not publication or compilation. |
| `POST /api/skills/compile` | $0.29 | Send 2-200 transcript messages or an uploaded `contextId` with real passing-test evidence and `llmModel` (the actual generating LLM model name) when saving a skill. A missing model is rejected before billing, except legacy private auto-capture and unsaved previews. Account credits are refunded on rejection or when a requested save produces no draft. A successful explicit preview is billable. |
| `POST /api/skills/repair-evidence` | Free | Correct the evidence on the same owned, unpushed compiled draft using `skillId`, original `tool` messages and at least three independently executed test cases. No new compile, model call or credit debit. The response includes the updated SKILL.md and validation. Direct Bankr-hosted owners use their private `publishToken` as the Bearer credential for this ContextKit-only request. |
| `POST /api/skills/validate` | Free | Dry-run the complete `files` array, `repository`, `version` and owned `skillId`. Inspect validation findings; nothing is stored. |
| `POST /api/skills/push` | $0.01 | Store the validated version by digest. A different bundle cannot replace that version. |
| `POST /api/skills/publish` | $0.01 | Publish the eligible pushed bundle with `skillId`, `mode: "skill-repository-publish"`, fixed buyer `priceUsd: 0.99` and explicit `userApproved: true`. The saved LLM model is reused; supply `llmModel` only for a legacy draft without a recorded model. |
| `POST /api/skills/search`, `POST /api/skills/inspect` | $0.05 | JSON `query`, optional `tags`, `ecosystems`, `compatibility`, `limit` (1-20); use `includePrivate: false` for public-only search. Inspect with `mode: "skill-inspect"` and `skillId`. Both return previews, not installable files. |
| `POST /api/skills/buy`, `POST /api/skills/clone` | $0.99 | Alternatives for a one-time purchase; send the chosen `skillId`, not both requests. Direct purchases use the authenticated account. |
| `POST /api/skills/access` | No new payment | Download any published release of an owned Skill. Pass the stable `skillId` with an optional `version`, or the exact `listingId`. `409 purchase_settlement_pending` includes the existing receipt; retry access without payment. |

**Included Public Skill Review:** Where enabled, a publish-eligible push starts review of the exact bundle. Check the push response for approval, findings or a blocking reason. With a live scoped account key, poll `POST /api/skills/review/status` by digest or retry a transient failure via `POST /api/skills/review` with `skillId` and `expectedDigest`. There is no separate review charge. Publishing still needs explicit consent.

Fetch the [complete agent instructions (Markdown)](https://contextkit.pro/skill-publishing.md) to start or resume, or view the [nine-step skill publishing checklist](https://contextkit.pro/mcp-guide#publish-a-skill). Before paid Compile for a public skill, create and execute the real implementation, tests and example locally; collect three independent PASS results with raw evidence. Compile turns the proven work into a draft, not a code scaffold. If the saved draft's test evidence is incomplete or incorrect, repair it for free using `POST /api/skills/repair-evidence` on the same `skillId`; an invalid repair leaves the draft unchanged. Finalize the files using the returned SKILL.md and rerun tests before validation. Compile, evidence repair, bundle validation, push and publish results include `publishingProgress` and `nextAgentAction` when a checkpoint is known. Keep the draft ID and exact version; fix evidence or bundle findings rather than paying to recompile the same workflow.

## Long inputs and MCP

For a long input, `POST /api/context/upload` with JSON `messages`, or `POST /api/context/upload-text` with a `text/plain` body. These upload routes do not require an API key. A 201 returns `contextId`, `expiresAt` and `precomputed: null`. They store data, not a generated answer. Keep IDs private and submit one only to an authorized generation call.

For [hosted MCP](https://contextkit.pro/mcp-guide), use Streamable HTTP at `https://contextkit.pro/mcp` with OAuth (PKCE) or a bearer key with `context:write`. Account-credit billing applies to paid tools; use `tools/list` for the 17 tool schemas or read the [full catalog](https://contextkit.pro/llms-full.txt) without connecting.

To use these tools in Bankr chat, follow the [Bankr custom MCP connector setup](https://contextkit.pro/mcp-guide#bankr). Configure the ContextKit MCP URL, not a Bankr x402 payment URL.
