# Cross-runtime ownership map

**Status:** architecture guide for the shared-contract candidate; not a release certification.

Use this map before adding a constant, validator, transport helper, or policy rule. The detailed compatibility invariants remain in [the shared-contract handoff](../SHARED_CONTRACT_HANDOFF_2026-12-18.md).

## Canonical runtime owners

| Behavior | Canonical owner | Required compatibility surfaces |
|---|---|---|
| Session modes, drafts, transcript normalization, guided-practice routing | `shared/contracts/session.js` + declarations/tests | `backend/src/sessionDraft.js`, `backend/src/models/Session.js`, `mobile/src/domain/session.ts` |
| Companion codes, snapshots, hints, account-scoped pairing keys | `shared/contracts/companion.js` + declarations/tests | `src/live/companionRelay.js`, hosted companion model/route, `mobile/src/domain/` and `mobile/src/api.ts` |
| Client error identity | `shared/transport/errors.js` + declarations/tests | Desktop auth/Live and `mobile/src/api.ts` |
| HTTP deadlines, cancellation, response release | `shared/transport/httpCore.js` + declarations/tests | `src/auth/api.js`, `src/lib/apiClient.js`, Live transport, mobile API |
| SSE framing and consumption | `shared/transport/stream.js` + declarations/tests | `src/live/hintTransport.js`, `src/live/speculativeHint.js` |
| Authentication and credential generations | `shared/auth/sessionGeneration.js` + declarations/tests | `src/auth/api.js`, `src/lib/sessionGen.js`, `mobile/src/api.ts` |
| Preference normalization and hosted/device partitioning | `shared/preferences/index.js` + declarations/tests | `src/lib/aiSettings.js`, hosted `me`/store adapters, mobile session domain |
| Recording retention and mobile recording limits | `shared/policy/recording.js` + declarations/tests | Electron recorder store/controller/UI and `mobile/src/domain/localRecordings.ts` |

A legacy module may preserve its export surface by re-exporting or delegating to the canonical owner. It must not retain a second implementation “for compatibility.” `src/lib/sessionGen.js`, for example, re-exports `createGeneration` from `shared/auth/sessionGeneration.js`; its local tests check that compatibility surface rather than copying the canonical behavior tests.

## Implementation owners

Canonical shared code does not own everything:

- `electron/` owns native windows, capture, IPC, OS key storage, local recording media, packaging, and process lifetimes.
- `backend/` owns hosted authentication, Mongo/file persistence, metering, quota settlement, and managed providers.
- `api/` owns serverless and provider composition roots.
- `src/` owns renderer state, UI, and desktop orchestration.
- `mobile/src/` owns Expo UI, native secure-storage adapters, and mobile orchestration.
- `scripts/` owns operator and verification tooling. Test helpers belong here or beside their tests, not in the production shared runtime boundary.

Trusted cross-boundary imports require an entry in `scripts/architecture-boundaries.config.json` with an owner and removal criterion. Run `npm run verify:architecture` for adoption/privileged-import rules and `npm run verify:duplication` for new copied code. See [Duplication ledger](DUPLICATION_LEDGER.md) and [Platform centralization](PLATFORM_CENTRALIZATION.md).
