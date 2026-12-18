# Shared runtime contract and transport handoff

**Date:** 2026-12-18

**Status:** source migration candidate for a draft PR; not a release or hosted/device acceptance record.

## Decision

Keep one runtime-neutral owner for rules that previously had desktop, hosted-backend, and mobile copies. Platform modules remain compatibility adapters: they preserve their existing exports, payload/result shapes, storage locations, and UI behavior while delegating the canonical rule to `shared/`. Do not create a second constants file in a consumer to make an import easier. See the [ownership map](architecture/OWNERSHIP_MAP.md), [feature matrix](architecture/FEATURE_MATRIX.md), and [duplication ledger](architecture/DUPLICATION_LEDGER.md) for the follow-up governance and scanning rules.

The shared runtime boundary is deliberately small. Renderer, native-application, and shared modules must not import Node builtins or privileged `backend/`, `api/_lib/`, or Electron implementation modules. Trusted Node composition roots and operator workflows may retain those imports only through the owned exceptions in `scripts/architecture-boundaries.config.json`; every exception has an owner and a removal criterion, and stale exceptions fail the gate.

## Canonical owners and adapters

| Contract | Canonical owner | Compatibility consumers and preserved boundary |
|---|---|---|
| Session modes, sources, limits, transcript allowlist, draft/payload validation, guided-practice routing | `shared/contracts/session.js` and `.d.ts` | `backend/src/sessionDraft.js`, Mongoose session model, and `mobile/src/domain/session.ts` retain their legacy helpers. `solo` is a guided practice mode alongside `mock`; Live/Coding retain answer-assist behavior. Hosted Solo validation remains mode-based, not source-based. |
| Phone-companion codes, IDs, statuses, bounded question/hint allowlist, received-snapshot normalization, account-scoped storage key | `shared/contracts/companion.js` and `.d.ts` | `src/live/companionRelay.js`, hosted companion route/model, and mobile session/API adapters retain their existing publisher, ingress, and editable-field behavior. Audio, transcript history, profile/resume, screen capture, and recording media are not contract fields. |
| Client error identity and HTTP/SSE transport | `shared/transport/errors.js`, `httpCore.js`, `stream.js` and declarations | Desktop auth/API/Live and mobile API use the same `ApiError`, response-lifetime deadline, cancellation/release, and SSE framing helpers. Existing fallback and provider-error decisions remain in the Live adapter. |
| Authentication and credential generations | `shared/auth/sessionGeneration.js` and `.d.ts` | Desktop and mobile fence older sign-in attempts and stale responses. Credential revisions plus serialized `exclusive()` secure-storage operations provide compare-and-set cleanup; the revision advances only after token removal succeeds, and an old logout/delete must not erase a replacement login or its pairing. |
| Preference ownership and normalization | `shared/preferences/index.js` and `.d.ts` | Desktop local settings retain their storage keys/defaults. Hosted PATCH accepts only explicit `mobilePlaybook` and `mobileResponseStyle` keys; theme, STT language, desktop theme, profile, and unknown keys are not synchronized. |
| Recording retention and mobile recording limits | `shared/policy/recording.js` and `.d.ts` | Electron store/controller/UI retain per-record anchors, legacy protection/adoption, keep-until-deleted behavior, and the six-hour sweep. Mobile retains its fixed clip/account limits and expiry/future-skew rules. This contract does not add a recording upload path. |

Declarations are part of each contract change. Focused tests must cover both the canonical rule and the consumer adapter whose legacy shape is being preserved.

## Transport and authentication invariants

