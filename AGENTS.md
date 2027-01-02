# MockMate agent workflow

MockMate is an Electron, React, Node.js, and Express interview companion. Treat
provider/model behavior, Live streaming, audio capture, screenshots, local data,
desktop updates, and packaging as release-critical surfaces.

## Evidence rules

- Inspect the actual implementation and current branch before making claims.
- Distinguish verified behavior from planned, mocked, or physically unverified work.
- Do not call a release ready without evidence from the exact candidate commit and
  the applicable real Windows/macOS package, install, update, smoke, and rollback checks.
- Extend existing modules and test harnesses. Avoid parallel replacements of working paths.
- Preserve user data and privacy boundaries. Never log prompts, answers, credentials,
  resume contents, audio, screenshots, or other customer content.

## Durable STT engineering gates

Durable usage-lease, stream-claim, and account-revocation changes are release-critical. Keep these as permanent regression gates rather than one-off review scripts:

- Demonstrate deterministic red/green coverage for account deletion before identity lookup, during startup reservation/dispatch, at the pre- and post-provider-construction boundaries, and for active or cross-instance streams. Assert the close code, provider construction/activation/audio-forwarding state, exactly-once provider cleanup, and exactly-once quota settlement/refund.
- Run the real-Mongo deletion-session and claim-isolation regression with the supplied session; preserve unrelated accounts, claims, and additive registry fields. Retain independent-process fencing, crash recovery, bounded reconciliation, rolling-upgrade fail-closed, and singleton-contention coverage.
- Run the full root suite serially with `--no-file-parallelism`; when a real MongoDB integration URI is available, also run the backend suite against it. Do not describe a focused or earlier-commit run as exact-head verification.
- Keep the Electron packager cold-load regression bounded and run it in the full root suite. A larger test timeout is harness evidence only; it does not prove a product updater fix or replace the real packager assertion.
- Preserve the managed `/api/stt-stream` PCM16/16 kHz/mono boundary and the separate LiveKit Duo/Room audio topology. Local provider stubs are contract evidence, not hosted provider or physical-device acceptance.

## Development workflow

For a reproducible defect, use the project roles in `.codex/config.toml`:

1. `explorer` traces the execution path and records the concrete trigger.
2. `qa` adds a failing regression to the nearest existing harness.
3. `implementer` makes the smallest compatible fix.
4. `reviewer` checks correctness, coupling, and test quality.
5. Add `security` for auth, provider keys, uploads, quotas, local data, or updates.
6. Add `release_guard` when behavior affects packaging, installers, updates, deployment,
   rollback, or release evidence.

Run independent roles in parallel only when they own separate files or are read-only.
The parent agent resolves conflicts and checks the final diff. External actions remain
separate from local implementation: pushing branches, opening or commenting on PRs or
issues, changing third-party systems or credentials, merging, tagging, publishing
installers, deploying, and marking release gates complete all require explicit user
authorization for that action or workflow.

## Code Review Rules

These rules apply to GitHub automated reviewers as well as the internal review
role. Review the actual PR diff and relevant callers, tests and contracts at its
current head. Report actionable regressions introduced by the change, with an
exact file/line, trigger, impact and a minimal corrective direction. Prioritize
P0/P1 correctness, security, privacy, data loss and release blockers; avoid
style-only comments, speculative issues, unrelated legacy findings and duplicate
threads. A clean review is valid; missing review evidence is not a clean review.

- **Auth, storage and payments (`backend/`, `api/`, `shared/`):** verify server-side
  ownership, authorization, validation, revocation, usage/billing idempotency,
  concurrency, bounded quotas, deletion/export parity and secret/data redaction.
  Never trust a client-supplied identity, plan, revision or provider choice.
- **Electron and desktop (`electron/`, `src/`):** check IPC boundaries, renderer
  isolation, account-scoped persistence, cancellation and exactly-once cleanup,
  recording consent/media isolation, updater trust and packaged behavior.
