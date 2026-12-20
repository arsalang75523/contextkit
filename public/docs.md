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

For a private operational lesson, use `contextkit_experience_save`; it neither compiles nor publishes a skill. For a public skill, fetch the [complete agent instructions (Markdown)](https://contextkit.pro/skill-publishing.md), also linked from the [nine-step publishing guide and copyable agent prompt](https://contextkit.pro/mcp-guide#publish-a-skill). Follow the checkpoints in order:

1. Plan the reusable workflow, input/output contract, file tree, license and three distinct acceptance tests. Check credits without spending.
2. Create the actual working `src/`, `tests/` and `examples/` files and the `skill.json`, `package.json`, `package-lock.json`, `config.schema.json` and `LICENSE` contract in a real workspace. Do not use template assertions as proof.
3. Execute the real test command and runnable example. Collect three independent named PASS results with the exact executed commands, exit codes and original output. For Node TAP, keep the command and complete report together in a source tool message. Fix failures and rerun. **Never call paid Compile at the plan or scaffold stage, before files exist or before tests pass.**
4. With approval for the fee, compile completed work and its test evidence once. Send the actual generating LLM model as `llmModel` and use `autoSave: true`. Keep the saved `experience.id` as `skillId`, its `llmModel`, and the compiled name, version and `skillMarkdown`. Public eligibility requires at least three independent grounded PASS results and a score of at least 75; the one-PASS minimum for private background capture is not sufficient. If the saved draft needs corrected evidence, use `contextkit_skill_repair_evidence` for free before any push, on the same `skillId` with the real logs and named tests. Do not pay to Compile again for evidence-only fixes.
5. Finalize the package using the returned `SKILL.md` and matching name/version in the manifests. Keep the proven source and rerun tests against the final files.
6. Use the free account bundle validator on the exact files. Require both `writeEligible` and `publishEligible`, then retain the digest. Fix local file findings and revalidate the same draft instead of recompiling.
7. With fee approval, push that exact version and confirm the returned digest matches. Do not overwrite it or automatically repeat paid requests.
8. Where enabled, wait for Public Skill Review to approve the exact digest; a seller invite may also be required in closed beta. Show the owner the title, version, digest, tests, validation, buyer price, publish fee and saved LLM model. Ask for explicit publication approval.
9. Publish with `userApproved: true` only after consent and verify the free public preview. The model saved at compile is reused automatically; for an older draft with none recorded, supply the actual original model. The publisher's Gmail stays private unless the account owner opts in under Dashboard > Profile.

When a gate fails, stop and fix that step. Keep the last confirmed `skillId`, version and digest to resume existing work without duplicate charges.

[Request examples](https://contextkit.pro/examples.md) | [OpenAPI](https://contextkit.pro/openapi.json) | [Complete tool and pricing reference](https://contextkit.pro/llms-full.txt) | [Sitemap](https://contextkit.pro/sitemap.xml)
