# Cross-platform feature matrix

This matrix describes **source behavior in the candidate**, not signed-release availability or physical-device certification. Exact evidence belongs to the candidate head in `docs/evidence/VALIDATION_STATUS.md` and the PR description.

| Capability | Desktop | Hosted/backend | Mobile | Canonical rule and verification |
|---|---|---|---|---|
| Session drafts/history | Solo, Live, Kits, and account-scoped History | Session validation and persistence | Prepare/History adapters | `shared/contracts/session.js`; canonical and consumer tests |
| Guided practice | Solo and guided modes retain their existing UI | Mode-based validation; source does not widen hosted authorization | Solo/mock routing preserves payload shape | `isGuidedPracticeMode()` in the session contract; Live/Coding behavior is not changed |
| Phone companion | Desktop Live publishes the latest allowlisted snapshot | Authenticated pairing/snapshot/revocation routes | Pair, poll, and revoke through HTTPS | `shared/contracts/companion.js`; no audio, recording media, or full transcript field |
| HTTP response deadlines | Auth/API/Live adapters | Server routes retain their own provider policy | Mobile API adapter | `shared/transport/httpCore.js`; stalled-body and release tests on both clients |
| SSE hints | Fresh/speculative Live transport | Provider fallback remains in the Live/server adapter | No new paid-retry behavior is implied | `shared/transport/stream.js`; framing, idle, cancellation, and fallback regressions |
| Authentication fencing | Desktop credential/generation adapters | Hosted tokens remain authoritative | SecureStore compare-and-set and replacement-login protection | `shared/auth/sessionGeneration.js`; stale response/login/logout/delete tests |
| Preferences | Device-only desktop settings remain local | PATCH accepts only `mobilePlaybook` and `mobileResponseStyle` | Mobile hosted values use the same normalizers | `shared/preferences/index.js`; unknown/device-only keys are not broadcast |
| Recording retention | Electron source-only recorder; encrypted local media and scoped retention | No recorder upload path is added | Fixed mobile clip/account limits and expiry | `shared/policy/recording.js`; platform limits and legacy behavior remain intentional differences |

## Evidence boundaries

- Unit and contract tests do not prove real provider behavior, OS secure storage, capture, or packaged installation.
- Metro graphs and Expo exports prove module resolution/bundling, not a physical iOS/Android acceptance run.
- Linux/Windows CI packaging checks do not replace signed-release, update, rollback, or physical Windows/macOS acceptance.
- Recording retention centralization does not assert participant consent, add an upload path, or approve FFmpeg distribution.

See [Ownership map](OWNERSHIP_MAP.md) for code decision rights and [Continuation](CONTINUATION.md) for open gates.
