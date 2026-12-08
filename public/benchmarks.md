# ContextKit token reduction examples

Canonical page: [benchmarks](https://contextkit.pro/benchmarks). These are previously documented example runs on different planning payloads, not a new benchmark, a live average, or a savings guarantee. Output tokens count the useful response body, not just the prose summary. Reductions are rounded.

| Operation | Mode | Input tokens | Output tokens | Reduction |
| --- | --- | ---: | ---: | ---: |
| Summarize | micro | 1,357 | 35 | 97% |
| Summarize | compact | 1,690 | 330 | 80% |
| Compress context | default | 190 | 67 | 65% |
| Handoff | default | 612 | 184 | 70% |
| Extract profile | memory-enrichment | 118 | 74 | 37% |
| Upload then summarize | compact | 2,710 | 663 | 76% |

Use `micro` for a small checkpoint, `compact` for structured continuation state, and handoff when the next agent needs decisions, blockers and next steps. In the upload example, the token comparison is for summarization; an upload by itself stores input and does not perform inference.

For your own payload, compare the returned metrics and check that the next agent can recover the required state. [Request examples](https://contextkit.pro/examples.md) | [Agent documentation](https://contextkit.pro/docs.md) | [OpenAPI](https://contextkit.pro/openapi.json)