- `timeoutMs` covers connection/headers **and** response-body consumption. `headerTimeoutMs` is independent and is cleared when headers arrive. Fresh and speculative SSE requests use `timeoutMs: 0` plus the shared 15-second `STREAM_HEADER_TIMEOUT_MS`; the API flushes SSE headers before provider work, so this does not impose a provider-failover or total-answer budget.
- SSE consumption retains the 45-second **per-read idle** deadline. A healthy long answer is not cut off merely for being long. LF, CRLF, and CR framing, split delimiters, terminal `done`/`skip`/`error` events, cancellation, and raw speculative-response handoff remain covered.
- A structured provider error, an empty HTTP-200 stream, an idle timeout, or a truncated stream never triggers a second paid hint request. Exactly one compatibility fallback is allowed only for a missing streaming endpoint (404/405/501). No error is emitted after caller abort or generation invalidation.
- Response body readers, clones, JSON/body methods, cancellation, and explicit terminal release must not leave a deadline or abort listener stranded. Cancellation is best-effort and non-blocking when an underlying source's `cancel()` never settles.
- Mobile restore keeps a saved credential on a network failure. Failed hosted deletion preserves the credential. Logout revokes the local credential before awaiting relay cleanup, while remote cleanup remains best-effort and uses only the captured bearer. Compare-and-set and generation checks prevent late cleanup from clearing a newer account's token, owner, or companion ID. Failed token deletion leaves the generation unchanged; interactive logout/401 cleanup reports a storage error instead of proceeding, while successful hosted account deletion remains best-effort and cannot emit a false cleared-session notification. Token, recovery-owner, relay, and pairing outcomes are reported separately: owner-key failure warns without reversing token revocation or hosted deletion, and stale logout rejects without touching a replacement login. The account and recovery UI distinguish authoritative success from incomplete local cleanup.

## Mobile Metro and CI handoff

`mobile/metro.config.js` explicitly adds the repository root to `watchFolders` and resolves modules from mobile `node_modules` before root `node_modules`. This is required for relative imports such as `mobile/src/api.ts` → `shared/transport/*`; a source-only typecheck does not prove Metro can bundle them.

`mobile/scripts/verify-module-graph.mjs` follows reachable shared modules for Android and iOS, applies native/platform extension precedence, and rejects self-imports, cycles, Node builtins, and edges outside mobile/shared runtime code. The root `npm run verify:architecture` checks canonical-consumer adoption, duplicated contract declarations, privileged imports, and owned/stale exceptions. `npm run verify:duplication` separately rejects new byte-identical source-file pairs and new cross-file eight-line normalized block pairs against the merge base, with owned/removable allowances and separate approved budgets. Desktop Linux/Windows and mobile-beta verification jobs check out and assert the exact candidate head, fetch the base ref explicitly, and run both gates with full history; mobile-beta triggers include the scanner/config/test-helper inputs, and personal-APK triggers retain the existing shared/mobile build inputs. Mobile tests and Expo exports remain necessary because static graphs are not native runtime tests.

## Verification and remaining gates

Run the focused contract/consumer tests first, then:

```sh
npm run verify:architecture
npm run verify:duplication -- --base origin/main
npm test
npm run build
npm run doctor
npm audit --omit=dev --audit-level=high
npm --prefix mobile run typecheck
npm --prefix mobile test
# Run both real bundle checks from mobile/:
EXPO_OFFLINE=1 npx expo export --platform android --output-dir /tmp/mockmate-android-export
EXPO_OFFLINE=1 npx expo export --platform ios --output-dir /tmp/mockmate-ios-export
```

The exact candidate results belong in `docs/evidence/VALIDATION_STATUS.md` and the draft PR description. Do not carry forward counts or successful exports from an earlier commit. Normal local `npm ci` may be blocked by the environment's `ffmpeg-static` certificate verification; `--ignore-scripts` is only a source-test workaround and is not native FFmpeg or packaged-runtime verification.

Signed installers, physical Windows/macOS capture and secure-storage checks, physical iOS/Android behavior, hosted Mongo/auth/provider round trips, real provider credentials, and release approval remain unperformed unless separately recorded for the exact candidate. Keep the PR draft; do not merge, tag, publish installers, deploy, or mark those gates complete from this handoff.
