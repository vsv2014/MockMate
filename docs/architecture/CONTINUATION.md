# Architecture continuation — 2026-12-18

## Current candidate

PR **#192** remains a draft on `arena/35e9182d-mockmate`. The shared-contract migration has canonical owners and compatibility adapters for session/companion contracts, preferences, authentication generations, HTTP/SSE transport, and recording retention. The follow-up in this directory adds ownership/continuation guides, a ten-field cross-platform PR record, and a differential duplication-budget gate.

The exact pushed head and its CI results in the PR description are authoritative. Do not copy test counts, bundle results, or CI success from an earlier head.

## Next review sequence

1. Review [Ownership map](OWNERSHIP_MAP.md) and [Feature matrix](FEATURE_MATRIX.md) against the actual adapters.
2. Run `npm run verify:architecture` and `npm run verify:duplication -- --base origin/main`.
3. Run focused canonical/consumer tests, then the full root and mobile verification applicable to the changed surfaces.
4. Inspect exact-head Desktop and Mobile beta CI, including real Expo exports and packaged desktop checks.
5. Record new evidence in `docs/evidence/VALIDATION_STATUS.md` and the PR description; keep unresolved gates explicit.

## Boundaries and excluded work

- No second `shared/` implementation and no wholesale replacement from an unverified branch.
- `shared/policy/recording.js` is already the recording-retention owner; no alternate recording-policy patch is part of this continuation.
- C1 capability DTO, C2 ABL spec separation, C3/C4 connectors, C5 professional graph, C6 AI audit, C7 durable quota, mobile offline sync, and bundle secret scanning remain **separate programme items**. This change does not complete, schedule, or cancel them.

## Still unverified unless separately evidenced

Physical iOS/Android and Windows/macOS behavior, real secure storage/keyrings and capture, hosted Mongo/auth/provider round trips, real provider credentials and usage reconciliation, signed installers, update/rollback, native release packaging, and release approval. Local doctor limitations and exact-head CI results must be reported separately rather than collapsed into a generic “all checks passed” claim.

The separate `mobile/App.tsx` recovery-sign-out and stale-account-deletion UI concerns also remain open; the transport, credential-fencing, documentation, and duplication work here does not close those presentation/recovery flows.

Do not merge, tag, publish, deploy, or mark release gates complete from these architecture documents alone.
