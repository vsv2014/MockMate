# Validation status

## January 2, 2027 — hosted revision and mobile notes compatibility follow-up

Branch `arena/ee74b292-mockmate`, following PR #235 head `c3e8769b97c46bfe515ab06c95e566cd2303f581`. This is a local source follow-up, not exact-commit CI, deployment, or physical acceptance evidence.

- Hosted `PATCH /sessions/:id` now requires a safe non-negative integer `expectedRevision`: missing/invalid values return 400 `revision_required`, stale owned rows return 409 `revision_conflict`, and legacy rows without a revision are handled atomically as revision zero. The new `backend/src/routes/sessions.test.js` file passes **7 tests**, including owned list projection, notes limits, and stale-write behavior.
- Mobile session PATCH helpers now fail closed before fetch when a revision is missing or invalid. `notes` is preserved through `SyncedSession`, hosted list/create/get/PATCH responses, cache normalization, pending overlays, outbox retries, and conflict replacement, including explicit empty-note patches. No notes editor or new notes-write UI was added. The current shared/hosted limit remains **8,000 characters**; the proposed v1 contract's 32 KiB value was not silently adopted.
- Local Node `24.22.3` verification passed: root `npm test` (**307 test files passed, 2 skipped; 2,890 tests passed, 25 skipped**), mobile TypeScript and both Metro graphs with **7 test files / 88 tests**, production Vite build, Vite output verification (**249 assets**), architecture boundaries (**359 modules, 9 contracts, 8 exceptions**), duplication verification (**0 unapproved pairs**), and generated-docs verification. Root Vitest excludes `mobile/**`; mobile was verified separately with `npm run mobile:verify`.
- The previously documented full `npm run verify` Electron-bootstrap limitation remains an environment limitation, not a source-test or packaged-app result. Exact-commit CI, hosted Mongo/auth/provider and two-client conflict/retry round trips, physical Android/iOS/Windows behavior, native storage integration, signed builds/installers, actual Docker images, and release approval remain open. This work does not close issue #24 or audit finding F-13; no issue-status or deployment action was performed.

## January 2, 2027 — local dependency and mobile offline/history candidate

This entry covers `arena/ee74b292-mockmate`, rebased onto `origin/main` `9c65709377e84e84ea263f93735ccc6fb6687e7a`. It records local source evidence from Node `24.22.3` and npm `10.9.8`; it is not a clean-checkout, commit-specific CI result, release approval, or hosted/device acceptance record.

- **Root source suite:** 306 test files passed and 2 skipped (308 total); 2,883 tests passed and 25 skipped (2,908 total). The generated architecture documentation was regenerated and its synchronization check passed.
- **Mobile source suite:** TypeScript passed; Android and iOS Metro graphs each passed with 25 modules (12 shared); 7 test files / 85 tests passed. Coverage includes account-scoped cache/outbox/drafts, bounded limits, malformed data, hosted-revision preflight, cache-write failure fallback, stale responses, revision conflicts, explicit conflict resolution, late acknowledgements, fail-closed separation of network failures from authorization/SecureStore errors, and serialized reconnect history/retry operations.
- **Build and repository checks passed in this run:** production Vite build (1,911 modules; existing large-chunk warnings), Vite output verification (249 assets), public-release consistency, platform dependency contract (Electron `45.8.1`, electron-builder `26.18.1`, updater `6.8.11`, tar `8.2.5`, ASAR `4.3.4`, universal `3.0.6`, and minimatch `11.0.33`), architecture boundaries (359 modules, 9 contracts, 8 owned exceptions), generated-docs verification, dev-tooling verification, backend-packaging verification, duplication verification, public-boundary verification, and release-metadata synchronization. These checks do not establish packaged or hosted behavior.
- **Full verify limitation:** `npm run verify` stopped at the doctor's Electron runtime bootstrap check because the installed Electron binary is missing and its fetch failed. The remaining build, test, documentation, and release checks were run separately; API smoke was not run.

**Still open:** a clean-checkout exact-commit CI run and API smoke on that final candidate, physical Android/iOS and Windows behavior, native file/secure-storage integration, real hosted Mongo/auth/provider round trips, actual Docker image builds, signed installers/EAS builds, updater/install/rollback acceptance, and hosted end-to-end conflict/retry testing. Railway and MongoDB dashboard links were not accessible from this sandbox, so no hosted status was inferred from them. No external account, provider, release, issue-status, or deployment action was performed for this entry. Do not mark those gates complete from these source results.

## January 2, 2027 — storage mapping, account export/deletion, public-site checks

