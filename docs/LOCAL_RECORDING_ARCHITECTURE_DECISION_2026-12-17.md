# Local recording architecture decision — 2026-12-17

**Status: PROVISIONAL — not a product/release acceptance.** This decision records the current source design for the Windows-first local recorder in open PR #188. The exact engineering Page and its acceptance criteria have not been located in the repository or in the inspected PR materials. The decision cannot be finalized against that Page until its source and revision are supplied. Physical Windows acceptance, FFmpeg distribution approval, independent privacy/security review, and legal/IP approval are separate gates and are not waived here.

## Context and scope

MockMate is desktop-first with a private-beta mobile client. The current recorder uses Electron's display and microphone capture paths, stores encrypted WebM chunks and manifests in the app's local data directory, and has no recorder upload, cloud sync, or backup path. It remains source-only on this PR; it is not in the published v1.7.0 installer. This document does not authorize a public release or expand the product scope.

The recorder is deliberately distinct from:

- Live's separate audio-to-transcription/AI path, which may send data according to the selected BYOK or Managed mode; and
- Phone Companion, which relays only the latest bounded question/hint snapshot under its separate hosted-account controls. Neither path changes the local recorder's no-media-upload boundary.

See [local recording privacy boundary](LOCAL_SESSION_RECORDING.md), [recording roadmap and gates](RECORDING_ROADMAP.md), [general architecture](ARCHITECTURE.md), and [Kore.ai/Artemis comparison](ARTEMIS_ARCH_COMPARISON_2026-12-03.md).

## Decision

Keep the recorder **desktop-first, Windows-first, local-only** for this source-only phase. Do not add a direct-browser or browser-extension recorder as part of PR #188. Keep app-managed recording media under `userData/recordings`, encrypted with per-account-scope keys wrapped by Electron `safeStorage`, and do not upload it. Continue to fail closed on unsupported secure storage, authorization mismatch, missing keys, and unverified encrypted media. Keep legacy retention protected when no authenticated explicit policy exists or prior legacy-protection state is present; preserve a valid existing policy only when it was not already legacy-protected, unless the user explicitly adopts a policy.

This is a provisional architecture choice, not evidence that Windows capture, AV sync, packaging, licensing, physical acceptance, or the engineering Page criteria have passed.

## Client-shape comparison

| Option | Fit for the current use case | Security / data implications | Decision |
|---|---|---|---|
| **Electron desktop app** | Existing MockMate shell; the current source can request a selected display/window, collect Windows display-loopback audio and microphone input, and composite optional webcam PIP. It can keep media in app-managed local storage and wrap keys with OS secure storage. | Requires installation, signing and platform-specific capture/packaging acceptance. Capture indicators and meeting-app share previews vary; content protection is not a universal invisibility guarantee. No covert-capture claim is allowed. | **Selected for the current Windows-first source phase**, subject to physical Windows, privacy, packaging and legal gates. |
| **Direct browser** | A web client can request user-selected display/tab capture in supported browser/OS combinations, but it cannot promise system audio from every meeting client or capture another native desktop app. Support depends on the browser's permission model and the selected source. | Browser storage and key handling do not inherit Electron `safeStorage`/DPAPI. Browser storage alone would not establish the current encrypted-at-rest contract. A prototype would need explicit storage/key, download, recovery, and browser/OS acceptance. | **Not selected.** Reconsider only against a supplied requirement and a browser-specific prototype/acceptance plan. |
| **Browser extension** | Can integrate with selected browser pages/tabs where extension APIs permit; it does not provide a general capture path for native Zoom/Teams/Meet clients or arbitrary desktop sources. | Introduces browser-specific permissions, review/distribution and privacy disclosures, plus a separate update/security boundary. It must not bypass browser capture prompts or meeting consent. | **Not selected.** No extension or permission expansion is in PR #188 scope. |

These are architecture constraints and source-level comparisons, not a completed compatibility survey across every browser, conferencing build, or operating-system version. The missing engineering Page may add or change the acceptance requirements.

## Kore.ai / Artemis intellectual-property boundary

The existing comparison document uses public Kore.ai/Artemis product documentation to describe public feature concepts and compare them with MockMate's independently implemented ARCH policy/runtime. For this recorder decision:

