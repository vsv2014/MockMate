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

Run `npm run verify:architecture` and `npm run verify:duplication -- --base origin/main` for these changes. Remove new duplication where possible. Every approved exact-file or block-pair allowance needs its exact fingerprint, reason, owner, and removal criterion in `scripts/duplication-budget.config.json` and `docs/architecture/DUPLICATION_LEDGER.md`, plus the matching approved-budget change. Stale allowances fail.

## Required checks

- Bug fixes must demonstrate red before green when a deterministic reproduction is possible.
- Run focused tests during development, then `npm test`, `npm run build`, and
  `npm run doctor` before a PR that changes runtime behavior.
- Run `npm audit --omit=dev --audit-level=high` for dependency or security-sensitive work.
- Treat mocked provider tests as contract evidence, not proof that live credentials work.
- Treat Linux Electron tests as local evidence, not Windows/macOS certification.
- Keep PRs draft while required physical or hosted release gates remain unverified.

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
