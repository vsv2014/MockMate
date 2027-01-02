# MockMate roadmap

MockMate prioritizes reliable interview preparation, grounded coaching, and Live assistance permitted by the session. [Architecture](ARCHITECTURE.md) describes the implementation, [Validation Status](evidence/VALIDATION_STATUS.md) records exact-build evidence, and this roadmap owns pending work.

## Current delivery sequence

Updated December 17, 2026. `main` is at the baseline after [PR #185](https://github.com/vsv2014/MockMate/pull/185); the current open PR #188 branch adds Windows-first local recording but is unmerged and source-only. The December 3 unsigned Windows preview predates both. The [unreleased changelog](../CHANGELOG.md) covers STT ownership, connector fixtures, design rehearsal and local recording. Device, provider and hosted gates remain open. Historical local-branch review records are not current status.

| Priority | Workstream | Next acceptance |
|---|---|---|
| P0 | Desktop release and packaging | Verify the exact Windows x64 and macOS artifacts on devices. Exercise install, upgrade, rollback, account continuity, and packaged local services. Check capture permissions, display disconnect, reload, and sign-out. Release signing and trusted update checks are in the release checklist. [Checklist](RELEASE_CHECKLIST.md) · [Packaging #116](https://github.com/vsv2014/MockMate/issues/116) · [Dependencies #120](https://github.com/vsv2014/MockMate/issues/120) |
| P0 | Structured design rehearsal | Verify cancellation/commit ordering, bounded provider attempts, partial-grade recovery, retry baseline, cost/attempt accounting and end-to-end deadline. Confirm exact revision and real-provider quality before promoting to an installer. [Merged source](https://github.com/vsv2014/MockMate/pull/185) |
| P0 | Agent Skills distribution | **All nine prioritized skills v1.0.0 shipped** (design-rehearsal, hld-rehearsal, role-interview-kit, coding-practice, arch-critique, behavioral-rehearsal, resume-gap, tech-communication, professional-readiness), each packaged and locally verified: validator, deterministic multi-skill zip pipeline, skills CLI lifecycle, skills.sh audit. Next: push to default branch (authorization), verify the GitHub install command end-to-end, record first tracked installs, then maintain per docs/SKILLS_ECOSYSTEM.md. [Skill index](../skills/README.md) · [Registry](DISTRIBUTION_REGISTRY.md) |
| P0 | Local session recording | Keep local-first and source-only until release gates close. On the exact packaged Windows artifact, verify capture/system/mic channels, stop/recovery, per-account encryption and isolation, retention and legacy adoption, deletion, and manifest privacy. Complete physical Windows acceptance, packaged secure-storage checks, independent security/privacy review, and exact FFmpeg acceptance/licensing before distribution; CI is not device or legal approval. [Scope](LOCAL_SESSION_RECORDING.md) · [Phased recording roadmap](RECORDING_ROADMAP.md) · [Release gate](RELEASE_CHECKLIST.md) |
| P0 | Solo and History | Repeat Kit → practice → feedback → restart on native SQLite. Check interrupted attempts, failed saves, score retry, deletion, two-account switching, and migration of saved jobs and résumé drafts. [SQLite storage](DESKTOP_SQLITE_PILOT.md) · [Account migration #78](https://github.com/vsv2014/MockMate/issues/78) |
| P0 | Native connectors | Test GitHub, Drive and Calendar with a supported OS keyring and two test accounts. Exercise authorization, cancellation, refresh, revocation, reviewed import, indexing, retrieval in Solo and Live, and deletion on a build containing the merged fixes. [Connector contract](TRACK_B_CONNECTED_ACCOUNTS_OAUTH.md) |
| P0 | Credentials and provider transfer | Verify Managed account and 401 handling against a deployed service. Close long-lived BYOK STT key exposure and verify credential storage. Make provider fallback, screenshot transfer and log-export data boundaries clear in Settings. |
| P1 | Live audio, vision and answer quality | Run the packaged Live protocol with voice, screenshot, interruption and provider failure fixtures. Measure first visible content, endpoint delay, missed or duplicate turns, partial response recovery and cost. Review two-channel capture and vision failure reports against the exact build. [Live acceptance](LIVE_60_MIN_ACCEPTANCE.md) · [Vision #130](https://github.com/vsv2014/MockMate/issues/130) · [Audio #131](https://github.com/vsv2014/MockMate/issues/131) |
| P1 | Model selection and reasoning | Compare exact models and effort settings on the same questions, including hard coding, system design, follow-ups and document evidence. Hold production defaults until verified accuracy, completion, latency and cost justify promotion. Extend compatibility and safe catalog variants after that baseline. [Benchmark](../evals/models/README.md) |
| P1 | Workspace UI | Improve Settings, Live controls, Sources staging, Solo advanced options and narrow History actions. Verify keyboard use, screen readers, system scaling and long labels. [UI contract](READABLE_DESKTOP_UI.md) · [UI #125](https://github.com/vsv2014/MockMate/issues/125) |
| P1 | User data on the server (audit T.1) | Mirror profile, saved jobs, session history and live checkpoints into MongoDB. `docs/ARCHITECTURE.md` §2 records the per-store gap: no model or route at all for saved jobs, `PATCH /me` carries 6 of the profile's ~13 fields, and desktop session rows carry `report`/`config`/`setup` shapes the hosted `Session` model rejects while `normalizeTranscript` would drop live `role: 'hint'` rows. Reconcile the caps (local 60 sessions/90 days, SQLite 10,000, hosted 500) with a stated rule, then migrate. Blocked on the T.1 exceptions: BYOK keys, transient capture, offline cache. |
| P1 | Retention period for hosted content | Export and account deletion now reach every store, but no retention rule exists for hosted sessions, documents or résumé text — nothing expires in code and no period is published. Needs an owner/counsel number, then a TTL index or sweep with a deletion test. [Security & privacy](guide/security-and-privacy.md) |
| P1 | Managed and billing | Exercise production HTTPS/WSS, Mongo, Deepgram, metering, rate limits, graceful settlement and crash reconciliation. Validate email delivery and Stripe webhook replay, downgrade and failure paths. Compare Managed and BYOK with the same deterministic provider failures. [Hosted setup](DEPLOY_BACKEND.md) · [STT accounting #69](https://github.com/vsv2014/MockMate/issues/69) |
| P1 | Public product documentation | Maintain release metadata, website/dashboard links, README and current source availability; run the offline consistency check on every build. Capture verified product media from an approved clean test workspace. [Release guide](RELEASE.md) |
| P1 | Codebase maintenance | Extract screenshot orchestration with one native listener. Separate Live audio and journal lifetimes. Address repeated STT transport and release staging steps after recording parity. Enforce the embedded preview feed check. |
| P2 | ARCH and mobile | Validate copied-outcome retention after History deletion, explicit diagram completion, and hosted screen quota settlement against provider usage. Extend Operations replay from the screenshot rate-limit case to key reload and stopped service. Run device-based mobile practice, document upload and phone-companion round-trip checks; qualify desktop Duo separately. [Mobile beta](MOBILE_BETA.md) |

## Release gates

- Run the release checklist on the artifact that would ship. Record installation, update, rollback, supported capture modes and sign-out on the target operating system. [Release process](RELEASE.md) · [Checklist](RELEASE_CHECKLIST.md)
- Qualify the merged connector changes with native keyring and OAuth evidence before publishing an artifact that includes them. Recheck the exact head and GitHub checks for subsequent changes.
- Website accessibility is verified at markup level only (`scripts/public-pages.test.js`): link and asset resolution, alt coverage, decorative SVG handling, skip links, drawer keyboard logic, and the inline-script/event-attribute counts. Focus rings, contrast, modal focus restore and rendering still need a real browser, which is also the blocker for CSP enforcement (P1-13).
- Report evaluation results with their commit, artifact or fixture category. Dated release records preserve the original test counts and limitations. [Validation history](evidence/VALIDATION_STATUS.md)

## Product backlog after stabilization

### Practice, voice and learning

- Curate a searchable question bank with role, company, topic and difficulty, and record each question’s provenance. Preserve Kit and document grounding throughout the practice flow.
- Improve voice practice, interruption handling and attempt replay. Validate accent/noise coverage with synthetic or consented material, then compare endpointing changes by error and delay.
- Add searchable session history and rubric-based progress. Cite transcript or attempt evidence and support retention, export and deletion.
- Make optional meeting detection offer an explicit **Start Session** action. Evaluate false positives and resource use with capture starting only after consent.
- Evaluate a coding practice workspace with bounded runners and progressive practice hints. Measure correctness, complexity and explanation quality before expanding to a system-design canvas.

### Managed product and integrations

- Reconcile streamed-second reservations against provider invoices and leases after crashes. Validate replay, downgrade, account deletion and retention before expanding hosted billing.
- Design opt-in encrypted history/profile sync and aggregate diagnostics with tenant boundaries, retention, export and deletion. [Session sync proposal](SESSION_CONTRACT_v1.md)
- Compare learned endpointing, adaptive routing and connector SDK proposals on quality, latency, permission scope and additional spend before enabling them. [Integration issue #153](https://github.com/vsv2014/MockMate/issues/153)

### Mobile and Duo

- Verify typed and voice practice, native upload and session recovery on physical iOS and Android devices. Record audio interruption, network loss, token expiry, account deletion and privacy-label evidence. [Mobile beta](MOBILE_BETA.md)
- Plan offline-safe profile/history, weak-area drills and reminders after reliable beta sync. Keep queued actions and sync state visible.
- Source implementation now pairs a phone to desktop Live through an authenticated HTTPS relay: one-use account-bound code, current-question/current-hint snapshot only, and deletion/TTL cleanup. Remaining acceptance: real hosted backend and physical iOS/Android round trips, background/foreground recovery, code expiry/replay/wrong-account tests on device, and privacy/retention review. Treat the desktop companion as a separate product surface from Duo; do not imply phone call-audio capture or desktop feature parity. [Mobile beta](MOBILE_BETA.md)

### ARCH and career

- Validate reviewed evidence, claims, quotes and approved outcomes through selection, revision, conflict and deletion. Continue to requirement↔résumé and interview↔job evidence links after those checks pass. [Professional model](PROFESSIONAL_MODEL.md)
- Evaluate proposed coaching against a pre-declared rubric and same-input comparisons. Establish spend limits before introducing post-session inference or broader analytics.
- Consider local referral follow-up reminders and user-confirmed send after consent and provider policy review. Keep candidate claims grounded in reviewed material.
- Validate early partner workflows with consented sharing, aggregate reporting and clear assessment rules after individual retention is proven.
