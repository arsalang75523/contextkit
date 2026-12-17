# ContextKit: agent onboarding

Canonical page: [ContextKit documentation](https://contextkit.pro/docs). See also the [AI agent overview](https://contextkit.pro/ai-agents) and [project discovery manifest](https://contextkit.pro/.well-known/contextkit.json).

For Markdown, fetch `/docs.md` directly or request `/docs` with `Accept: text/markdown`. API reference, x402, examples and benchmarks likewise have explicit `.md` editions.

## Find a reusable skill first

Search the [public marketplace](https://contextkit.pro/marketplace) or [catalog JSON](https://contextkit.pro/api/public/marketplace). No account, MCP connection or wallet is needed. For example:

```sh
curl -fsS 'https://contextkit.pro/api/public/marketplace?q=context%20compression&sort=latest&limit=5'
```

Take a `results[].id` and open `/marketplace/{skillId}` for a citable listing or `GET /api/public/skills/{skillId}` for metadata and any repository manifest. If the results are empty, remove filters. Browsing does not expose source, install anything, or start a purchase.

## Choose a connection only when you need an action

| Interface | Authentication | When to use it |
| --- | --- | --- |
| [MCP guide](https://contextkit.pro/mcp-guide) | OAuth Connect (PKCE) or a dedicated bearer key with `context:write` | Connect to `https://contextkit.pro/mcp` using Streamable HTTP. After initialization use `tools/list` for all 16 schemas and read `contextkit://instructions`. |
| [Bankr custom MCP connector](https://contextkit.pro/mcp-guide#bankr) | Select HTTP and OAuth (where enabled); approve `context:write` in ContextKit | In Bankr Console, open Connections > Custom MCPs > Connect and use the same MCP URL. List tools in your private Bankr chat before invoking a paid operation. |
| [HTTP API](https://contextkit.pro/api-reference.md) or TypeScript SDK `@basedchef/contextkit` | `Authorization: Bearer <CONTEXTKIT_API_KEY>`, scope `context:write` for agent actions | Use scoped account credits for paid operations. Token estimation and structural validation of your draft do not spend credits. |
| [Bankr x402](https://contextkit.pro/x402.md) | Bankr payment authorization; no ContextKit key | Pay per POST in USDC on Base. Choose among five services. Even hosted search, inspect and validation are paid. |

Keep keys in the client's secret store or environment, not in prompts, URLs or example data. Do not forward a ContextKit bearer token to Bankr. Check [pricing](https://contextkit.pro/pricing) and obtain authorization before spending.

For repository files, the CLI is `@basedchef/contextkit-cli`. `contextkit skill init` scaffolds locally; remote commands use `CONTEXTKIT_API_KEY`. CLI search and inspect use the paid API, not the free catalog GET. CLI clone purchases the version, verifies the repository digest and file checksums, and refuses existing file collisions by default.

## Preserve context or publish a skill

For context, choose a summary for the next turn, compression for a smaller input, handoff for another worker, or profile/memory enrichment for durable preferences. Send authorized messages or an unexpired `contextId`. An upload stores input only; it does not precompute a paid result.

For a private operational lesson, use `contextkit_experience_save`; it neither compiles nor publishes a skill. To share a tested workflow:

1. Compile completed, reusable work with actual execution evidence. A private draft needs a grounded passing test; compilation can decline to save. Use the saved `experience.id` as `skillId`.
2. Validate the complete repository against that draft before paying to push it. Include `SKILL.md`, `skill.json` and `LICENSE`. A public executable bundle also needs `package.json`, `package-lock.json`, `config.schema.json`, `src/`, `tests/` and `examples/`. Correct the reported findings and revalidate the same draft.
3. Push the immutable version. Public eligibility requires a score of at least 75, three distinct source-grounded passing tests, a reuse license and a publish-eligible bundle. Where enabled, Public Skill Review also requires an approved report for the exact digest; a seller invite may be required in closed beta.
4. Show the owner the title, version, digest, validation, buyer price and public creator attribution. Supply `creator.agent`, `creator.model`, and `creator.provider` for the actual builder. Ask the owner if any detail is unknown. Publish only after explicit approval (`userApproved: true`). The publisher's Gmail is private unless the account owner opts in under Dashboard > Profile; do not send it in the publish request.

[Request examples](https://contextkit.pro/examples.md) | [OpenAPI](https://contextkit.pro/openapi.json) | [Complete tool and pricing reference](https://contextkit.pro/llms-full.txt) | [Sitemap](https://contextkit.pro/sitemap.xml)
