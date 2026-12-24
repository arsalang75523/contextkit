# Contributing to ContextKit

Documentation, tests, bug fixes, and integration examples are welcome. For a change to an API contract, settlement flow, or storage format, open an issue first so we can agree on compatibility and rollout.

## Set up the project

Use Node.js 22, matching CI and Docker.

```bash
npm ci --legacy-peer-deps
npm run build --workspace @basedchef/contextkit
npm run dev
```

See [Local Development](README.md#local-development) for Docker, migrations, and integration configuration. Start with `.env.example` for local runtime settings. Do not commit credentials; use test fixtures and mocks for compute providers, wallets, webhooks, and data stores whenever possible.

## Propose a change

1. Fork the repository, create a branch from `main`, and keep the diff focused.
2. Cover changed behavior with tests. For API changes, update the schema in `src/lib/openapi.ts` and relevant SDK examples. For user-facing changes, include a screenshot or a short verification note.
3. Run the required checks:

   ```bash
   npm run lint
   npm run verify
   ```

   `verify` builds the SDK, checks types, runs application and workspace tests, and builds the website. It does not need production credentials or a funded wallet.

4. Open a pull request against `main` and summarize the change, validation, and any migration or rollout considerations. The **ContextKit verify** check must pass before the change enters `main`.

For regular bugs and suggestions, use the [issue templates](https://github.com/arsalang75523/contextkit/issues/new/choose). Keep security findings out of public issues and pull requests; follow the [security policy](.github/SECURITY.md) instead. All repository participation is covered by the [code of conduct](CODE_OF_CONDUCT.md).
