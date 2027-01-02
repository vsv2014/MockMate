# For developers

MockMate is an Electron + React + Node/Express workspace with a local API shim, an optional hosted backend, and standalone Agent Skills. This page is the map; the linked documents are the detail.

## Set up the workspace

Requires Node.js **24.x**. Install from the lockfiles, then launch Electron:

```bash
git clone https://github.com/vsv2014/MockMate.git
cd MockMate
npm ci
npm --prefix backend ci
npm run electron:dev
```

`npm run dev` starts the local API and Vite without Electron. `npm run doctor` checks the local setup. Full walkthrough: [Developer onboarding](../../ONBOARDING.md).

## Verify a change

| Check | Command |
| --- | --- |
| Unit/contract tests | `npm test` |
| Mocked API smoke | `npm run smoke:api` |
| Production build + output verification | `npm run build` then `npm run verify:vite-output` |
| Version/platform contract | `npm run verify:platform` |
| Combined local gate | `npm run verify` |
| Mobile typecheck + tests | `npm run mobile:verify` |

## Where things live

| Question | Answer |
| --- | --- |
| How do requests, storage, and IPC fit together? | [Architecture](../ARCHITECTURE.md) — including the code-ownership map |
| How do I host the backend / Managed AI? | [Deploy backend](../DEPLOY_BACKEND.md) |
| How are sessions measured and evaluated? | [Evals](../EVALS.md) · [Session metrics](../SESSION_METRICS.md) · [Diagnostics](../DIAGNOSTICS.md) |
| What is pending or gated? | [Roadmap](../ROADMAP.md) · [Validation status](../evidence/VALIDATION_STATUS.md) |
| How do releases ship? | [Release process](../RELEASE.md) · [Release checklist](../RELEASE_CHECKLIST.md) · [Signing](../../SIGNING.md) |
| What is the agent/contributor workflow? | [Agent workflow](../../AGENTS.md) |

## Documentation model

- **This site** is the curated, user-facing documentation, generated from `docs/guide/` by `npm run docs:build`.
- **`docs/`** holds the full record: current engineering guides, proposals, and historical dated reviews. Paths are preserved because workflows and existing links consume them.
- [`docs/README.md`](../README.md) is the index of all of it; [`docs/DOCUMENTATION.md`](../DOCUMENTATION.md) explains the cleanup, categories, and publishing rules.

> [!TIP]
> Update the owning guide when behaviour or setup changes. Put open work in the roadmap and exact results in validation evidence — never rewrite dated test results.
