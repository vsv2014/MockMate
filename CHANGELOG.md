# Changelog

## v1.8.0 source — unreleased
- Release preparation: draft [v1.8.0 release notes](docs/RELEASE_NOTES_v1.8.0.md) and an [evidence record](docs/evidence/v1.8.0.md) for the candidate, plus the current code-signing rules in [SIGNING.md](SIGNING.md#before-you-buy-what-changed-in-the-rules-checked-2027-01-02) — hardware-protected keys since June 2023, 460-day maximum validity, EV no longer bypassing SmartScreen, and the three integration paths that fit (or do not fit) this workflow.

- Hinglish interview language (desktop, web, mobile) and company name as a speech keyterm.
- Desktop/web: Solo score progress and common HR starter questions.
- Desktop, web metadata and mobile versions aligned at 1.8.0. No 1.8.0 native builds or signed releases exist; the published v1.7.0 installer is unchanged.
- Privacy: `GET /me/export` plus cursor-paged `sessions`/`documents`/`companion`/`commercial`/`usage` sections (owner-scoped, `no-store`), and **Account → Export my data (JSON)** in the desktop/web app, which merges those hosted sections with the device-only stores. Provider keys and recording media are excluded by design.
- Fix: the account export now carries the local document text (resume, job descriptions, notes) that the manifest promised but the merge skipped, and it marks itself `complete: false` with the affected section named when a page budget stops it early instead of producing a quietly short file.
- Fix: account deletion on MongoDB left non-financial commercial rows (growth events, referral profile) behind while the file store removed them; both backends now share one carve-out, and `listCommercialRecords` honours `skip`. Financial ledger kinds stay, pending the retention decision.
- Fix: the account usage bars fell back to a hand-typed 100,000-call / 30,000-minute Pro ceiling; the fallback is derived from `shared/commercial/catalog.js` now, so it cannot drift from what the meter enforces.
- Website: the closed mobile docs drawer was still in the tab order, 18 pages repeated a nav with no skip link, 19 decorative inline SVGs were announced as unnamed graphics, and the docs pager emitted an anchor with no destination. All fixed, and pinned by `scripts/public-pages.test.js` (10 checks) so the counts cannot silently regress: 31 inline script blocks on 29 pages, 0 inline event attributes.
- Docs: storage map, export/deletion coverage and the verification pass are recorded in [Architecture](docs/ARCHITECTURE.md), [Validation status](docs/evidence/VALIDATION_STATUS.md) and audit section U rather than as separate dated reports.

## v1.7.1 source test candidate — unreleased

- Align desktop, web source metadata and mobile app/package/lock versions for coordinated personal QA. Separate test artifacts from public distribution; the published v1.7.0 installer remains unchanged.
- See [test release guide](docs/TEST_RELEASE_v1.7.1.md). All new build and physical acceptance claims remain pending.

## Unreleased — after the December 3 Windows preview
- Fixed: the packaged Mongo-route smoke's new account-export assertion compared an alphabetically hand-written expected list against Express's registration-ordered stack (`/export/commercial` sorts before `/export/companion`), which failed Desktop CI on commit `d8fd406` at *Smoke packaged Mongo-mode routes* even though the packaged app was fine. The expectation is now a named `EXPORT_ROUTES` list, both sides are sorted, and `backend/src/routes/me.export.test.js` fails if that list and the router ever drift apart (verified: renaming one entry in the script fails 1 test; 12 pass after revert).
- Added: `GET /me/export*` now has its own rate limit (30 requests/minute, `backend/src/middleware/exportLimit.js`) — previously no limiter covered it, so a leaked token could page through an account's whole dataset unthrottled. Budget keeps a real export usable: 30 pages x 200 rows is ~6,000 rows/minute. Verified on a running file-store backend: the 31st request returned 429. Also `scripts/packaged-mongo-routes-smoke.mjs` now imports `backend/src/routes/me.export.js` inside the packaged Electron runtime and asserts all six export routes by name.
- Fix: `scripts/packaged-local-auth-smoke.mjs` (the packaged Windows smoke the CI and release jobs run) reused a token that sign-out had already revoked, so `DELETE /me` returned 401 and the step failed. Reproduced locally against a file-store backend (`AssertionError: DELETE /me returned unexpected status — 401 !== 200`) and fixed by asserting the all-device revocation, re-authenticating for the deletion, and then asserting the deleted account's token is dead. The step now also checks the account export manifest on a packaged file-store build (`hosted: false`, device-only stores named, `/me/export/sessions` → 503). Run green: exit 0.

- Evidence: added the router metrics the 2027-01-01 assessment said were missing — `evals/router/metrics.js` (Gain@BestSingle / Gap@Oracle / CostSave, seeded paired bootstrap CI) plus a pilot-artifact adapter and CLI (`npm run evals:router`) that report cost in measured prompt chars and refuse to emit a quality score or a currency figure the artifact cannot support. Zero provider calls.
- Evidence: `evals/mechanics/` pins the meeting-mechanics filter from both directions — 15 wrapped-mechanics phrasings and 12 substantive look-alikes, with CI floors that hold against all four competing `isLogisticalCheck` implementations currently open (main 4/15 caught, #220 7/15, #214 9/15, #221 13/15; 0 over-skip everywhere). Diagnostic `node evals/mechanics/recall.mjs`; the misses ceiling may only tighten.
- AI competitiveness assessment and an offline, zero-cost pilot benchmark harness (`evals/pilot/`, `docs/AI_COMPETITIVE_ASSESSMENT_2027-01-01.md`, [#216](https://github.com/vsv2014/MockMate/pull/216)): first executed control-plane measurement in this repo (routing, output contracts, grounding, context isolation, prompt bytes, free-tier economics) plus a code-level review of the public `mockmate-app/mockmate` reference implementation. Live model-quality arms are declared `not_run`, not simulated.
- Context/throughput: candidate context keeps the session-stable identity/résumé/JD head ahead of per-turn retrieved documents for prefix caching ([#221](https://github.com/vsv2014/MockMate/pull/221) `701b41e`); meeting mechanics wrapped in hesitation or politeness ("Can you hear me okay?", "Sorry, my mic was muted, one second.", "You're on mute") are filtered before a paid call, with the actionable-speech negatives asserted ([#221](https://github.com/vsv2014/MockMate/pull/221) `b9ecfe3`).
- Managed speech: shared single-use STT ticket ownership and lifecycle hardening ([#179](https://github.com/vsv2014/MockMate/pull/179)); crash reconciliation and hosted multi-instance acceptance remain open.
- Connectors: pinned Composio compatibility fixture and offline concurrency, deterministic preview, reviewed retrieval and Solo Kit-context regressions ([#178](https://github.com/vsv2014/MockMate/pull/178), [#180](https://github.com/vsv2014/MockMate/pull/180), [#182](https://github.com/vsv2014/MockMate/pull/182), [#183](https://github.com/vsv2014/MockMate/pull/183), [#184](https://github.com/vsv2014/MockMate/pull/184)). Fixtures are not native OAuth certification.
- Structured LLD design rehearsal in Interview Kits / Ready Room, versioned scenarios, clarification, changed requirements, independent grades, drafts, history, retry and export ([#185](https://github.com/vsv2014/MockMate/pull/185)). Linux and Windows Desktop CI [49581152280](https://github.com/vsv2014/MockMate/actions/runs/49581152280) passed on PR head `b46abd8c`; live-model quality and device acceptance remain open.
- Local recordings: mobile clips are saved locally before explicit upload; the current desktop branch adds Windows-first WebM capture, playback, deletion and optional MP4 export. App-managed media, manifests and retention preferences are encrypted at rest with per-scope OS-wrapped keys; there is no recorder upload path. New recordings persist only a local-user assertion, not verified participant consent. Account-level 7/30/90-day or keep-until-deleted retention applies to new captures; migrated legacy recordings remain protected until explicitly adopted. This source is not in v1.7.0; physical Windows acceptance, independent security/privacy review and FFmpeg licensing gates remain open.
- Refresh public website, account download links and documentation. Add release metadata and offline consistency checks.

These changes are not present in the December 3 installer. No new installer is published by this documentation change.

## v1.7.0 — 2026-12-03 (unsigned Windows preview candidate)

- Integrates the reviewed desktop reliability candidate from [PR #176](https://github.com/vsv2014/MockMate/pull/176), including Live generation/session fencing, screenshot queue and pending-analysis handling, audio lifecycle guards, provider readiness and bounded routing, Solo retry/history consistency, ARCH evidence operations, account-scoped diagnostics, connector approval/sync replay protection, and renderer/UI decomposition.
- Adds packaged Mongo-mode route smoke to Linux and Windows Desktop CI and fixes four source-extraction test harnesses so Windows CRLF checkouts exercise the same assertions as LF checkouts.
- Desktop CI passed on the exact PR head: 1,635 tests, API smoke, production renderer, Linux packaged entry points and Mongo routes, Windows validation installer, packaged runtime/Mongo smoke, and artifact verification. Local production dependency audit reported zero vulnerabilities.
- Publication is intentionally an isolated BYOK-only, unsigned Windows prerelease. It does not publish updater metadata or replace the signed stable channel. Physical Windows audio/capture/OAuth/keyring, install/upgrade/rollback, meeting share-preview, real-provider and macOS acceptance remain open.

[Release notes](docs/RELEASE_NOTES_v1.7.0.md) · [Desktop CI run](https://github.com/vsv2014/MockMate/actions/runs/47038552206)

## Historical December 2 pre-preview review

On December 2, 2026, `main` was at `68869c6` and the most recent published preview was built from `c705c0d`. Changes on `main` since that preview include same-question Solo retries and grounded feedback, opt-in OpenRouter Free Models, terminal Live SSE handling, bounded model retries and vision repair, and Google OAuth-denial handling. [Compare the preview to `main`](https://github.com/vsv2014/MockMate/compare/c705c0d...68869c6)

The local desktop review branch adds lifecycle fixes, renderer and API ownership changes, and duplicate-code cleanup. Its tests and outstanding physical acceptance are listed by revision. [Validation status](docs/evidence/VALIDATION_STATUS.md)

## personal-v1.6.15-1 — 2026-11-11 (unsigned Windows preview)

- Adds native connector browsing and approved-source sync improvements, plus ARCH policy proposal and operations review.
- Improves provider key verification, efficient working-model selection and Ready Room streaming readiness checks.
- Publishes the isolated Windows x64 BYOK installer, checksum and preview notice from `c705c0d`. Device acceptance is tracked separately. [Published preview](https://github.com/vsv2014/MockMate/releases/tag/personal-v1.6.15-1)

## v1.6.14 — 2026-11-09 (unsigned Windows preview)

- Adds configurable turn pacing, echo guard work, connector OAuth verification and links between approved professional outcomes and evidence. [Published preview](https://github.com/vsv2014/MockMate/releases/tag/v1.6.14)

## v1.6.13 — 2026-11-09 (unsigned Personal Preview · integration test build)

- Restores explicit BYOK primary-provider selection for Live (Groq GPT-OSS 120B can be pinned) and displays real automatic routing in Settings. A saved key is not proof of provider readiness.
- Provider connection probe verifies the complete streaming response instead of declaring success after the first token.
- Adds an **opt-in**, independent Deepgram candidate-microphone transcription path while System Audio captures the interviewer; candidate text is recorded for evaluation separately and is not routed as interviewer questions. Duplicate finals are suppressed and additional STT usage is disclosed.
- Improves Sources & ARCH: account-scoped professional evidence, revision-aware stale quotations, deterministic review queue, attach approved evidence to an existing claim, and explicit local evidence-graph JSON export. Adds user-approved import of saved MockMate interview outcomes into the graph with honest score/unscored status and a local-history provenance edge; it does not copy transcripts automatically.
- Adds automated Windows packaged runtime liveness/memory checks and a short elapsed-time soak to pre-release packaging. The manual isolated preview workflow supports an optional 90-minute dry-run soak.
- OAuth flows included from v1.6.12 are unchanged; OAuth app registration and authorization remain user-controlled.

**Limitations:** This is a local BYOK unsigned testing build, NOT a signed production release. No 90-minute real audio/LLM interview, physical Windows two-channel capture, meeting share-preview or production connector authorization has been certified. Future Smart Turn/VAD inference, full autonomous professional career graph and other roadmap integrations remain separate work; do not call them complete. Users should verify consent, microphone isolation, key billing and session storage on their own Windows machines.


## v1.6.6 — 2026-10-13 candidate, published 2026-11-09 (unsigned Windows preview)

- Apply readable typography throughout desktop screens: body text 24–28px, supporting text at least 20px; enlarge controls, wrap Settings actions, correct sidebar/content CSS ownership, and expose viewport scrolling and wider resize handles. Make setup resizable and disable click-through upon returning to dashboard.
- Double Live answer, question and control typography, including code (12→24px); main answer is 27px and full answer is 26px.
- Start the overlay at 600×720, clamp it to the display, and restore resizing for expanded Windows windows while retaining fixed collapsed-badge dimensions. Apply initial size with the mode transition and use native dimensions as the resize baseline.
- Tolerate ±1px native rounding in collapsed-badge drift reporting and ignore zero-distance drag requests. Badge bounds remain fixed; movement is not delayed by a cooldown.
- Restore microphone auto-answering after the existing speaker heuristic locks with non-degraded audio; keep uncertain speakers gated. Treat speaker ID 0 as a valid lock and pass the role for early question events.
- Disable automatic skipping for manual answer requests and retries; surface skipped responses as visible failures.
- Keep Back/minimize/close/resize controls on session notes. Allow leaving report generation, abort abandoned evaluation requests and apply a 30-second evaluation timeout.

The original source candidate passed the production build and 845 tests. At that revision, physical resize, collapse/drag transparency, scaling and microphone checks remained open, as did reported Claude 400 responses. GitHub later published the unsigned installer and checksum from `4f80d22`. [Published v1.6.6 preview](https://github.com/vsv2014/MockMate/releases/tag/v1.6.6)

## v1.6.5 — 2026-10-13 (unsigned personal preview · v1.6.4 hotfix)

v1.6.4 was published with four user-visible regressions. This release fixes those first and keeps
the rest of v1.6.4 unchanged.

- **The collapsed badge no longer shows a growing black rectangle (the reported blocker).** Two things
  combined. (1) The app painted a full-window surface — `.mm-ready-stage`, the signed-in stage wrapper
  at `position: fixed; inset: 0` with `background: #0B0D12` — and never stopped painting it when
  collapsed, so any window area beyond the 72×72 badge showed as opaque black. v1.6.4's "make body
  background transparent" band-aid targeted `body`, which was already transparent, and only ran inside
  one pill render path, so the rectangle stayed. Collapsing now sets `body.mm-collapsed`, which
  transparent-ises the app surfaces marked `data-mm-surface="opaque"` (signed-in stage, loading screen,
  auth shell, dashboard shell) before the collapse paints. (2) The native window itself could grow:
  Windows gives a small frameless transparent window a phantom strip whose size varies with the display
  (electron#41190), and a non-resizable window re-applies min/max from its *observed* bounds on every
  move (electron#13043) — so each drag fed the drifted size back and the badge grew again. Collapsing
  now pins min **and** max to the badge size, and dragging re-asserts the badge bounds from the mouse
  delta only (never from the observed size) in one atomic `setBounds`. Drop of the observed size is
  reported as `pill_geometry_corrected` / `pill_geometry_phantom` in diagnostics, so a future report
  carries evidence instead of a guess. Left open: if Windows still reserves a phantom strip, it is now
  invisible but can still swallow clicks near the badge — see `docs/RELEASE_CHECKLIST.md` §4b.
- **Ready Room can start Live again.** The v1.6.4 single-column conversion moved the session summary,
  the Live readiness rail and the only primary action button into an `<aside style="display:none">`.
  The screen rendered, but there was no visible way to continue into Live setup. Those blocks now sit
  in the linear column in the documented order (session summary → four checks → readiness → action).
- **OpenRouter keys survive the desktop path.** OpenRouter was added to the UI and the API, but not to
  the Electron key plumbing, so the hardened `write-env` handler in `electron/bootstrap.cjs` silently
  dropped `OPENROUTER_API_KEY` (and `OPENROUTER_MODEL`). An OpenRouter-only user was additionally
  treated as "no keys configured" by `hasApiKeys()`, which re-opened the first-run setup screen that
  had no OpenRouter field, and Settings' Remove action failed with "Unknown provider". Fixed in
  `electron/bootstrap.cjs`, `electron/main.cjs`, `setup.html`, `backend/src/hostedConfig.js`,
  `backend/src/arch.js` and `src/lib/modelPicker.js`. The same audit found `ANTHROPIC_SONNET_MODEL`,
  which was dropped the same way; it is now allowed and cleared with the Anthropic key.
- **The global Tailwind reset is no longer loaded.** v1.6.4 added `@import "tailwindcss";` to
  `src/styles.css`, the one stylesheet every screen loads. That pulled in Tailwind Preflight, which
  resets headings to body size and weight, removes list markers and paragraph margins and zeroes
  default borders — restyling screens that were never migrated to Tailwind. `src/styles.css` now
  imports only the `theme` and `utilities` layers, so utility classes still work without the global
  reset; the duplicate, never-imported `src/index.css` entry was removed so there is a single
  stylesheet entry point.
- **Settings uses the shared container class.** `ApiKeys.jsx` no longer depends on Tailwind utilities
  for its own layout (`mm-content-medium`, the same 1000px container Ready Room uses).
- **Regression tests for all four.** New contracts fail against v1.6.4 and pass here:
  `src/journey/ReadyRoom.render.test.js` (the Live action must not be inside a hidden container and
  must keep the documented order), `electron/provider-key-plumbing.test.js` (every catalog provider
  key and model override must survive bootstrap allowlist, key detection, removal map, setup screen,
  hosted config and ARCH maps), `src/designSystem.test.js` (no Tailwind Preflight in the shared
  stylesheet, one stylesheet entry, every token a class consumes is defined) and
  `src/collapsedPill.test.js` + `electron/window-mode.test.js` (nothing opaque is painted while
  collapsed, the badge stays clickable, and 25 consecutive drags cannot grow the badge window). The
  Settings render test now also asserts OpenRouter is in the provider dropdown.

Unchanged from v1.6.4: OpenRouter support on the server, the Deepgram eye toggle and test button,
the Settings save-button behaviour, answer-budget/thinking floors, and the desktop stability fixes.
Not fixed here (still open in `docs/RELEASE_CHECKLIST.md` §4b): real-provider answer, timing and usage
checks on a packaged build, and the physical Windows collapse/drag/resize pass.

Published by `unsigned-public.yml` as an unsigned GitHub pre-release (Windows x64 NSIS, no auto-update feed); not code-signed.

## v1.6.4 — 2026-10-13 (unsigned personal preview)

- **OpenRouter provider support:** Full integration for OpenRouter as a supported provider. Users can connect with a single OpenRouter API key and access any model available through the platform. Model selection, usage tracking, and provider testing all work seamlessly.
- **Modern UI foundation:** Integrated Tailwind CSS and shadcn/ui component library (Button, Card, Input, Badge, Separator) for consistent, maintainable design. Design tokens centralized in `@theme` for easy customization.
- **Settings improvements:** Constrained Settings screen to max-width 1000px for better readability on large displays. Fixed save button visibility and positioning.
- **Linear Ready Room workflow:** Converted pre-flight checks from a two-column grid layout to a clean single-column linear workflow. Session summary, progress tracking, and action buttons now present in a focused vertical sequence.
- **Deepgram UI enhancements:** Added eye toggle to show/hide API key in Settings. Added dedicated test button to verify Deepgram configuration without leaving the settings screen.
- **Answer budget corrections:** Fixed thinking token budget application to work correctly per model. Implemented proper floor values for thinking budgets and improved empty-output detection and surfacing.
- **Desktop stability:** Replaced black overlay window with informative fallback panel for unrecognized views. Fixed collapsed pill icon showing black background rectangle by making body background transparent when collapsed.

Published by `unsigned-public.yml` as an unsigned GitHub pre-release (Windows x64 NSIS, no auto-update feed); not code-signed.

## v1.6.3 — 2026-10-13 (unsigned personal preview)

- Preserve Live follow-up context in both streamed and blocking hints: send the complete current question (previously clipped at 800 characters); honour `includeLastAnswer`, which Live already requested but `getLlmHistory` ignored, so the last completed AI suggestion is included and labelled as AI text, never candidate speech; and replace 300-character history clipping with whole recent turns under a shared 24,000-character budget.
- Share output caps between transports. Coding/system-design and coach-mode requests rise to 2,400 tokens (1,800 concise); streaming previously allowed 900 balanced, 650 concise and 1,100 detailed. Simple streaming caps are unchanged; blocking concise simple answers now use the streaming 380-token cap instead of 700. Concise answers must still include complete requested code or architecture, and definition answers lead with what the term means.
- Treat short explicit requests such as "draw it", "show me the code", "explain the architecture" and "give me an example" as refinements of the current question.
- Keep the Windows transparent overlay natively non-resizable at creation and across collapse/expand; the custom handles still resize through the bounded `window-resize` IPC handler.
- Add metadata-only provider diagnostics: attempt index, serialized request size, per-request usage for blocking calls including JSON repairs, and `null` rather than `0` for token counts a provider does not report.
- Settings reports a detected key separately from model availability, reads BYOK key status from the local service even when Managed mode is selected, and no longer labels Gemini or Groq as free.
- Stop cutting off long Live answers. The 11-second per-provider budget now covers only the wait for the first answer text; after that only a stall ends a stream (8 s on the server, 12 s in the browser). Previously any answer still streaming 11 s after its request started was cut off, shown as a provider outage, and its provider was cooled down.
- Turn off Claude's hidden thinking for Live answers. Claude 5-generation models think by default, and over the OpenAI-compatible endpoint that thinking was invisible, used the answer's token budget and was billed. Live now sends `between_tools` for Sonnet 5.5 and `disabled` for Sonnet 5, Opus 5 and Haiku 5.5, retrying once without the setting if Anthropic rejects it.
- Use the current Claude generation: Sonnet 5.5 for coding/design and Haiku 5.5 for quick answers, falling back to Sonnet 5 and Haiku 4.5 (both still active). Add list prices to the session cost gauge.
- Start Live answers during the question's silence window (system audio, BYOK). The exact request is prepared early and used only if it is identical to the committed request; new speech or any change aborts it.
- Simplify BYOK key setup in Settings: show which model answers quick and coding questions, list saved keys with Test, Replace and Remove, and replace the per-provider fields with one Add API key box. The box suggests the provider from the key format on the device and asks the user to confirm. Saved keys are unchanged.
- Make the Product insights privacy wording true:
  - Rage-click events now store only fixed control identifiers (`data-pi-target`, a clean `id`, or `section:role`), never a button's visible label. Labels could contain a document name, an interview question, a session label, the account name or a Duo room code.
  - The old `mm-product-intel-v1` store is deleted.
  - The breadcrumb opt-in now controls whether usage events reach the diagnostics log; previously they always did.
  - The Settings panel is renamed from "ARCH · Product Intelligence" to "Product insights", with scoped, accurate copy.
- Add `scripts/session-report.mjs`, which summarizes an exported diagnostics bundle per session and writes the Gate 0 rubric scoresheet.
- Document the planned ARCH professional model (`docs/PROFESSIONAL_MODEL.md`): today's data map, the Duo map, a minimal schema, gates and evaluation. Add the Gate 0 Live session protocol to `docs/EVALS.md`, and document the unsigned public preview route in `docs/RELEASE.md`.
- Document the hint context and output caps, Windows resizing rationale and personal BYOK recommendation and cost estimate, with acceptance gates in `docs/RELEASE_CHECKLIST.md` §4b.

Published by `unsigned-public.yml` as an unsigned GitHub pre-release (Windows x64 NSIS, no auto-update feed); not code-signed. Still open (`docs/RELEASE_CHECKLIST.md` §4b):

- real-provider answer, timing and usage checks
- the Settings key flow and Product insights checks on the packaged build
- physical Windows collapse, drag and resize checks
- the Gate 0 session (`docs/EVALS.md`)

## v1.6.2 — 2026-10-12 (unsigned personal preview)

Published on 2026-10-12 only as an unsigned personal preview (GitHub pre-release). No signed v1.6.2 build was produced.

- Centralize AI defaults, automatic routing priorities, key links and lifecycle policy; recover with provider-discovered compatible models and distinguish actionable provider failures.
- Remove Live/Solo model dropdowns and retain automatic operation-based routing from PRs #90/#91.
- Add microphone/system-playback preflight selection, carry the tested source into Live, invalidate voice readiness on device changes, and require manual confirmation for microphone questions.
- Use supported Deepgram streaming diarization parameters and reject conflicting/batch-only gateway settings.
- Fix collapsed badge minimum-size constraints and transparent backing, preserve drag/expand behavior, and provide consistent dashboard resizing and scrolling with sticky key-save actions.
- Align desktop package and lockfile versions to 1.6.2. Require signing in the stable workflow and electron-builder; never fall back to an unsigned artifact under the stable v1.6.2 release.

The published preview includes an unsigned installer and checksum. Physical acceptance is recorded separately. [Published v1.6.2 preview](https://github.com/vsv2014/MockMate/releases/tag/v1.6.2) · [Validation history](docs/evidence/VALIDATION_STATUS.md)

## v1.6.1 — 2026-10-11 (unsigned delivery correction)

These bullets describe the workflow at that revision. The current signed and unsigned workflows are documented in the release guide. [Current release channels](docs/RELEASE.md)

- Make the Windows release workflow choose one of two explicit modes: trusted signed stable release when all three signing settings exist, or an isolated unsigned BYOK-only pre-release when all three are absent. A partial signing configuration still fails closed.
- Keep unsigned installs separate from stable MockMate by using the Personal Preview app ID, executable, shortcuts, and user-data identity.
- Publish unsigned builds as pre-releases that are never marked latest, with an `UNSIGNED` filename, SHA-256 checksum, and warning notice. Exclude `latest.yml`, `app-update.yml`, and blockmaps so unsigned builds cannot enter the stable updater channel.
- Fix the personal-preview contract test so it derives the current package version instead of the obsolete hard-coded `1.5.5` value.
- Make release-signing tests valid in both checked-in signed configuration and generated unsigned-preview configuration, then run the complete suite plus an exact unsigned Windows package/smoke after transformation in pull-request CI.
- Suppress the unsigned build's embedded updater feed with `build.publish = null`. Deleting `publish` or setting it to `[]` does not work: electron-builder treats both as unconfigured and re-derives a GitHub feed from `GITHUB_TOKEN` or `.git/config`, then writes `resources/app-update.yml` anyway. A vitest gate now drives the real `app-builder-lib` resolution for all three cases, so the mistake fails in seconds instead of in a 45-minute Windows packaging job.
- Add `scripts/inspect-packaged-updater-metadata.mjs`, run before every unsigned/preview "no updater feed" gate. It prints the packaged `app-update.yml`, its SHA-256, the publish configuration electron-builder resolved and the reason, with CI token values redacted, and uploads the findings as an artifact when the job fails.

## v1.6.0 — 2026-10-11 (source release; no Windows installer assets)

PR #85 was merged and tag/release `v1.6.0` was created from commit `15133530c827d684941b27cf5160789026069f27`. Its Windows workflow stopped at the mandatory signing-settings gate because no Authenticode certificate was configured, so the release contains no installer assets. The documented upgrade baseline for that cycle was v1.5.3.

### Interview preparation workspace
- Add Home, Interview Kits, and Ready Room screens to the desktop shell, including Kit creation/editing, active-Kit selection, and Ready Room handoffs.
- Keep opportunity context, Solo drafts, and saved-session snapshots Kit-scoped; add locally stored, per-Kit supporting-document attachments for practice and Live while keeping the shared document library and profile isolated.
- Show honest pre-flight states for local services, configured providers, real AI/voice checks, and screen-share privacy; disclose possible provider usage. The demo preview uses synthetic data and disables external tests.

### Live and provider reliability
- Distinguish quota, rate-limit, transient, and mixed provider errors; honor retry metadata and preserve cooling-down/failover behavior.
- Preserve partial Live answers on stream failure without silently replaying a paid request; retry Deepgram token-grant rate limits and keep quota/auth errors actionable.
- Preserve the Live failover budget on Windows, wait for the local API service before key-reload restart, and improve bounded local-service/renderer lifecycle handling while retaining packaged `child_process.fork()`.

### Accessibility and operational feedback
- Associate visible labels with Solo, Live, Career, Jobs, and provider-setting fields; add keyboard-operable tab groups, named choice groups, accessible upload buttons, and announced upload/error/progress states.
- Preserve native keyboard navigation for the AI-mode choice, report updater and external-link failures, and prevent stale mouse-region IPC results from re-enabling click-through after it is switched off. Click-through now reports failures and refuses to enable without its recovery shortcut.
- Add an explicit, one-request provider connection test for configured local keys. The route is mounted only by the loopback desktop service (not the hosted managed backend), is offered only in the desktop app, and warns that the request may incur provider usage; it is not run automatically during routing.

### Candidate verification and release boundary
- Current per-Kit attachment worktree checks: 86 test files / 644 tests, API smoke 5/5, production build, Vite-output verification, platform/React/Vitest/dev-tooling/auth-config/Express checks, and `git diff --check`. These ran under Node 22.22.3; release CI pins Node 24. The aggregate `npm run verify` previously stopped before build/tests because `scripts/doctor.mjs` could not download the Electron runtime binary; see `docs/evidence/VALIDATION_STATUS.md`.
- Per-Kit feature commit `0445a894107289fe140129f4d6474aad6971a33d` passed `verify-desktop`, `windows-tests`, and Vercel checks in [run 38126143427](https://github.com/vsv2014/MockMate/actions/runs/38126143427). CI was unsigned validation, not physical-install certification; PR #85 was later merged into `main`.
- Physical Windows installation/audio, signed updater, actual meeting share-preview, and hosted WSS/Mongo/Deepgram usage reconciliation remain release gates. See [`docs/evidence/VALIDATION_STATUS.md`](docs/evidence/VALIDATION_STATUS.md).

## v1.5.5 — 2026-10-10 (superseded release candidate; never published)

Windows desktop release candidate incorporating the previously untagged v1.5.4 packaged-process hotfix and the October 4–9 reliability, privacy, metering, and platform updates. **This entry describes code merged into `main`, not a published or real-device-certified installer.**

### Live audio and AI reliability
- Guard system/microphone capture restarts, STT reconnect buffers, terminal streaming events, and provider failures; handle CRLF/CR SSE framing, avoid duplicate paid hint generation, and reacquire tracks that end without a `devicechange` event (PRs #64–#67, #73, #76).
- Save an account-scoped, bounded, 12-hour checkpoint of visible Live questions and AI suggestions for read-only recovery after unexpected renderer exit. This does **not** automatically restart audio, transcription, or billing (PR #75).
- Hosted **managed** streaming STT now uses authenticated, one-use backend WebSocket tickets and a bounded server-to-Deepgram gateway instead of sending a direct, long-lived provider grant to the desktop client. Limit each segment by time and PCM bytes; validate upstream parameters, enforce plan reservations, and settle on normal termination (PR #72). Local BYOK uses its separate direct-provider path.
- Graceful backend shutdown drains pending STT reservations and settlements before closing MongoDB (PR #74). **Abrupt process crashes and real provider-versus-billing reconciliation remain unverified.**

### Privacy, account switching, and local data
- Isolate saved job bookmarks/statuses/notes and Resume Studio drafts per account. Add schema v3→v4 migration for legacy installation-global values, preserving existing account-scoped values and reporting failed storage writes (PR #79).
- Prevent stale authentication responses, in-flight RAG embedding results, and cached document text from crossing account boundaries (PR #77).
- Preserve unreadable session-history/document JSON in account-scoped recovery backups before subsequent writes; fail closed if backup storage is unavailable (PR #77).
- Legacy global-data ownership remains ambiguous on shared installations; verify migration with two real accounts before public rollout.

### Runtime, security, and delivery
- Include the v1.5.4 correction for packaged Windows child-process `cwd` under `app.asar` and retain v1.5.3 installer/update handoff protections (PRs #52–#53).
- Upgrade to Electron 44, React 19, Vite 8, Vitest 5, Express 5.2.1, and refreshed dependencies, with corresponding smoke and regression checks (PRs #54–#62, #70).
- Avoid terminating unrelated processes on occupied local ports (PR #63).
- Require signed Windows public releases, verify the publisher/certificate, and keep PR-generated Windows builds **unsigned and validation-only** (PR #68).

### Verification and outstanding release gates
- Latest pre-documentation merge, PR #79: **80 application test files / 567 tests passed**, backend tests passed, production build and API smoke passed, and Linux/Windows CI passed including the packaged Windows renderer/runtime smoke. Evidence: https://github.com/vsv2014/MockMate/actions/runs/37877818087.
- Windows CI packaging does **not** certify a physical install, signed updater, microphone/system audio, Deepgram/Mongo deployment, meeting share-preview privacy, or a two-hour Live soak.
- Still required: signed release workflow secrets and actual Authenticode verification; physical Windows clean-install and upgrade checks; Live/Solo dry runs; two-account legacy migration; hosted WSS/Deepgram billing integration; and Zoom/Meet/Teams share-preview evidence. See `docs/RELEASE_CHECKLIST.md` and `docs/evidence/VALIDATION_STATUS.md`.
- `package.json` and `package-lock.json` are already **1.5.5**. The `v1.5.5` tag/release is not yet published. The v1.5.4 entry below was an interim hotfix recorded in the changelog but not published as a separate GitHub Release.

---

## v1.5.4 — 2026-10-04 (interim hotfix; not separately published)

Windows hotfix for packaged local-service startup. `child_process.fork()` can report `spawn MockMate.exe ENOENT` when the child working directory is invalid even if the executable itself exists. In packaged MockMate, both local services were started with a `cwd` under `app.asar`, which is a virtual archive path rather than a real Windows process directory.

### Fixed
- Normalize only MockMate's packaged `server-entry.cjs` forks to the real, writable Electron `userData` directory before the existing service supervisor runs.
- Keep the v1.5.3 installer/update handoff protections: no NSIS auto-run, no updater auto-relaunch, and no service forks while the installed executable is absent.
- Preserve all Solo/Live/Duo/UI behavior; this changes only child-process startup plumbing.

### Windows validation gate
- Install v1.5.4 over v1.5.3 with MockMate fully closed.
- Launch manually from Start/Desktop.
- Verify account sign-in service starts without ENOENT, then verify local UI/API, Solo, and Live startup.

---

## v1.5.3 — 2026-10-04

Windows hotfix for the installer/updater handoff that could leave a still-running MockMate process pointing at an executable path NSIS was replacing, causing local child services to fail with `spawn ... MockMate.exe ENOENT`.

### Fixed
- Disable NSIS `runAfterFinish` so fresh installs do not auto-launch MockMate while installation is still finalizing.
- Disable `electron-updater` post-install auto-relaunch before the existing Electron bootstrap loads.
- Add a pre-bootstrap packaged-app guard: if the installed executable is missing, MockMate does not start local account/API child services and instead exits with a repair/reopen instruction.
- Preserve all existing v1.5.2 runtime/bootstrap behavior after the new handoff gate passes.

### Windows validation gate
- Install v1.5.3 over v1.5.2 with MockMate fully closed.
- Confirm the installer finishes without auto-launching the app.
- Launch MockMate manually from Start/Desktop and verify sign-in/account service, local API, Solo, and Live startup.
- Repeat once through the in-app updater path when a newer test build is available.

---

## v1.5.2 — 2026-10-04

Windows-first desktop release focused on Live reliability, hybrid RAG, interview playbooks, managed auth/STT hardening, and release/deployment correctness.

### Added
- Camera-anchored `760×240` Teleprompter mode with multi-monitor preservation.
- Mode-scoped overlay shortcuts (`Alt+T`, `Alt+R`, `Alt+Up`, `Alt+Down`) and bounded `F7` capture with display memory.
- Layout-aware PDF extraction, section-aware hybrid retrieval, embedding-model-bound persistent cache, speculative RAG pre-warm, and Context Audit Trail badges.
- `CustomPromptStudio` / Interview Playbook presets across Live and Solo.
- Resume Studio, career/job tools, Skills/weakness analysis, and private-beta mobile foundations.
- ARCH policy plane with operation-scoped adaptive routing.
- Product Intelligence as **local/runtime adaptive telemetry** with privacy-safe structural signals. It is not hosted closed-loop analytics.
- Hosted email-verification flow with explicit verification-required client state.
- Managed STT quota enforcement for both streaming grants and uploaded transcription.

### Fixed
- Turn-1 system-audio question capture, including short imperative opener handling without broad greeting false positives.
- Teleprompter renderer/main-process mode synchronization after drag/resize.
- Global navigation policy so OAuth/job links can open without weakening URL validation.
- Desktop auth-token persistence failure handling.
- Account-scoped RAG deletion lifecycle and stale in-flight indexing resurrection race.
- Managed LLM/STT usage reservations so provider spend cannot race past plan limits.
- Upload transcription now server-probes MP4/M4A/WAV duration and reserves before Deepgram spend.
- Mongo LLM/STT release accounting clamps at zero.
- PiP/content-protection confirmation now verifies the actually protected window.
- Release workflow made version-generic; no stale `v1.5.1` branch/default remains.
- Vercel Hobby deployment reduced from 15 to **12 Serverless Functions** by consolidating four career/resume wrappers while preserving their public URLs.

### Verification
- 66 test suites / 478 tests, exit 0, zero unhandled errors.
- `npm run build` and `npm run smoke:api` pass.
- Ubuntu and Windows CI pass on the reviewed v1.5.2 branch.
- Packaged-Windows smoke, share-preview confirmation, hosted clean deploy, and v1.5.1 → v1.5.2 updater validation remain release gates until recorded in `docs/evidence/VALIDATION_STATUS.md`.

### Public artifact scope
- Windows NSIS is the v1.5.2 automated public release target.
- macOS/Linux are not claimed as automated v1.5.2 public artifacts from the current release workflow.
- Mobile remains private beta.

For detailed v1.5.2 behavior and boundaries, see `docs/ARCHITECTURE.md` and `docs/ROADMAP.md`.

---

## Earlier releases

Detailed historical entries for v1.4.x–v1.5.1 remain available in Git history and published GitHub Releases. The public documentation from v1.5.2 onward treats `docs/ARCHITECTURE.md` as current-state truth and `docs/ROADMAP.md` as future-state truth to avoid historical planning text being mistaken for shipped capability.