- Do not copy Kore.ai/Artemis source code, non-public documentation, proprietary prompts, datasets, traces, screenshots, credentials, or customer/workspace data into MockMate or its tests.
- Do not reverse-engineer private interfaces or imply partnership, endorsement, compatibility, or equivalence. Use a product name only as necessary to identify the public comparison; do not use vendor marks as MockMate branding.
- No Kore.ai/Artemis code or customer data is part of the recorder implementation. The separate public MCP package/license note in the comparison document is not approval to add that package or to use hosted Artemis services.
- Any later code/package reuse, MCP integration, trademark use, or customer-data transfer requires review of the exact source/license and applicable legal, privacy, workspace-access, region, retention, and commercial terms. **Legal/IP approval remains an external gate.**

This section is a scope boundary, not legal advice or a substitute for counsel's written approval.

## Audio/video synchronization

Current source behavior is:

1. The selected display/window produces the video source; `createCompositeVideo()` draws the screen plus optional webcam PIP to a canvas and requests a 30-FPS canvas stream.
2. `buildCaptureAudio()` creates a 48-kHz `AudioContext`, routes Windows display/loopback audio to the left channel and the microphone to the right channel, then produces one stereo audio track.
3. One `MediaRecorder` receives the composite video track and stereo audio track and writes ordered WebM chunks. The configured video targets are 3 Mbps at 720p and 5 Mbps at 1080p; audio is configured for 192 kbps.

The single MediaRecorder/container gives the tracks one recording session, but does **not** prove a bound on capture-device clock drift, startup offset, dropped frames/samples, audio-device buffering, or long-session lip-sync. Existing unit/source tests do not establish physical Windows AV alignment. The release roadmap requires checking the selected source and intended left/right channels; it does not contain the missing Page's numeric AV-sync tolerance.

Once the engineering Page is provided, record its exact AV acceptance criterion here. Until then, a useful *characterization* (not a replacement criterion) is a consented synthetic Windows capture with a visible timecode/frame marker and known audio pulses, checked at the beginning, middle, and end in the selected resolutions and with webcam off/on. Report measured offset/drift, device/OS, encoder and file duration. Do not claim sync acceptance without the Page's required tolerance and the physical test.

## Storage economics and operational cost

The current encoder configuration gives a planning estimate before container overhead:

- 720p: `(3.000 + 0.192) Mb/s × 3,600 s ÷ 8` ≈ **1.44 GB per hour** (decimal units).
- 1080p: `(5.000 + 0.192) Mb/s × 3,600 s ÷ 8` ≈ **2.34 GB per hour** (decimal units).

That is bitrate arithmetic, not a guaranteed file size; actual output depends on browser/Electron encoder behavior, content and container overhead. Six hours (four 90-minute sessions) would be roughly 8.6 GB at the 720p target or 14.0 GB at 1080p, before overhead. Webcam is composited into the video rather than stored as a second editable track. Measure actual file sizes on the exact Windows package before setting quotas or capacity claims.

Local-first storage has no cloud storage/transfer invoice, but consumes the user's disk, requires free-space checks and cleanup, and does not provide cloud backup or cross-device recovery. Current retention offers 7, 30 (default), or 90 days, or keep-until-deleted for new recordings; the latter can grow without automatic expiry. This PR does not add a visible total-storage meter or a per-account storage quota.

No cloud provider or monthly cloud price is selected. If opt-in backup/sync is later approved, estimate using measured `active users × recording hours/user × measured GB/hour × retained months`, then add the chosen region/class's GB-month price, request and lifecycle charges, egress, replication/backup, encryption/key management, audit and support costs. Do not put interview media in MongoDB or proxy large media through Express. Require explicit opt-in and separate deletion, access, data-residency and recovery acceptance before implementation. See the conditional cloud milestone in the [recording roadmap](RECORDING_ROADMAP.md).

## Engineering-Page acceptance criteria — BLOCKED

The requested engineering Page was not found in the repository or the inspected PR review material. Existing session contracts and the recording roadmap describe related implementation details, but are not substitutes for that Page's acceptance criteria. No Page text, threshold, owner decision, or acceptance result is inferred here.

Provide the exact Page URL or exported text, including revision/date and the relevant acceptance section. Then record each criterion verbatim with its evidence and status:

| Page criterion (verbatim; pending source) | Source/requirement reference | Implementation/test evidence | External acceptance evidence | Status |
|---|---|---|---|---|
| **BLOCKED — exact Page not supplied or located** | Page URL/revision required | Do not infer | Do not infer | **OPEN** |