Base: branch `arena/b749afa9-mockmate` from `1b15c28` (head of PR #232). Commits `55062db`, `ca699b9`, `86412de`, `bba50a6`. Nothing was deployed, no provider was called, no PR was merged; spend remained zero.

- **Local suite:** `npx vitest run` → **311 files / 2,918 tests passed, 27 skipped, exit 0** on Node v22.22.3 (package engines ask `>=24 <25`, so the CI Node version is unverified here). Pre-edit baseline on the same tree: 306 files / 2,883 passed / 25 skipped. New coverage: `backend/src/routes/me.export.test.js` (11), `src/lib/accountExport.test.js` (7), `backend/src/store.deletion.test.js` (4), `scripts/public-pages.test.js` (10), `src/Account.fallback.test.js` (3).
- **Red/green observed, not assumed:** removing the financial carve-out from `commercialDeletionFilter` → `store.deletion.test.js` reported 1 failed / 3 passed; injecting `href="/no-such-page.html"` into `public/pricing.html` → the link test named `pricing.html: /no-such-page.html`; stripping three `aria-hidden` attributes and one skip link → those two tests failed. All mutations reverted.
- **Backend boot observed twice (isolated, file store):** with no `MONGO_URI`, `GET /ready` → `{"ok":true,"store":"file","hosted":false}` and `GET /health` → `{"ok":true,"service":"mockmate-backend"}`. With `MONGO_URI` pointed at a closed port, the process logged `[backend] startup failed: connect ECONNREFUSED` and exited with no listener — so `/ready` cannot report `store: mongo` over a dead database. The live Railway reading in audit §R.1 was **not** re-checked: no instance URL is recorded in the repo and no credentials exist here.
- **Gates:** `verify:docs` (in sync — 359 modules, 295→300 test files, 9 skills), `verify:architecture`, `verify:duplication` (666 files vs `e66093f`, 0 unapproved pairs), `verify:public-boundary`, `verify:public-release` (v1.7.0 offline metadata, not live asset verification), `npx vite build` exit 0, `node scripts/build-docs.mjs` byte-identical regeneration.
- **Public site static scan (no browser):** 37 pages; after the fixes 0 unresolved internal links/assets/fragments; all 48 distinct `github.com/.../blob|tree/main/...` documentation paths exist in `origin/main`; the 18 sitemap `<loc>` entries resolve; inline `<script>` blocks **31 on 29 pages**, inline event-handler attributes **0** — unchanged from the audit's corrected figures.
- **Claims reproduced from source:** `node evals/benchmark/run.mjs` (dry run, zero provider calls) → 155 development + 104 held-out = **259 scenarios across 16 workflows**, matching `docs/COMPETITIVE_BENCHMARK.md` and the landing page; `skills/*/SKILL.md` → **9**; catalog allowances Pro ₹2,000/$22 · 2,000 calls · 54,000 s · 320,000 chars, Student ₹1,000/$12 · 700/18,000/200,000, BYOK ₹200/$4 · 0 managed units, Free ₹0 · 40/1,800/80,000; `backend/package.json` is **1.1.0**, not 1.8.0.
- **Not verified:** real MongoDB behaviour (the two new integration cases and all 21 existing ones skip without `MOCKMATE_MONGO_INTEGRATION_URI`; the substitute that runs everywhere is the Mongo-query-vs-file-predicate parity test), any browser rendering, screen-reader output, physical Windows/Android/iOS flows, the published installer bytes (the asset host redirects outside the reachable network), and the Electron runtime (`npm ci --ignore-scripts` here; `scripts/doctor.mjs` reports the electron binary missing).

## January 1, 2027 — v1.7.1 readiness / recording-disabled test candidate

Base: merged PR #206, `fbd2907f5a0556fae1ec46773e192c51bc7c6024`. This entry records local source verification of the readiness changes; the draft PR and Actions runs identify the exact candidate commit. No public release or gate approval is implied.

- **Core accounts:** actual isolated loopback file-store HTTP acceptance: 18 steps passed (signup, duplicate rejection, bad password, authenticated profile, refresh, restart/persistence, account separation, deletion); new `scripts/packaged-local-auth-smoke.mjs` exercises two synthetic accounts under packaged Windows CI. No hosted credentials or personal accounts used.
- **Solo / Live / Ready Room:** 216 focused desktop/auth/STT tests pass. Generated/provider mock contracts, retry/recovery and error handling are not equivalent to physical audio, real-provider or consented live-practice testing.
- **ARCH and connectors:** 102 focused design/ARCH tests pass; incomplete/pending outcomes are rejected and changed completed outcomes refresh only by explicit reapproval, preserving claim links. 164 connector/transport/ATS tests pass; response bytes are bounded, redirects are refused on public boards and cancellation is preserved. Actual native GitHub/Google consent/keyring, Microsoft/other career sites, and Composio/Activepieces are not accepted or implemented where absent.
- **Mobile:** 50 tests plus TypeScript and Android/iOS module graphs pass. Signup handles verification-required/no-token responses, resend and stale submission ownership. Physical Android/iPhone and hosted email delivery remain open.
- **Web:** direct GET of production `/auth/me` returned 404 and Android test run 51968599043 had no `EXPO_PUBLIC_API_BASE`. The Vite build now accepts a validated hosted HTTPS auth origin and fails closed if missing; tests prove no credential POST when unconfigured, origin-bound tab sessions and verification before session commit. Hosting, CORS, Mongo and real account verification remain open (issue #29).
- **Local suite:** Node 24.24.0, 2,122 tests passed and 10 skipped (221 files passed/1 skipped); architecture boundaries (279 modules, 9 canonical contracts, 8 owned exceptions), duplication (zero unapproved pairs), dependency verification, doctor, root production/backend/mobile audits (zero vulnerabilities). Existing renderer chunk-size advisory remains. Prior baseline exact-tree Desktop CI and iOS simulator succeeded; new candidate Actions builds still require their own evidence.
- **Recording-disabled test profile:** build flag and native IPC/controller deny new local recording and MP4 export; existing test recording playback/removal remains accessible. Scratch manifest removal, compiled renderer exclusion and synthetic ASAR verification passed; deliberately injected external FFmpeg was rejected. This is not a Windows installer acceptance result. The test profile does not modify the recording-enabled public-release approval workflows.
- **Publication:** Windows public unsigned preview remains v1.7.0. Physical Windows install/upgrade/application acceptance, FFmpeg review for recording-enabled distribution, real hosted/provider/OAuth tests, and signed releases remain pending. Do not mark approval variables true or update published release metadata from this candidate.

## December 22, 2026 — execution remediation & CI recovery candidate

Candidate worktree: `arena/8046264c-mockmate`, branched from `74e73bef1f19e49923616708f7505ebe0f84c5ae` (`main`). Local sandbox runs Node `v22.22.3` (`package.json` and `backend/package.json` require `>=24 <25`), so exact-head Node 24 GitHub Actions CI remains authoritative. See [execution ledger](../EXECUTION_LEDGER_2026-12-22.md) for workstream status and external blockers.

- **Security / Mobile `plist` override (FIX-1):** added `"plist": "6.0.1"` override in `mobile/package.json` and updated `mobile/package-lock.json` (`simple-plist@1.3.1` → `plist@6.0.1`). `npm --prefix mobile audit --audit-level=low` dropped from **11 high** to **0 vulnerabilities**. `npm --prefix backend audit --audit-level=low` reported **0 vulnerabilities**, and root `npm audit --omit=dev --audit-level=high` reported **0 vulnerabilities**. Root full audit still reports **7 high** (`plist@3.1.0` under `@electron/universal` / `@electron/osx-sign`), which cannot be overridden to `6.0.1` because those packages use ESM default imports (`import plist from 'plist'`).
- **Model lifecycle & Dec 2026 updates (FIX-2):** integrated and repaired PR #202 in `shared/modelRegistry.js` and `shared/modelRegistry.test.js` against official OpenAI, Anthropic, OpenRouter, Groq, and Gemini deprecation notices (including Jan 2027 / Dec 2026 retirements, `.trim()` in `isExcludedModel`, and `gpt-6.2-sol`, `gpt-6.3-astra`, `claude-sonnet-5-6`, `claude-opus-5-6` ordering/thinking checks). `modelRegistry.test.js` (37/37) and `modelLifecycle.test.js` (13/13) passed **50/50**.
- **STT margin-release settlement fix (FIX-3):** `backend/src/routes/transcribe.js` now marks `settled = true` before releasing the unused 2-second rounding margin (`.catch(() => {})`), preventing a transient refund failure from returning `503` and triggering a full-lease refund. Red-before-green regression test in `backend/src/routes/transcribe.test.js` failed with `503` before the fix and passed **6/6** after (including 402 top-up exhaustion retaining the original lease).
- **Desktop connector sync cancellation (FIX-4):** integrated PR #201 per-sync `AbortController` in `electron/connector-gateway.cjs` and extended `purgeOwner(owner)` and `close()` to abort active syncs so sign-out/purge and shutdown cancel in-flight provider reads without reviving owner state. Red-before-green test run failed **3/64** before implementation and passed **66/66** after (including `purge` and `close` abort cases).
- **Public metadata & docs consistency (FIX-5):** removed the dead `skills-v1.0.0` release link and stale PR #194 claims in `public/skills.html` and `public/roadmap.html`, and updated the stale Web preview row in `docs/TEST_RELEASE_v1.7.1.md` to reflect live `web.production: "1.7.1"` from `public/product-release.json`.
- **Optional gstack self-test diagnosis (FIX-6):** confirmed `tools/gstack/guard.selftest.mjs` passes **19/19** on a dirty working tree; the clean-tree failures (`git reset --hard` returning `'clear'`) come from upstream pinned `vendor/careful/bin/check-careful.sh` checking for tracked dirty changes before warning. Pinned vendor hashes were left untouched.
- **Follow-up reconciliation (same day, PR #204 update):**
  - Added PR #203's stronger `isDiscoveredChatModel` capability-override & provider-scoping regression assertions to `shared/modelLifecyclePolicy.test.js` (making PR #204 a strict superset of PRs #203, #202, and #201).
  - Cleared stale `account` snapshot (`setAccount(null)`) in `mobile/App.tsx` on 401, `bootError` sign-out, and `onSignedOut` (FIX-7).
  - Updated stale pre-merge `skills/` claims in `docs/DISTRIBUTION_REGISTRY.md`, `docs/GTM_PIPELINE.md`, and `docs/fundraising/FOUNDER_QUESTIONNAIRE.md:30`.
  - Evaluated PR #199 (`tools/intent-revision/`, CI green, synthetic parity with versioned memoization) as **WATCH / dev-only** and added full 27-open-issue triage, Agensi code-path mapping, and stale `.github/release-request.json` (`v1.6.2`) flag to `docs/EXECUTION_LEDGER_2026-12-22.md`.
- **Full verification suite (local Node `v22.22.3`):**
  - `npm test`: **219 passed, 1 skipped (220 files); 2,031 passed, 10 skipped (2,041 tests)** in 49.30s.
  - `npm run smoke:api`: **25/25 passed**.
  - `npm run verify:architecture`: **276 modules, 9 canonical contracts, 8 owned privileged exceptions** — pass.
  - `npm run verify:duplication -- --base origin/main`: **492 files, 0 unapproved pairs** — pass.
  - `npm run verify:platform`, `npm run verify:public-boundary` (source and `--dist`), `node scripts/verify-public-release.mjs`, and `npm run skill:validate` (9/9 skills@1.0.0) — all pass.
  - `npm run build` (1.72s, existing >550 kB chunk advisory) & `npm run verify:vite-output` (**249 assets**) — pass.
  - `npm run mobile:verify`: TypeScript clean, Android/iOS static graphs clean (18 modules, 8 shared each), **4 files / 41 tests passed**.
  - `EXPO_OFFLINE=1 npx expo export`: Android (**646 modules, 1.8 MB HBC**) and iOS (**648 modules, 1.8 MB HBC**) — pass.
  - `scripts/check-dry-run-evidence.mjs` still exits `1` (live/physical dry-run evidence remains pending).

Still open: exact-head Node 24 CI, root devDep `plist@3.1.0` upstream fix, hosted backend (`/health`, `/ready`) & MongoDB/auth/provider smoke, physical Windows/Android/iOS acceptance, FFmpeg license/counsel sign-off, Windows Authenticode / Android keystore / Apple Developer signing, `skills-v1.0.0` tag release, Agensi submission approval, YouTube/Metricool authentication, and founder §B inputs.

## December 18, 2026 — shared runtime contract candidate

Candidate worktree: `arena/35e9182d-mockmate`, based on `224ce0cc68bcd958665d4bc881edd193d696d9dc`. The remote base was refreshed to `80712acc0d8adeeb8f3ea765e18e5176141b0c78` (`main`, including merged PRs #189 and #190); its only tree difference from the candidate base is `shared/modelRegistry.js`, which this candidate does not edit. The exact pushed PR head and its CI results are authoritative for this candidate; the counts below are local source checks, not hosted or device acceptance.

- Node `24.21.0`: the full root Vitest run passed **207 files, 1 skipped; 1,896 tests passed, 6 skipped**. The architecture gate passed with **266 modules, 8 canonical contracts, and 8 owned privileged exceptions**. Its fixture suite passed **5/5**.
- Mobile Node `24.21.0`: TypeScript passed; Android and iOS static graphs each passed with **18 modules, including 8 shared modules**; domain tests passed **4 files / 41 tests**. The tests cover response-lifetime deadlines, stale credential/login/logout/delete races, SecureStore restore/read/deletion failures, Solo routing, companion bounds, and recording retention. Final review also added explicit hosted-deletion/local-cleanup status so the UI can warn about retained credentials without misreporting hosted deletion or touching a replacement login.
- Local offline Expo exports passed for **Android (646 modules, 1.8 MB Hermes bundle)** and **iOS (648 modules, 1.8 MB Hermes bundle)**. These are bundle checks, not signed builds or physical-device results.
- `npm run smoke:api` passed **25/25**. `npm run build` passed (with the existing large-chunk advisory), `npm run verify:vite-output` passed with **249 assets**, and `npm run verify:public-boundary -- --dist` passed after the new inputs were tracked. `npm audit --omit=dev --audit-level=high` reported **0 vulnerabilities**. `git diff --cached --check` passed.
- **Electron doctor did not pass.** `npm run doctor` reported the Electron binary missing and an Electron bootstrap `TypeError: fetch failed`. The sandbox installation used `--ignore-scripts` after the normal install was blocked by `ffmpeg-static` certificate verification, so this is an environment/runtime limitation, not evidence of a passing Electron or FFmpeg check. No TLS verification was disabled.

Still open: exact-head GitHub CI, hosted Mongo/auth/provider round trips, physical iOS/Android and Windows/macOS behavior, real secure-storage/keyring and capture checks, signed installers, native packaging/runtime acceptance, and release approval. Do not merge, tag, publish, or mark those gates complete from this local candidate record.

## December 17, 2026 — PR #188 local recording / Phone Companion closure candidate

This section documents the PR #188 recording / Phone Companion change set developed from source head `45c70e29fd1c44f2e1de2a53744b07a15964a1d1`. That exact PR head failed Windows `npm test` at `tests/rehearsal-persistence.test.js:14:3` with Vitest's default 5-second timeout; `gh` exposes that annotation but its log archive could not be downloaded in this sandbox (EOF). The timeout was **not** suppressed or lengthened. Source inspection found `SessionStore` ran schema-creation DDL inside `BEGIN IMMEDIATE` with `synchronous=FULL` on every file-backed open, including reopens of schema-v1 databases. The correction runs that migration only for `user_version=0`; the test still performs its real file-backed close/reopen, ownership, stale-write and deletion assertions. Exact-head Desktop CI run [50056938997](https://github.com/vsv2014/MockMate/actions/runs/50056938997) on implementation commit `6138b9767e9432fe1de8ccfe85870c1d4690d987` passed both Windows `windows-tests` and Linux `verify-desktop`, including the Windows test suite and packaged validation steps. This confirms the timeout no longer reproduced on that candidate and supports the diagnosed synchronous-write fix hypothesis, but one successful run does not establish exclusive causality. No timeout increase was made.

The final local source run passed `npm test` (**197 files passed, 1 skipped; 1,839 tests passed, 6 skipped**), `npm run smoke:api` (**25/25**), `npm run build`, `npm run verify:vite-output` (**249 assets**) and `npm run verify:public-boundary -- --dist`. Mobile TypeScript, domain tests (**23/23**), `npm audit --audit-level=low` (**0 vulnerabilities**), and offline iOS/Android Expo exports passed. Local Node is `22.22.3`; the repository requires Node 24, so Node-24 CI remains authoritative. `git diff --check` passed. The edited desktop workflow parsed with the repository's installed `js-yaml`; a structural check confirmed the `windows-tests` job and that `release/VALIDATION-NOTICE.txt` is uploaded. The focused auth/IPC/store/rehearsal and companion route tests passed, including 31-/91-day schema-v2 retention cases, transient offline grants, interrupted finalization, authenticated companion routes, generic offline failures and local-media disclosure.

The local checks above do not replace hosted/device acceptance. The exact-head CI run recorded above also published `mockmate-windows-pr-188`; its workflow verification step checked for the installer, `latest.yml`, blockmap and packaged app before upload, and the artifact upload completed with the validation baseline and `VALIDATION-NOTICE.txt` paths included. The artifact is a short-lived unsigned CI validation package—not physical Windows acceptance or permission to redistribute. For every later source commit, the workflow's PR-head results and artifact at [PR #188 checks](https://github.com/vsv2014/MockMate/pull/188/checks) are authoritative; accept only a run whose reported `headSha` equals the exact current PR head. The notice now accurately describes per-account AES-256-GCM/safeStorage protection, the unverified local-user consent assertion, no media-upload path, and the still-open Windows/FFmpeg gates. Older PR-head evidence below is historical and does not transfer.

**Still open:** exact engineering Page and its verbatim acceptance criteria were not found; real hosted Mongo/device companion E2E; physical Windows capture, AV-sync tolerance, DPAPI/safeStorage, packaged media playback; exact FFmpeg licensing/distribution approval; independent legal/IP and security/privacy approval; and release gates. Do not publish a public release or set release-approval variables.

## December 17, 2026 local P0 privacy implementation

The local P0 privacy change was based on PR #188's documentation head `df1fb547410af6f2299270107f017c0836c2f70a`. The initial implementation commit `2895242545624d6681a027bfabcabfa829def2c5` passed `verify` and `verify-desktop`, but its Windows `windows-tests` job exposed a test assumption: `electron/recording-store.test.js` treated Electron's Linux-only backend query as applicable on Windows. Follow-up commit `7a8b9f462e69b5273888ca9e98c57b5e962d40a` made the platform check injectable and tests both Linux fail-closed behavior and Windows secure-storage behavior. CI runs [50016314978](https://github.com/vsv2014/MockMate/actions/runs/50016314978) (`verify` passed) and [50016314950](https://github.com/vsv2014/MockMate/actions/runs/50016314950) (`verify-desktop` and Windows `windows-tests` passed); Vercel and Vercel Preview Comments also passed. The workflow's separate `build` job was skipped. These automated results do not establish physical Windows capture acceptance or legal/security review.

- `npm ci --ignore-scripts --no-audit --no-fund` completed for test tooling. The sandbox uses Node `22.22.3`, while `package.json` requires Node 24; CI/release checks must use the required Node 24 runtime.
- Local `npm test`: **192 files passed, 1 skipped; 1,796 tests passed, 6 skipped**. The skipped tests include the opt-in Mongo integration suite.
- Targeted privacy tests: **7 files, 71 tests passed**, including migration-verification failure, inaccessible legacy files, unavailable OS storage, deletion races, account cleanup, playback and export.
- `npm run build`: passed. Vite emitted its existing large-chunk advisory; it is not a build failure.
- Node syntax checks for the modified Electron modules and `git diff --check` passed on the current worktree.
- Not verified here: real Electron `safeStorage`/Windows DPAPI integration, Windows physical screen/audio capture, packaged encrypted-media playback and real FFmpeg pipe transcode, exact FFmpeg licensing/distribution approval, or participant/legal acceptance. Do not set any release-approval variables.

## December 17, 2026 source/release reconciliation

- Source baseline inspected: `de091a7176861cc2ce13046420b16654f4429372`, merge of [PR #185](https://github.com/vsv2014/MockMate/pull/185). PR head `b46abd8c0d8080808f1449854ad64eac661e822c` passed [Desktop CI 49581152280](https://github.com/vsv2014/MockMate/actions/runs/49581152280): Linux `verify-desktop` and Windows `windows-tests` both report success. This is exact PR-head evidence, not a new release or test claim for subsequent commits.
- At the earlier PR #188 recorder head `2a0b531b600e1024d01b136acdf686080fc018c6`, the source-only Windows-first local recorder was not part of the source baseline above or the v1.7.0 installer. [Desktop CI 50007578089](https://github.com/vsv2014/MockMate/actions/runs/50007578089) passed Linux `verify-desktop` and Windows `windows-tests`, including Windows package/FFmpeg verification and packaged smoke. [General/mobile verification 50007578140](https://github.com/vsv2014/MockMate/actions/runs/50007578140) and Vercel preview checks also passed; the separate mobile build job was skipped by design on the PR event. These exact-head CI results do not carry forward to later commits and do **not** establish physical Windows capture acceptance, participant-consent/legal review, or FFmpeg distribution approval. See [recording scope](../LOCAL_SESSION_RECORDING.md) and [recording roadmap](../RECORDING_ROADMAP.md).
- The preceding head `1d21d7209d620423f4fb338c21fa101b9246de3e` has separate [CI 49579436628](https://github.com/vsv2014/MockMate/actions/runs/49579436628) evidence. Do not transfer its test counts to the later head without checking logs.
- GitHub release records confirm `v1.7.0` is the latest published preview; its EXE, notice and checksums are listed. The generic stable Latest endpoint returned `v1.6.0` with no assets at inspection. Production Vercel deployment metadata pointed to `de091a717`; this verifies deployed source provenance, not visual or functional acceptance.
- Design rehearsal and post-preview STT/connector changes are source-only. The unsigned installer predates them. Real-provider, native capture, signing, install/update/rollback and hosted acceptance remain separate gates.

## December 3, 2026 v1.7.0 unsigned preview

[PR #176](https://github.com/vsv2014/MockMate/pull/176) merged as `3bbf740e5020900187a08607b0d2906ce5ac2f5b` after exact-head [Desktop CI run 47038552206](https://github.com/vsv2014/MockMate/actions/runs/47038552206) passed Linux and Windows jobs. The run covered dependency audits, 1,635 tests, API smoke, production output, packaged Linux entry points/Mongo routes, a Windows validation installer, packaged Windows runtime/Mongo smoke and artifact verification. The Windows-only CRLF failure was reproduced as 13 failed/25 passed before the harness normalization; patched CRLF and neighboring LF fixtures both passed 38/38.

Version 1.7.0 was published as an isolated unsigned BYOK Windows prerelease from `e411dcff790cf2c86e76e934598b4b61b571c14b`. The installer is `MockMate-Personal-Preview-1.7.0-UNSIGNED.exe`; SHA-256 `f49c50d8ce84dc23e74bfd14593691b912a22b9cdb38a629d2042dd3ef97c5aa`. Physical install, audio/capture, OAuth/keyring, real-provider, updater/rollback, share-preview and macOS checks remain open. [Published preview](https://github.com/vsv2014/MockMate/releases/tag/v1.7.0) · [Release notes](../RELEASE_NOTES_v1.7.0.md)

## December 2, 2026 review

### Published GitHub release

The latest published prerelease recorded in this review was `personal-v1.6.15-1`, published at 02:24:39 UTC on November 11, 2026 from `c705c0d`. The listing contained three assets. [Published Personal Preview](https://github.com/vsv2014/MockMate/releases/tag/personal-v1.6.15-1)

- `MockMate-Personal-Preview-1.6.15-personal.1-UNSIGNED.exe`
- `PERSONAL-PREVIEW-NOTICE.txt`
- `SHA256SUMS.txt`

GitHub’s Latest release endpoint returned `v1.6.0` with zero assets. The source manifest version is `1.6.15`. Later on December 2, #174 and #175 merged into `main` at `3a2e831`, leaving zero open PRs at the check. [GitHub Latest release API](https://api.github.com/repos/vsv2014/MockMate/releases/latest) 

### Local follow-up candidate 17ade6d

The local follow-up passed 1,447 tests, eight API smoke checks, the production build and platform verification. Chromium with mocked services preserved Kit edits through Ready Room and verified that a Solo retry reused the original answer before feedback was saved and reopened. `npm run doctor` was blocked by the Linux workspace sandbox. Native and real-provider acceptance remain open.

### Local candidate f7f9b30

| Check | Status | Observed evidence and limits |
| --- | --- | --- |
| Automated suite and build | Local pass | 1,425 tests across 164 files, eight API smoke checks, the Vite production build and output check, platform verification and the Personal Preview contract passed. The root production dependency audit reported zero vulnerabilities in this run. |
| Workspace UI | Mocked pass | Chromium with mocked services exercised Kit → Solo → saved History after reload, Settings actions, and Live setup through Notes. |
| SQLite in portable ASAR | Node-mode fixture pass | Electron 44 in Node mode loaded the shared scoring policy through the SQLite worker. The fixture verified stale transcript rejection and persistence. |
| Mobile beta source | Local pass | TypeScript, eight domain tests, iOS/Android offline Expo exports, and 19 mocked hosted config, upload and transcription tests passed. Signed build and device acceptance remain open. [Mobile verification](../MOBILE_BETA.md#run-source-checks) |
| Electron GUI bootstrap | Blocked locally | `npm run doctor` stopped because the Linux workspace could not use Chromium’s SUID sandbox helper. |
| Packaged Live dry-run record | Open | `npm run check:dry-run` warned that `docs/evidence/v1.6.15.md` was missing. Running with `MOCKMATE_REQUIRE_DRY_RUN=1` correctly failed on the missing record. |
| Physical Windows and macOS acceptance | Open | Run the applicable native audio and permissions checks, multi-monitor overlay and capture checks, session/History workflows and meeting share previews on exact packaged builds. |
| Signed installer and updater | Open | Verify Authenticode and publisher trust for the exact Windows package. Record clean install, upgrade, rollback and retention from a prior trusted signed build. Native macOS package and notarization evidence also remains open. |
| Real provider, connector and Managed acceptance | Open | Exercise authorized real provider streaming, vision and connector account flows. If configured for release, validate hosted HTTPS/WSS, quota, and usage reconciliation. |

The local evidence supports review and test-artifact planning. Production readiness remains open pending the physical, signing and applicable hosted gates. [Release guide](../RELEASE.md) · [Release checklist](../RELEASE_CHECKLIST.md)

## Historical version evidence

The records below apply to their named versions and commits. Their findings and CI runs are retained for regression comparisons.

### v1.6.10 unsigned preview preparation

The earlier release guide recorded passing Linux and Windows CI for the provider-readiness and stream-recovery change at `c05e37c`. The local `v1.6.10` tag points to the unsigned preview preparation at `1b49454`. Physical Windows audio, quota and streaming, screenshot vision, and 90-minute endurance remained open in this record. [PR #134](https://github.com/vsv2014/MockMate/pull/134) · [PR #135](https://github.com/vsv2014/MockMate/pull/135)

### v1.6.9 unsigned Personal Preview (2026-11-09; Live transcript/scoring status)

**Evidence is version-specific. This is NOT physical device certification.**

- **Source fix:** [PR #129](https://github.com/vsv2014/MockMate/pull/129) merged as `1431a02ce5be7c74386b465dc83fcfd48e7ae1db`; Linux and Windows source/packaged smoke [run 42609817184](https://github.com/vsv2014/MockMate/actions/runs/42609817184) passed.
- **Release:** [PR #133](https://github.com/vsv2014/MockMate/pull/133) merged as `666e82b54f3acc0f4b36dba16c5a5989715daa9a`; versioned [Desktop CI run 42610707338](https://github.com/vsv2014/MockMate/actions/runs/42610707338) passed.
- **Unsigned publication:** [workflow run 42611395447](https://github.com/vsv2014/MockMate/actions/runs/42611395447) completed successfully. [GitHub release v1.6.9](https://github.com/vsv2014/MockMate/releases/tag/v1.6.9) exposes the uploaded UNSIGNED EXE, personal preview notice and SHA256SUMS; isolated BYOK app identity and update-feed absence validated by CI.
- **Reported v1.6.8 Windows session:** 16-minute Live session, 160 final STT segments, 26 committed interviewer questions, 23 hints; no candidate responses in saved speech turns; not scored. `mergeTurns()` had collapsed interviewer-only questions into one paragraph. v1.6.9 now retains distinct committed question IDs for transcript merging. Context-sensitive domain STT keyterms and candidate-capture status were added.
- **Still OPEN physically:** actual microphone attribution to candidate, headset/system-loopback output, Windows installer/userData preservation, RAG/LangChain/LangGraph word recognition against source audio, screen-share stealth checks and feedback score accuracy. CI cannot prove any of these on the user's laptop.
- **Unresolved other findings:** five `VISION_UNAVAILABLE` screenshot requests [#130](https://github.com/vsv2014/MockMate/issues/130); nine preflight `/api/hint` HTTP 502 [#132](https://github.com/vsv2014/MockMate/issues/132). Future explicit opt-in two-source candidate scoring is [#131](https://github.com/vsv2014/MockMate/issues/131). None is claimed fixed by v1.6.9.


### v1.6.8 unsigned Personal Preview (2026-11-09; Ready Room fixes)

**Evidence is commit- and version-specific. This is NOT a physically certified release.**

- **Source:** feature fix #124 (merged `dbb8919330379e0501b6648ae9048cbbbc43fac0`) followed by release-version #126 (merged `da2aff5f552a790672e29e0c30fa551b44654a15`).
- **Issues addressed:** management sidebar icon/label collisions and oversized Ready Room copy; explanatory AI smoke erroneously failing with `code_missing`; readiness failures displayed as Pending; microphone versus System Audio verification ambiguity; system-playback Deepgram finalization before test teardown.
- **Implementation CI:** [PR #124 Desktop CI run 42600260034](https://github.com/vsv2014/MockMate/actions/runs/42600260034) passed Linux security/tests/build and Windows packaged smoke. [PR #126 run 42601081173](https://github.com/vsv2014/MockMate/actions/runs/42601081173) passed same checks for version 1.6.8.
- **Unsigned publication:** [release workflow run 42601710957](https://github.com/vsv2014/MockMate/actions/runs/42601710957) completed. [GitHub release v1.6.8](https://github.com/vsv2014/MockMate/releases/tag/v1.6.8) contains the isolated Personal Preview installer, SHA256SUMS and notice; no updater feed or stable release replacement.
- **Physical Windows verification: NOT DONE.** Check sidebar/Ready Room layout at common display scales, real provider answer for a conceptual hash-map question, separate microphone and actual system-playback final transcript through the chosen Windows output, sign-in/storage, updated preview identity, and Zoom/Meet/Teams share preview. If playback fails, preserve redacted diagnostics and identify the capture source and output device. A real device could still expose an OS/driver/permission issue despite CI.
- **Follow-up:** [#125 desktop-wide typography audit](https://github.com/vsv2014/MockMate/issues/125) tracks similar potential clipping in Jobs, Resume Studio, Settings, Solo and Duo.


### v1.6.5 unsigned personal preview (2026-10-13, v1.6.4 hotfix)

**Evidence is version- and commit-specific. Do not infer a physical PASS from unit tests, code review or an unsigned CI installer.**

- **Source:** branch `arena/603b5bc9-mockmate` (PR from `main` at `ba4e8d7`, the v1.6.4 merge commit). Version `1.6.5` in `package.json` and both lockfile fields.
- **Defects fixed (each reproduced on v1.6.4 code first):**
  - Collapsed badge (the reported blocker): the signed-in stage (`.mm-ready-stage`, `position:fixed; inset:0`, `background:#0B0D12`) stayed opaque while collapsed, painting any window area beyond the 72×72 badge black; v1.6.4's `<style>body{background:transparent!important}</style>` band-aid targeted an already-transparent `body` from a single badge render path. Independently, the native window could grow while dragged: Windows adds a phantom strip to small frameless transparent windows whose size varies with the display ([electron#41190](https://github.com/electron/electron/issues/41190)) and re-applies min/max from the *observed* bounds on every move of a `resizable:false` window ([electron#13043](https://github.com/electron/electron/issues/13043)). No physical Windows reproduction was possible in this environment — the mechanism comes from those reports plus the code path, and is simulated in `electron/window-mode.test.js`.
  - Ready Room: `<aside style="display:none">` held the session summary, readiness rail and the only Live action button.
  - OpenRouter: `write-env`'s allowlist in `electron/bootstrap.cjs` dropped `OPENROUTER_API_KEY`/`OPENROUTER_MODEL`; `hasApiKeys()` ignored the key; `remove-provider-key` had no `openrouter` entry; `setup.html` had no field. `ANTHROPIC_SONNET_MODEL` was dropped by the same allowlist.
  - UI: `@import "tailwindcss";` in `src/styles.css` shipped Tailwind Preflight to every screen (built CSS contained `h1,…,h6{font-size:inherit;font-weight:inherit}` and the list reset).
- **Automated checks on the hotfix head:**
  - `npx vitest run`: **107 files / 839 tests passed**
  - the five new contract tests fail on the v1.6.4 sources and pass here (`src/journey/ReadyRoom.render.test.js`, `electron/provider-key-plumbing.test.js`, `src/designSystem.test.js`, `src/collapsedPill.test.js`, `electron/window-mode.test.js` — 7 of those 14 pill assertions fail on `ba4e8d7`, including the drag-growth guard over 25 consecutive drags)
  - `vite build` passed; the emitted stylesheet contains the `theme` and `utilities` layers and no Preflight `base` layer; `npm run verify:vite-output` and `npm run smoke:api` passed
  - `scripts/doctor.mjs` stops only because the sandbox cannot download the Electron runtime (unchanged from v1.6.3 evidence)
  - PR CI (`windows-tests`, `verify-desktop`, Vercel) must pass before merge
  - the release workflow repeats tests, the build and a packaged smoke test on Windows
- **Not verified (must not be claimed as passing):**
  - Settings key flow and Ready Room → Live on a real packaged Windows build
  - real-provider Live timing, usage and OpenRouter routing
  - physical Windows collapse, drag and resize — including the collapsed-badge transparency and drag-growth checks in `docs/RELEASE_CHECKLIST.md` §4b, which this release turns into the acceptance test for the reported blocker
  - whether Windows still reserves an invisible (now transparent) strip below the badge on the reporter's display
  - meeting share preview
  - the Gate 0 session (`docs/EVALS.md`)
- **Production readiness:** **NOT CERTIFIED.**

### v1.6.3 unsigned personal preview (2026-10-13)

**Evidence is version- and commit-specific. Do not infer a physical PASS from unit tests, code review or an unsigned CI installer.**

- **Source:** `main` after PR #94 (#93's squash plus #94). Version `1.6.3` in `package.json` and both lockfile fields.
- **Publication:** requested through `unsigned-public.yml` as an unsigned GitHub pre-release (Windows x64 NSIS, no updater feed). The latest signed stable Windows release remains `v1.5.3`. v1.6.2 is the prior unsigned preview and does not contain #93.
- **Automated checks on the release head:**
  - `npx vitest run`: **102 files / 804 tests passed**
  - `vite build` passed and `git diff --check` is clean
  - `scripts/doctor.mjs` stops only because the sandbox cannot download the Electron runtime
  - PR CI (`windows-tests`, `verify-desktop`, Vercel) must pass before merge
  - the release workflow repeats tests, the build and a packaged smoke test on Windows
- **Not verified:**
  - real-provider Live timing and usage
  - the early answer start in a real meeting
  - the Settings key flow and Product insights checks on the packaged build
  - physical Windows collapse, drag and resize
  - meeting share preview
  - the Gate 0 session (`docs/EVALS.md`)
- **Production readiness:** **NOT CERTIFIED.**

### v1.6.0 release candidate (historical)


**As of 2026-10-11. Evidence is version- and commit-specific; do not infer a physical PASS from unit tests, code review, or an unsigned CI installer.**

- **Candidate source:** branch `arena/b60e7f0c-mockmate` / PR #85; version `1.6.0` in root `package.json` and `package-lock.json`. It is not merged to `main`, tagged, or published.
- **Latest stable public Windows release:** `v1.5.3`. The v1.5.4 hotfix and v1.5.5 source candidate were not stable releases.
- **Current per-Kit attachment worktree checks (2026-10-11):** `npx vitest run` — **86 files / 644 tests passed**; `npm run smoke:api` — **5 tests passed**; `npm run build`, `npm run verify:vite-output`, platform/React/Vitest/dev-tooling/auth/Express checks, and `git diff --check` passed under sandbox Node 22.22.3. The aggregate `npm run verify` previously stopped in `scripts/doctor.mjs` before build/tests because the Electron runtime download failed (`fetch failed`; the sandbox cannot reach its download host). The release workflow pins Node 24, as required by `package.json`.
- **Latest PR-head CI (2026-10-11):** [run 38126406179](https://github.com/vsv2014/MockMate/actions/runs/38126406179) passed `verify-desktop`, `windows-tests`, and Vercel checks on head `e34229089c12807fbddd8255dcbdde4f58795604`. This remains an unsigned CI validation, not a physical install or signed-release certification.
- **Production readiness:** **NOT CERTIFIED.** This source verification does not include a signed public build, physical Windows install/audio/share-preview test, or a real hosted WSS/Mongo/Deepgram usage reconciliation.

| Item | Status | Evidence / remaining requirement |
|---|---|---|
| Package/lock version | CODE VERIFIED | Root `package.json.version` and `package-lock.json` root version are `1.6.0`. No stable v1.6.0 tag/release has been created. |
| Per-Kit attachment checks | PASS (sandbox + CI) | 86 test files / 644 tests; API smoke 5/5; Vite production build/output; platform, React 19, Vitest 5, dev-tooling, auth-config, and Express checks; `git diff --check`. `npm run verify` previously stopped before build/tests because Electron runtime download failed in the sandbox. Node 22.22.3 was used; release CI requires Node 24. |
| Latest PR-head CI | PASS (unsigned; physical install unverified) | [Run 38126406179](https://github.com/vsv2014/MockMate/actions/runs/38126406179) passed `verify-desktop`, `windows-tests`, and Vercel checks on PR head `e34229089c12807fbddd8255dcbdde4f58795604`. |
| Home / Interview Kits / Ready Room | CODE + UNIT VERIFIED; PACKAGED UI UNVERIFIED | App shell navigation, Kit persistence/profile mapping and Kit-scoped history/drafts are wired. Per-Kit PDF/TXT/Markdown storage, selection, account/Kit isolation, retrieval ownership, and cleanup on Kit deletion have unit coverage. Exercise upload, selection, Ready Room → Live, and Solo flows in the packaged candidate. |
| Accessibility and form feedback remediation | CODE/BUILD VERIFIED; SCREEN-READER UNVERIFIED | Accessible labels, keyboard tabs/choice groups, upload controls, and status/error announcements are implemented. Validate with keyboard-only and screen-reader use on the packaged app. |
| Click-through recovery | CODE VERIFIED; DESKTOP RUNTIME UNVERIFIED | Main-process results and Alt+C recovery checks are wired with stale-region protection. Verify mouse recovery and overlay hit regions on Windows/macOS; this code-level check does not replace desktop runtime testing. |
| Provider connection test | UNIT/CODE VERIFIED; LIVE KEYS UNVERIFIED | The explicit one-request local-key probe has mocked unit coverage and is exposed only in Electron. No live provider credentials were used; confirm per-provider behavior and any usage charge before relying on it. |
| Packaged Windows React launch/navigation | CI PASS (unsigned); physical install unverified | [Run 38126406179](https://github.com/vsv2014/MockMate/actions/runs/38126406179) passed Windows validation-installer/runtime smoke on the latest PR head. It is not a physical signed-install certification. |
| Windows Authenticode signature/publisher | NOT VERIFIED | Public release requires `WIN_CSC_LINK`, `WIN_CSC_KEY_PASSWORD`, and `MOCKMATE_WINDOWS_PUBLISHER`, plus signature verification on installer and executable. |
| Physical Windows clean install / updater | NOT VERIFIED | Test a signed v1.6.0 over the last published v1.5.3, including the unsigned-to-signed transition and local-data preservation. No v1.5.4 public release exists. |
| Packaged Solo practice / evaluation soak | NOT VERIFIED | Test with actual speaker/microphone/provider, complete evaluation, and restart on Windows. |
| Packaged Live mic/system audio soak | NOT VERIFIED | Test real devices, noisy interviews, source changes, sleep/wake, reconnect, pause/Stop, turn commit, hints, and a sustained session. |
| Live interrupted renderer notes recovery | CODE/UNIT VERIFIED; DEVICE UNVERIFIED | Recovery is read-only and must not automatically resume audio, transcription, generation, or billing. Kill/relaunch physical app and verify it. |
| Managed Live gateway + metering | CODE/UNIT VERIFIED; HOSTED UNVERIFIED | Real Mongo/TLS/WSS/Deepgram E2E, provider-usage reconciliation, and abrupt-crash ledger recovery remain outstanding if Managed AI is shipped. |
| Account-switch and RAG privacy | CODE/UNIT VERIFIED; DEVICE UNVERIFIED | Account-scope tests block stale account auth/embedding responses and preserve corrupt document/history bytes. New coverage confirms Kit attachments with the same Kit ID stay isolated between accounts and retrieval excludes shared/other-Kit content. Test physical multi-account upgrade. |
| Saved jobs / Resume Studio migration | CODE/UNIT VERIFIED; DEVICE UNVERIFIED | PR #79 scope v3→v4; verify first-account legacy-global ownership, A/B sign-in, Guest, logout/relogin, and account deletion on a real upgrade. |
| Diagnostics export / redaction / Product Intelligence | CODE/UNIT VERIFIED; DEVICE UNVERIFIED | Verify physical export contains no keys/tokens, prompts, transcripts, or screenshots. Product Intelligence remains local/runtime adaptive telemetry only. |
| Meeting share-preview / content protection | NOT VERIFIED | Record actual Zoom/Meet/Teams window and full-display previews. Content protection is platform/mode-dependent and does not guarantee invisibility. Linux protection is unsupported. |
| Default desktop backend | CODE VERIFIED | `managedApiBase` is empty by default. The local UI/AI service is expected; Guest mode bypasses account authentication, not the local service. |
| Hosted Vercel / WSS deployment | HOSTED UNVERIFIED | Deployment shape is constrained to 12 Vercel functions; validate production HTTPS/WSS routing, Mongo, and provider use before enabling Managed AI. |
| 120-minute continuous usage | NOT VERIFIED | Do not claim a two-hour session without timed packaged evidence. |
| macOS/Linux public installers | NOT IN CURRENT RELEASE WORKFLOW | Public workflow builds signed Windows NSIS only; do not claim macOS DMG or Linux AppImage publication. |
| Release freeze | OPEN | Candidate is unmerged and untagged. Complete all checklist/evidence gates on reviewed `main` before creating a v1.6.0 tag or publishing. |

**Historical v1.6.0 decision.** Physical Windows checks, trusted signing and any applicable hosted WSS/Mongo/Deepgram reconciliation remained open.

Evidence templates: [Live dry run](LIVE_DRY_RUN_TEMPLATE.md), [release checklist](../RELEASE_CHECKLIST.md), [screen-share matrix](../STEALTH_BROWSER_MATRIX.md).
