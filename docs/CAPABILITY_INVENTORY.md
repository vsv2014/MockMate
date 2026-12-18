# Capability inventory (2026-12-18)

Classification of every MockMate capability against evidence in this
repository. Denominator: 27 capability groups listed below. Evidence basis:
full Vitest suite (198 files / 1,853 tests passing locally on Node 22 — not a
Node 24 release gate), package scripts, docs/evidence/, open PRs/issues.

**Status legend**

| Class | Meaning |
|---|---|
| IV | Implemented and verified (automated tests pass locally; no physical-device claim) |
| IU | Implemented but unverified (code exists; physical/hosted acceptance open) |
| P | Partially implemented |
| M | Missing |
| EB | Externally blocked |
| D | Intentionally deferred |

Physical-device and signed-build acceptance is tracked in
docs/evidence/VALIDATION_STATUS.md; this inventory does not override it.
Production readiness remains NOT CERTIFIED.

## Inventory

| # | Capability | Class | Evidence / gap |
|---|---|---|---|
| 1 | Electron desktop shell (windows, preload, IPC, session store) | IV | electron/*.test.js (10+ files), CI green; physical Windows/macOS device checks open |
| 2 | Interview Kits (role/resume/JD/focus/playbook) | IV | src/App.interviewKits.test.jsx, shared modules; included in v1.7.0 preview |
| 3 | Solo practice (typed/voice, follow-ups, feedback) | IV | src/Solo.*.test.js, /api/evaluate → evaluateSolo; in preview |
| 4 | Structured LLD rehearsal (shared engine) | IV | shared/rehearsal/* + tests/rehearsal.test.js (19 tests); evals/rehearsal benchmark (12 fixtures) |
| 5 | Design Rehearsal UI (Electron) | IU | src/DesignRehearsal.jsx + UI tests; merged via PR #185; native/live-model acceptance open; source-only (not in v1.7.0 installer) |
| 6 | Agent Skills starter skill + packaging pipeline | IV | skills/mockmate-design-rehearsal (v1.0.0), scripts/skill-package.mjs + 11 tests, CLI lifecycle (install/list/remove/reinstall) and skills.sh audit verified locally |
| 7 | Skills install from GitHub (`skills add vsv2014/MockMate …`) | EB | CLI syntax, clone and discovery verified; succeeds only after skills/ is pushed to the default branch (push requires user authorization) |
| 8 | Session history (account-scoped, local by default) | IV | src/history.js + tests, desktopSessionStore; in preview |
| 9 | Resume Studio (tailoring, PDF/text/LaTeX export) | IV | src/Career.jsx, src/pdf.js tests; in preview |
| 10 | Jobs + skills gap analysis | IV | src/Jobs.jsx, shared/skillsMatrix.js, companyBoards/ycJobs; in preview |
| 11 | Live companion (transcription, hints, screen context) | IU | LiveCompanion tests, deepgramTransport, questionCapture, screenContext; device/mic/hosted acceptance open |
| 12 | Overlay / PiP / pill window | IU | OverlayPanel, pip.js, pill-window-geometry tests; platform capture behavior varies; no invisibility claims |
| 13 | BYOK provider configuration | IV | ApiKeys.jsx, provider-key-plumbing tests, modelRegistry; in preview |
| 14 | Managed AI + hosted backend | P | backend/ + api/ with metering, auth, plans; configuration/hosted-dependent; public preview is BYOK-only |
| 15 | Usage metering / plan limits / reservations | IV | backend/src/middleware/meter.js, plans.js, store.js (atomic reserve/release, fail-closed 503) |
| 16 | Billing (Stripe webhook) | IU | backend/server.js /billing/webhook; no live payment evidence in repo |
| 17 | Local session recording | P | recording-*.cjs + tests; Windows-first, source-only (PR #188 unmerged); physical capture, packaging, FFmpeg licensing gates open |
| 18 | Local recording privacy controls (retention, encryption, no notification) | IV (policy) | verify-public-release.mjs enforces disclosure set; recording-store tests; physical verification pending |
| 19 | Connectors (OAuth connected sources) | P | ConnectedSources tests, connector-gateway, TRACK_B docs; issues #153, #148 open |
| 20 | Mobile companion (Expo Android/iOS) | P | mobile/ private beta v1.5.1 (behind root 1.7.0); no store release |
| 21 | Evals (ARCH Operations replay, promptfoo, rehearsal benchmark) | IV | evals/ suites pass; benchmark requires explicit provider/pricing env |
| 22 | Verification gates (boundary, release, doctor, platform) | IV | npm run verify:* all green locally |
| 23 | macOS/Linux public installers | M | source-only; no current public installer (disclosed on landing/README) |
| 24 | Analytics / product dashboard metrics | P | shared/productIntelligence.js (funnels, redaction) exists; no production telemetry baseline (standalone skills must stay telemetry-free by design) |
| 25 | Marketplace listings (skills.sh, ANG, Agensi, …) | EB | preparation possible locally; submission requires user authorization; ANG listing lacks a working install command (external property) |
| 26 | Commercial skill layer | D | kept outside this repo per PUBLIC_CORE_COMMERCIAL_BOUNDARY.md |
| 27 | Signed releases (Windows Authenticode, macOS notarization) | EB | unsigned preview disclosed; certificates and physical signing runs external |

## Known environment constraints

- Sandbox Node is v22.22.3; package engines require Node >=24 <25. Local test
  results are indicative; Node 24 + CI is the authoritative gate.
- No physical Windows/macOS/Linux/iOS/Android devices are attached to this
  environment; no device acceptance can be claimed from here.
