# Public core and commercial-skill boundary

**Decision:** the repository's public core remains MIT-licensed. Commercial skill instructions and other proprietary skill payloads are maintained and licensed separately, outside this repository. This implements the approved boundary without adding speculative billing, entitlement, or enterprise infrastructure.

## What is public

- The tracked MockMate source, public scenario bank in `shared/rehearsal/scenarios.js`, docs, and build configuration are part of the public core and follow the repository's `LICENSE`.
- Third-party packages are not relicensed by MockMate's MIT license; each retains its own terms.
- A commercial skill, if distributed, must ship with its own explicit license and provenance. It is not present in this checkout, and the repository license must not be used to imply otherwise.

## What must stay outside this repository and its builds

Do not add proprietary skill instructions, skill-only evaluation data, or private distribution assets under a path segment named `commercial-skill/`, `commercial-skills/`, or `private-commercial/` anywhere in the workspace. Those names are ignored by Git as a precaution, but the boundary check intentionally fails if such a directory exists, including when it is untracked or ignored.

The Electron package explicitly includes `shared/**/*`, among other source paths. Do not rely on an implicit packaging exclusion to protect private material. Keep proprietary skill material in its separately controlled distribution, not in `src/`, `shared/`, `api/`, `backend/`, `public/`, `dist/`, installer resources, source maps, or public repository history.

`npm run verify:public-boundary` checks the root MIT declaration and license file, scans the workspace for reserved private-payload paths, and rejects package/build configuration that references those paths. It also rejects untracked or linked first-party build inputs, secret-file names, and linked/non-public registry lockfile dependencies. CI repeats verification on Vite output and packaged ASAR before installer artifact upload. These are structural safeguards, not a content classifier; code review must still verify that public files contain no proprietary skill text or data.

## Staged grading and accounting boundary

Managed staged grading must use the authenticated backend. `backend/server.js` applies `requireAuth`, `checkCap`, and managed-model policy before the evaluation handler. The shared request classifier is used by both managed metering and the standalone handler guard. A single validated grading stage or clarification reserves three server-owned LLM attempt units; the legacy full comparison reserves nine. Server-owned attempt caps include fallback and JSON repair; unused reservations are returned to their original account period. Route classification is canonicalized to match Express. The checkpoint is validated by `shared/rehearsal/engine.js` before any grading provider call, and managed usage is reserved and settled in the durable account-period store. The standalone serverless `/api/evaluate` handler has no authenticated ledger and therefore rejects staged-grading payloads even when its general public-proxy test opt-in is enabled.

Local BYOK operation remains distinct: the user supplies and pays their provider, so managed-plan quotas do not apply there. This is not a path to use MockMate-managed provider credentials without a server reservation.

## Acceptance remains independent

Commercial-skill acceptance is a standalone acceptance surface. It must run against the separately distributed skill artifact and must not depend on Windows/macOS desktop installers, signing, update/rollback, or unrelated desktop release gates. No commercial skill artifact or acceptance specification is included here, so this repository cannot claim that acceptance has been exercised. No commercial-skill test was added to the desktop release workflow.

## Licensing and provenance follow-up

`package.json` and `README.md` already declared MIT; the root `LICENSE` makes that repository-level declaration concrete. The CI provenance job emits a CycloneDX dependency SBOM and an unsigned source-input record tied to the tested commit. These records are traceability evidence, not a signed SLSA/in-toto attestation and not a legal opinion. Review third-party license notices and any missing or ambiguous package metadata before redistributing a production bundle; see [Dependency provenance](DEPENDENCY_PROVENANCE.md).

See [public asset provenance](ASSET_PROVENANCE.md) for the tracked asset inventory, font notice and outstanding ownership checks. Downloadable paid skills are customer-readable; genuinely confidential prompts, evaluation corpora and provider credentials must stay server-side and outside those packages. Private consumers may depend on versioned public contracts; public builds must not depend on private packages. Use a marketplace-independent skill ZIP with its own version, manifest, license and compatibility tests.