- **Mobile and shared contracts (`mobile/`, `shared/`):** inspect offline replay,
  revision conflicts, SecureStore/account isolation, wire/storage compatibility,
  recovery and intentional differences across Android, iOS, desktop and hosted
  adapters. Require regression evidence for changed invariants.
- **CI and releases (`.github/`, `scripts/`, packaging and public metadata):**
  verify exact-head identity, least-privilege permissions, untrusted PR boundaries,
  gated signing/publishing, digest/provenance, rollback and distinctions between
  source, CI candidates, published previews and signed releases. Do not infer
  physical or deployed acceptance from CI or mocks.
- Review changes to security controls and tests themselves. A deleted assertion,
  broad exception, fail-open fallback, swallowed real error or skipped critical
  regression is not an acceptable way to make CI green.

Reviews are advisory evidence, not authorization to merge, deploy, change
credentials, automatically apply suggestions or mark release gates complete.
Request a fresh review of meaningful changes and resolve or explicitly triage
findings before owner merge. See [review setup and acceptance](ONBOARDING.md#pull-request-reviews).

## Optional gstack integration (development only)

- Keep the existing project roles, architecture rules, CI checks, and release
  authorization gates as the source of truth. Do not add gstack to production,
  packaged assets, npm dependencies, CI, or mandatory global hooks.
- When a developer explicitly requests gstack, use the project-local
  .agents/skills/mockmate-gstack/SKILL.md. The portable workflow uses the pinned
  upstream command checker (`node tools/gstack/check-command.mjs doctor`) and
  upstream review references. Run the focused regression suite with
  `node --test tools/gstack/guard.selftest.mjs`. A command preflight is advisory,
  never an authorization or an automatic shell hook.
- When a developer explicitly enables a reviewed, pinned local **full** gstack install,
  use office-hours/CEO review only for uncertain product scope; use engineering
  planning for cross-runtime changes; try a single review pass on risky diffs;
  and use QA against consent-free local/staging fixtures. Do not treat browser
  QA as physical desktop/mobile or signed-package evidence.
- Run a paired evaluation before making any gstack activity mandatory. Keep
  ordinary low-risk edits on the existing workflow. Record exact baseline and
  candidate refs, model, unique confirmed defects, false positives, tests,
  total tokens/cost (unknown if unavailable), wall time, and manual review time.
- Disable telemetry, automatic updates, artifact sync, outside-model review,
  external publishing and deployment unless expressly authorized for the pilot.
  Do not send private plans, customer data, credentials, or code to another
  provider. Unavailable gstack is a normal fallback to existing roles.
- Review, QA and ship output is advisory. Never use gstack shipping or merge
  tooling to supersede existing user authorization, exact-head CI, cross-
  platform contract evidence, or manual signing/physical-device gates.

## Cross-platform contract record

Every PR that adds, moves, or changes a `shared/` runtime contract, or changes the same behavior in multiple runtimes, must include all ten fields below in its description. Use `N/A` with a reason for a genuinely unaffected platform; do not omit a field. Other PRs must state why the record is not applicable. The copyable form is in `PULL_REQUEST_TEMPLATE.md`.

1. **Contract:** behavior and invariants.
2. **Canonical owner:** runtime-neutral path and why it owns the rule.
3. **Desktop adapter:** paths, legacy exports, and preserved behavior.
4. **Hosted adapter:** routes/models/store and API compatibility.
5. **Mobile adapter:** paths, exports, and secure-storage behavior.
6. **Wire and storage compatibility:** payload versions, defaults, keys, and migrations.
7. **Auth and privacy boundary:** identity, credentials, and allowed data.
8. **Intentional platform differences:** behavior that must not be centralized.
9. **Verification:** canonical/adapter tests, graphs, builds, exact-head CI, and unrun gates.
10. **Ownership and removal:** accountable owner, duplication allowances, and removal/rollback criterion.

Run `npm run verify:architecture` and `npm run verify:duplication -- --base origin/main` for these changes. Remove new duplication where possible. Every approved exact-file or block-pair allowance needs its exact fingerprint, reason, owner, and removal criterion in `scripts/duplication-budget.config.json` and `docs/architecture/DUPLICATION_LEDGER.md`, plus the matching approved-budget change. Stale allowances fail. When a change alters repository structure (added or removed areas, modules, contracts, exceptions, or skills), also run `npm run docs:generate` and commit the result so the generated facts in `README.md`, `docs/ARCHITECTURE.md`, and `skills/README.md` stay in sync; `npm run verify:docs` enforces this in CI.

## Required checks

- Bug fixes must demonstrate red before green when a deterministic reproduction is possible.
- Run focused tests during development, then `npm test`, `npm run build`, and
  `npm run doctor` before a PR that changes runtime behavior.
- Run `npm audit --omit=dev --audit-level=high` for dependency or security-sensitive work.
- Treat mocked provider tests as contract evidence, not proof that live credentials work.
- Treat Linux Electron tests as local evidence, not Windows/macOS certification.
- Keep PRs draft while required physical or hosted release gates remain unverified.

## Engineering constitution (scoped instructions)

Public-practice basis (no proprietary code): deterministic CI gates before
merge, preview deployments per PR, small coherent commits, and measurable
quality/latency/cost evidence before scaling AI spend (the working style used
by Harness/Vercel-class delivery pipelines). The rules below are enforceable
here through named checks, not aspirations.

### Execution ledger

- `EXECUTION_CHECKLIST.md` (repo root) is the persistent ledger: requirement
  status, commit references, verification evidence, unresolved failures, and
  genuine external blockers. Update it **in the same commit** as any behavior,
  connector, metering, session, or contract change it describes.
- A row may say `Verified` only with a commit/PR reference and named test or
  CI evidence in the row. `Blocked — external` rows must name the exact
  credential, device, legal, or account dependency and the human action that
  unblocks it. Historical detail stays in `docs/EXECUTION_LEDGER_2026-12-22.md`
  and `docs/evidence/`; do not regenerate completed audits.
- Deterministic enforcement: `npm run verify:execution-ledger` (also covered
  by the unit suite in CI) fails on missing sections, unknown statuses,
  evidence-free `Verified` rows, or blocker-free `Blocked` rows.
- Implemented-but-unused code must be registered in the ledger's
  "Implemented but not used" section with a disposition (dev-only,
  advisory-only, superseded spike, or removal candidate). Unregistered dead
  surface is treated as drift during review.

### Scoped ownership (canonical owners — extend, never parallel-copy)

| Surface | Canonical owner | Rule |
| --- | --- | --- |
| Connector gateway (all providers incl. Composio) | `electron/connector-gateway.cjs` + `electron/composio-adapter.cjs` | One gateway, one vault, per-owner scoping; providers differ only in their adapter branch |
| Composio execution | `backend/src/composioDrive.js`, routes in `backend/src/routes/connectors.composio.js` | Server-side key only; allowlisted read-only tools; userId from JWT, never client |
| Source preview/approval ledger | `src/lib/connectedSources.js` | Deterministic preview, zero LLM calls, explicit approval, dedupe by source+account+hash |
| ARCH evidence | `src/lib/archProfessional.js`, `src/ConnectedSources.jsx` | Verbatim quotes only; graph never invents claims; never on Live path |
| Accounting/metering | `backend/src/middleware/meter.js`, `backend/src/plans.js` | Durable caps, atomic leases, no double-refund (see FIX-3 history) |
| Session/account isolation | `src/lib/accountScope.js`, `backend/src/store.js` | Scoped storage keys; switching accounts never reuses scoped data |
| Cancellation/deadlines | `AbortController` ownership in gateway, recording controller, API routes | Every long operation has one owner that can abort it; purge/close abort in-flight work |
| Model lifecycle + provider transports | `shared/modelRegistry.js`, `scripts/audit-model-lifecycle.mjs`, `api/_lib/anthropicAdapter.js` | `suggestedAlternative` is advisory only; automatic routing stays same-provider/same-endpoint/same-modality |
| Shared contracts | `shared/` + `scripts/verify-architecture-boundaries.mjs` | Single runtime-neutral owner; adapters adapt, never redeclare |
| Commercial price & plan copy | `shared/commercial/catalog.js` + `scripts/generate-pricing-pages.mjs` | Published price cards, price meta, the commercial pricing table and the entitlement matrix/summary are rendered from the catalog (`npm run pricing:check`); `planLabelFor`/`isPaidPlan` are the only plan display mapping in any runtime |
| Duo/Room practice | `src/Duo.jsx`, `src/Room.jsx` | Practice meeting experience; same sandbox/privacy rules as Live |

### Architectural invariants (each maps to a deterministic check)

1. No provider credential, OAuth token, or shared API key in the renderer,
   installer, or source tree. Keys live in OS secure storage (desktop) or
   backend env (server-mediated providers). → secret scans, public-boundary
   verify, connector tests asserting token absence.
2. The Live answer path never calls connectors, sync, or ARCH graph code;
   imported documents are local data by then. → Live-pause tests, offline
   retrieval fixtures with zero connector calls.
3. Every connector operation is bound to the signed-in MockMate account
   (owner-scoped vault, subscriptions, import ledger). → gateway A/B tests.
4. Disconnect/purge revokes local credentials and aborts in-flight work;
   upstream revocation is best-effort and stated, never silent. → gateway
   lifecycle tests.
5. Preview/import is deterministic and LLM-free; approval binds to exact
   source id + revision + SHA-256; reimport dedupes. → reviewed-flow and
   Composio-flow fixtures.
6. Never silently free→paid route, never mix embedding vector spaces, never
   string-only replace a model across endpoint/modality. → lifecycle tests,
   embedding guards.
7. Expensive AI reasoning only where a measurable quality/latency/cost
   justification exists (`evals/`); predictable operations stay deterministic
   code. → evals evidence, no benchmark fabrication.
8. Desktop/mobile parity goes through `shared/` contracts; intentional
   platform differences are recorded in the cross-platform record and the
   ledger, never implicit. → architecture + duplication verifies.

### Deterministic CI map

`npm test` (unit/contract/fixtures incl. ledger verifier) · `npm run build` ·
`npm run verify:architecture` · `npm run verify:duplication -- --base origin/main` ·
`npm run verify:docs` · `npm run verify:platform` · `npm run verify:public-boundary` ·
`npm run verify:composio-sdk` (desktop CI) · `npm run check:composio` (local
readiness only — needs real server env, never a CI gate) · exact-head PR CI
(`verify`, `verify-desktop`, `windows-tests`, Vercel preview). Mocked tests
are contract evidence, not live-provider proof.

## Public product consistency

When changing published releases or public availability claims, update `public/product-release.json`, `public/landing.html`, `public/dashboard.html`, `README.md` and the owning guide together. Run `node scripts/verify-public-release.mjs` and normal build/output checks. Do not promote source-only or private features as released; preserve dated evidence. Public copy must not imply guaranteed invisibility or unauthorized interview assistance.

## Repository boundaries

- `api/`: provider routing, model compatibility, streaming, vision, and serverless APIs.
- `backend/`: hosted auth, metering, managed STT, storage, uploads, and billing.
- `electron/`: desktop lifecycle, IPC, updater, local persistence, packaging behavior.
- `src/`: renderer UI and client orchestration.
- `shared/`: cross-runtime contracts and registries.
- `evals/`: model and prompt regression evidence.
- `docs/evidence/`: version-specific manual and physical verification records.

Do not perform any external action listed above without the user's authorization. Even
when authorized, do not merge, tag, publish installers, deploy, or mark release gates
complete without evidence appropriate to that action.