The decision remains provisional until this table is populated from the actual Page and the resulting acceptance is independently reviewed. Do not replace it with `SESSION_CONTRACT_v1.md`, generic session timestamps, or this ADR's characterization suggestions.

## Independent Phone Companion review (source-level)

This review traced the desktop UI/relay builder, hosted Express routes/model, account-deletion route, and mobile SecureStore/lifecycle code independently of the recording store. It establishes source and mocked-route behavior only; it does not claim a hosted-account or physical-device acceptance.

| Criterion | Source-level finding and regression evidence | Status / residual |
|---|---|---|
| Authorization and disclosure | Desktop pairing is available only in Managed mode with a hosted account; every `/companion` route uses `requireAuth`. The paired identity is taken from the authenticated request, not the client body. Desktop and mobile copy say the phone receives bounded text only, not recording media. | **Code/tests pass.** Real hosted session/expiry acceptance remains open. |
| Account isolation | Creation stores the authenticated owner; pairing's atomic query includes that owner; reads, snapshots and deletion filter by both object ID and owner. Mobile stores the opaque companion ID under an owner-specific SecureStore key. Route/session tests reject another owner and recover only the matching device account. | **Code/tests pass.** Physical A/B account-switch testing remains open. |
| Pairing and revocation | The 12-character random code is HMAC-hashed at rest, hidden from normal model selection, expires after 10 minutes, and is atomically consumed once; the code fields are unset on pair. Desktop Stop and phone Stop request deletion of the owner-bound relay; account deletion removes the account's relay rows with the hosted account data. Desktop now discards the in-memory pairing code after pair/expiry/end. | **Code/tests pass.** Real-device one-use and revoked-session testing remains open. |
| TTL and deletion | A relay row has a two-hour expiry/TTL index as a cleanup safety net; account deletion includes relay deletion with the hosted account data. Responses use `Cache-Control: no-store`. | **Source/model tests pass.** Mongo TTL monitor timing is asynchronous; two hours is the expiry threshold, not a precise deletion SLA, and cleanup can occur later. |
| Network failures | Hosted route-storage exceptions return generic, no-store 503 responses without echoing database details. Desktop refresh/publication retry with bounded backoff. Mobile polling reports retryable failures; Stop/sign-out attempts DELETE, clears its local ID even if offline, and reports incomplete relay cleanup; the server TTL/desktop cleanup remains the fallback. | **Mocked failure tests pass.** Hosted outage, reconnect and physical lifecycle tests remain open. |
| Sensitive-data cleanup and media boundary | The desktop allowlist and backend sanitizer accept only the latest question and bounded hint fields; raw audio, transcript history, résumé, profile, screen data and recorder media are not part of this contract. Mobile persists only the owner-scoped opaque ID, not pairing code or hint text. Successful Stop/delete clears the server snapshot; failed cleanup may leave the last hint until a later cleanup or TTL, as disclosed. Recording media remains local and never enters the phone relay. | **Source/tests pass.** Do not claim immediate deletion while offline; exact hosted retention/access logs remain to be reviewed. |

Evidence paths include `src/live/companionRelay.test.js`, `src/LiveCompanion.hint.test.js`, `backend/src/routes/liveCompanion.test.js`, `backend/src/routes/me.delete.test.js`, and `mobile/src/domain/companionSession.test.ts`. No credentials or real call data were used. Physical iOS/Android tests and a hosted Mongo end-to-end run are still required before broader acceptance.

## Required evidence and release gates

- Exact-head root regression, API smoke, production build, Linux/Windows CI, mobile checks, and packaged Windows validation must be recorded for the exact PR candidate; CI artifacts are not physical Windows acceptance.
- Physical Windows x64 acceptance must verify source selection, 720p/1080p, audio channels, AV sync against the Page criterion, camera opt-in, consent/disclosure, retention, account isolation, migration, interrupted recovery, playback, export and deletion.
- Independent security/privacy review and legal/IP review remain open. Exact FFmpeg binary/license/distribution approval is a separate release gate.
- Do not publish a public release or set release-approval variables from this decision record.

## Change control

Revisit this decision only when the actual engineering Page is available, a new supported client/source is required, measured Windows capture or storage results contradict this design, or product/legal/security requirements change. Any future direct-browser, extension, cloud-sync, or cross-platform capture proposal needs its own scoped acceptance, privacy, storage, and release review.
