# MockMate release checklist

Record the exact commit, workflow run, installer SHA-256, OS, device, and physical acceptance results. Check the applicable items on that packaged build before describing it as physically verified. The unsigned `v1.7.0` preview was published from `e411dcf`; subsequent source changes (including merged PR #185 and the current unmerged PR #188 branch) are not part of that artifact and require a new version/tag. [Validation status](evidence/VALIDATION_STATUS.md) · [GitHub Releases](https://github.com/vsv2014/MockMate/releases)

Choose the signed Windows release, isolated Actions artifact, or an explicit public unsigned prerelease before running a workflow. Each path has its own trigger and artifact checks. [Release guide](RELEASE.md)

## January 2, 2027 hosted revision/notes follow-up (local source only)

- Branch `arena/ee74b292-mockmate`, following PR #235 head `c3e8769`; no exact-commit CI result, installer, hosted deployment, or release artifact is recorded in this entry.
- Local source evidence: root **307 test files passed/2 skipped; 2,890 tests passed/25 skipped**; mobile TypeScript and both Metro graphs passed with **7 test files / 88 tests**. Build/output, architecture, duplication, and generated-docs checks passed. See [Validation status](evidence/VALIDATION_STATUS.md) for scope and limitations.
- The source change requires hosted PATCH revisions, adds backend stale/missing-revision regressions, and preserves mobile notes through API/cache/outbox handling without adding a notes editor. It is not evidence of hosted two-client acceptance and does not close #24 or F-13.
- **Open / not checked:** clean-checkout exact-commit CI; packaged Windows boot/install/update/signing; physical Android/iOS/Windows and native file/secure-storage behavior; real provider and hosted Railway/MongoDB/auth/quota/conflict round trips; actual Docker image builds; and release approvals. No checklist box is checked by this entry.

## January 2, 2027 candidate status (local source only)

- Candidate: `arena/ee74b292-mockmate`, rebased onto `origin/main` `9c65709377e84e84ea263f93735ccc6fb6687e7a`; no CI run, installer, or release artifact is implied by this local entry.
- Local evidence: root **306 test files passed/2 skipped; 2,883 tests passed/25 skipped**; mobile TypeScript and both Metro graphs passed with **7 test files / 85 tests**. Production Vite build/output, platform dependency, architecture, generated-docs, dev-tooling, backend-packaging, duplication, public-boundary, and release-metadata checks passed. The full doctor/verify command remains blocked by the sandbox's missing Electron binary; see [Validation status](evidence/VALIDATION_STATUS.md) for details.
- Final review added hosted-revision preflight, explicit conflict-dialog lane handling, cache-write fallback overlays, stale revision/acknowledgement guards, fail-closed network-error classification for offline account/history recovery and outbox retries, and a per-account serial lane for reconnect history refreshes and pending retries. These are source-level results, not physical UI acceptance.
- **Open / not checked:** clean-checkout exact-commit CI; packaged Windows boot/install/update/signing; physical Android/iOS/Windows and native file/secure-storage behavior; real provider and hosted Railway/MongoDB/auth/quota/conflict round trips; actual Docker image builds; and release approvals. Railway and MongoDB dashboard links were not accessible from this sandbox and are not verification evidence.
- No checklist box is checked by this entry. Do not mark native/device, real-provider, signing, Windows, hosted, or Docker-image gates complete from these local results.

## Local session recording gate (P0; currently blocked from public release)

- [ ] Keep the feature marked source-only and absent from the v1.7.0 published metadata until this checklist is complete. Never imply that the local REC indicator notifies remote participants. The CI/test installer is not a public release; follow its notice and do not redistribute the provisional FFmpeg binary.
- [ ] On the packaged Windows x64 candidate, verify source selection, 720p/30 and 1080p/30, opt-in webcam, loopback/microphone channels, stop/retry, crash recovery, playback, deletion and separation from transcript/session data.
- [ ] Verify the UI says MockMate sends no recording notification and cannot verify participant consent, and cannot start until the local user confirms everyone was told, agreed, and recording is permitted. Confirm each new manifest retains only that user's assertion/time/version and never labels it proof. Obtain real participant agreement before acceptance testing.
- [ ] Verify app-managed media, manifests and retention preferences are encrypted at rest with AES-256-GCM and distinct per-scope keys are wrapped by OS secure storage. Confirm recording fails closed if secure storage/key access is unavailable; exercise v1 plaintext migration and prior encrypted-schema key rotation, verify no old plaintext remains after successful migration, and prove one account cannot read another scope. Test recoverability limits if the OS-bound key is lost.
- [ ] Verify 7/30/90-day and keep-until-deleted choices for new recordings, the 30-day default, and that preference changes do not rewrite existing records. Exercise startup/history/periodic cleanup, protected legacy records, explicit legacy adoption, current-account delete-all, per-recording deletion, and account-delete cleanup. Confirm bulk delete is blocked during active capture, account deletion stops/finalizes it before cleanup, in-flight exports/playback are cancelled, other scopes remain untouched, and external MP4 exports are not claimed as deleted.
- [ ] Verify the packaged FFmpeg executable and license sidecar, record its version/digest/build configuration, and validate H.264/AAC plus real MP4 transcode/playback.
- [ ] Complete physical Windows capture acceptance and FFmpeg license/source-compliance review for the exact artifact and archive both evidence records. Only then set all four approval/evidence repository variables required by the public release workflows. See [recording scope and gates](LOCAL_SESSION_RECORDING.md).

## 0. Clean checkout and automated checks

- [ ] Use the candidate commit in a fresh checkout with the workflow’s Node 24.21.0. Install with `npm ci` and `npm --prefix backend ci`.
- [ ] Run `npm run verify:platform`, `npm run verify:react19`, `npm run verify:vitest5`, `npm run verify:dev-tooling`, `npm run verify:auth-config` and `npm run verify:express5`.
- [ ] Run `npm audit --omit=dev --audit-level=low` and `npm --prefix backend audit --audit-level=low`. Only the manual Actions artifact supports an explicit test-only audit override.
- [ ] Run `npm test`, `npm run smoke:api`, `npm run build` and `npm run verify:vite-output`. Record the exact command outcomes. Confirm that `git status` shows no tracked build artifacts.
- [ ] Run `npm run doctor` for install, binaries and Electron bootstrap. `npm run verify` chains doctor, build and tests. If bootstrap is blocked by the environment, record the blocker and run the other checks independently.

## 0b. Installer user-data retention (Windows)

- [ ] Install a preview or signed candidate with a test account; create a local interview note, settings preference and saved Kit. Record the exact `userData` path.
- [ ] Upgrade to the next candidate and verify that existing account-scoped data remains readable and scoped to the same account.
- [ ] Uninstall the candidate and confirm the application binaries are removed but the local user-data directory is retained (`deleteAppDataOnUninstall=false`). Reinstall and verify the test data is still available.
- [ ] Verify explicit account deletion and any separate in-app data-erasure action still erase only the intended data; uninstall must not be presented as a privacy/data-erasure operation.
- [ ] Test isolated Personal Preview separately from signed MockMate; their identities and user-data directories must not cross-contaminate.

## 1. Packaged app boots (catches CSP / server-fork / dangling-import bugs)

- [ ] Download the artifact from the selected distribution path and verify its SHA-256 and source commit. Run the prepublication smoke in the corresponding Windows job.
- [ ] Install it fresh and launch — window appears, not blank
- [ ] DevTools console: **zero red errors**, especially **no CSP `Refused to connect`** to `localhost:4000`
- [ ] The auth/login window can be **moved, minimized, and closed** without Task Manager

## 2. Auth, local backend and optional Managed AI

- [ ] Confirm the artifact’s actual AI mode. Test local sign-in and Guest/BYOK on the packaged app. Run hosted checks for a release configured with a Managed API base.
- [ ] Sign up a new account: if email verification is disabled, lands in the app; if `REQUIRE_EMAIL_VERIFICATION=1`, shows the explicit **Check your email** state and stores no session token until verification succeeds
- [ ] Verification-enabled hosted mode refuses to boot unless mail delivery prerequisites are valid (`RESEND_API_KEY` + HTTPS `VERIFY_URL_BASE`)
- [ ] Backend reachable: no "Can't reach MockMate" on login/signup
- [ ] Sign out → sign back in works
- [ ] Two real accounts plus Guest: N01 saved-job status/notes and N02 Resume Studio drafts remain isolated, including after restart; verify account deletion clears its own scoped data only
- [ ] Upgrade an installation with legacy global jobs and career drafts: schema v3→v4 first-sign-in migration attributes existing data to the intended account; preserve other accounts' scoped state

## 3. Solo Practice — end to end

- [ ] Start a session → interviewer asks a real question (not an error toast)
- [ ] With resume+JD filled: ≥8/10 main questions name a resume project or JD skill (manual rubric)
- [ ] Zero “please answer / go ahead and answer” interviewer turns in a 10-turn dry-run
- [ ] Answer → follow-up question generates and references what you said
- [ ] End → evaluation report renders with scores
- [ ] Bad-key / over-cap path shows a **clear message** (not a raw 4xx, not "check your API key" in managed mode)

## 3b. Live glanceable answers

- [ ] After a streamed hint finishes: opener + ≤3 bullets visible; full answer behind Expand
- [ ] Force stream failure/abort mid-token → the partial hint is visibly incomplete with Retry; do **not** silently issue a second paid LLM call. Only 404/405/501 stream-unavailable responses may use JSON compatibility fallback

## 3c. Packaged Live dry-run evidence (First 10 #10)

- [ ] Copy `docs/evidence/LIVE_DRY_RUN_TEMPLATE.md` → `docs/evidence/vX.Y.Z.md` for this version
- [ ] Fill required interruption IDs (I01, I03, I04, I15, I16, I19) as PASS on Windows
- [ ] Run `npm run check:dry-run` with `MOCKMATE_REQUIRE_DRY_RUN=1` and link the evidence record. The command warns by default. Run this gate explicitly as part of the release review.

## 4. Live Interview — end to end (the core moment)

- [ ] Start Live in Managed AI → desktop obtains a short-lived **single-use backend WSS ticket**, not a direct Deepgram grant; authenticated gateway reserves at most one bounded segment before provider streaming and enforces PCM/time limits
- [ ] Speak an interviewer question in an authorized practice session and verify that a hint streams. Record time to first visible content from a comparable provider, model and capture setup.
- [ ] Inspect actual Zoom / Meet / Teams window and full-screen share previews; record whether the overlay is excluded by each mode. Do **not** assume universal invisibility.
- [ ] Response-length + Coach/Answer toggles change output
- [ ] Runs 5+ min without losing the interview; survives a brief network blip. For **managed gateway** reconnect, verify new one-use tickets/segment reservations and correct usage settlement; BYOK's direct-to-provider flow is separate. Do not assume hosted grant reuse from the legacy implementation.
- [ ] On a test kill/relaunch, recent Live question/hint notes are readable via explicit recovery, without auto-resuming mic, STT, generation or billing
- [ ] Physically exercise sleep/wake and audio-track `ended` without `devicechange`, and verify capture reacquisition never resurrects after Stop

## 4b. Live answers, key setup, product insights and Windows overlay (v1.6.3: #93, #94)

- [ ] On the packaged build, replay fragmented definitions, topic changes, duplicate STT finals, coding corrections and short follow-ups ("draw it", "show me the code", "explain the architecture", "give me an example") through capture and generation. Follow-ups resolve against the previous question and AI suggestion, and a question longer than 800 characters is answered in full
- [ ] Benchmark the same authorized input and context with the same provider and model against the named baseline in the regression report, or a verified prior installer. Record baseline tag and hash, selected model, time to first token and visible content, completion or truncation, capture-to-answer latency and token usage or cost. Use redacted diagnostics. [Validation record](evidence/VALIDATION_STATUS.md)
- [ ] Concise style: coding/design answers still contain complete code or architecture within 1,800 tokens, and simple answers on the blocking `/api/hint` path (Live JSON compatibility fallback, Duo or mobile) finish within **380 tokens** with no truncation and no JSON-repair request (`request_usage` `requestIndex` stays 0)
- [ ] Windows transparent overlay: collapse to the badge, drag, expand and resize with the custom edge handles at 100% and one non-default page zoom. Transparency survives every step. Repeat with microphone and system-playback sources
- [ ] **Collapsed badge stays transparent (v1.6.5 blocker — the reported black rectangle):** collapse to the badge on the packaged Windows build with the default display. No black or opaque rectangle may surround it, at any display scaling, and the surrounding desktop must stay visible through the badge window. Drag the badge at least ten times in all four directions and collapse/expand twice: the window must not grow, no artifact may accumulate behind the cursor, and the badge must stay 72×72. Then tick "Include usage breadcrumbs in diagnostic logs", collapse again and drag: the log must contain no `pill_geometry_phantom` row, and `pill_geometry_corrected` rows only if Windows reported a drifted size (a corrected row is a pass — it is the guard working — but include it in the report either way). Repeat on the display with the largest available resolution if reported symptoms were resolution-dependent. Note: if Windows reserves an invisible strip below the badge, it is now transparent but can still intercept clicks in that strip — record it as a residual, not a blocker
- [ ] **Long answers finish:** with a real provider, a coding or system-design answer that streams for more than 11 seconds completes without an "outage" error. Diagnostics show no `attempt_timed_out`, or only `timeoutKind: first_token` before failover
- [ ] **Early answer start:** with system audio in BYOK mode, a clear question's answer starts sooner than with `localStorage['mm-live-early-answer'] = '0'`, and diagnostics show `speculative_hint` `claimed`. When the interviewer pauses and then adds to the question, no answer to the shorter question is shown, the answer covers the full question, and diagnostics show `cancelled` with `speech_continued`
- [ ] **Anthropic:** with an authorized Anthropic key, verify the configured quick and deeper routes with available models. Record the actual model IDs, time to first content and any `thinking_setting_rejected` result.
- [ ] **Product insights privacy:**
  - Rapid-click a document's Remove button, a History session's buttons and (in icon-sidebar mode) the account button.
  - The panel shows only fixed identifiers (for example `document_remove`, `nav_account`), never names or text.
  - With **Include usage breadcrumbs in diagnostic logs** off, an exported log bundle contains no `product_intel` rows; with it on, it does.
- [ ] **Settings key setup:**
  - Paste an Anthropic, Gemini, Groq, OpenAI, Cerebras, OpenRouter and Deepgram key: each is suggested correctly.
  - An unknown format requires choosing the provider; a mismatched choice asks for confirmation; admin keys are refused.
  - Keys saved by the previous release still appear and work after upgrading; Test, Replace and Remove work.
  - "Which model answers" matches the models seen in diagnostics.
- [ ] **Ready Room → Live (v1.6.5 hotfix):** the Ready Room shows the session summary, the four checks, the readiness rail and the action button in one visible column; with every check passed the button reads "Continue to Live setup →" and opens the Live setup. No check may be reachable only from a hidden container.
- [ ] **OpenRouter key persists (v1.6.5 hotfix):** on the packaged build, save an OpenRouter key in Settings, restart the app, and confirm it still shows under "Saved AI keys" with the model routing summary populated; `Remove` clears it; the first-run setup screen offers an OpenRouter field; a user with only an OpenRouter key is not returned to setup on every launch.

## 5. Screenshot solve

- [ ] In an authorized, visible Live session, use F7 and the capture button with a synthetic coding exercise. Verify the chosen display, answer grounding and Windows/macOS permission behavior.
- [ ] Verify that capture after End and in Home is denied, dismissing a pending capture clears its context, and selecting an unavailable display produces an error without substituting another display.
- [ ] Compare the Faster and Quality options on the same exercise and record the response behavior.

## 5b. Resume Studio

- [ ] Tailor → **Download PDF** produces a readable 1–2 page file with applied summary/bullets
- [ ] Referral → Copy note / Copy to paste works; no send-email affordance
- [ ] Minimize-to-pill and restore: analysis JD / tailor draft still present

## 6. Duo (when enabled)

- [ ] `LIVEKIT_*` set → create room, join from a 2nd client, transcript syncs, End → report
- [ ] `LIVEKIT_*` unset → Duo shows a clean "not configured" state, **does not crash the app**
- [ ] Switch between two test accounts. Verify each has its own recent rooms, a previously used room URL stays cleared, and a delayed score after leaving the room cannot enter the next account’s History.

## 7. Regression sweep

- [ ] Home → Interview Kits → Ready Room → Live works in the packaged release candidate; active Kit selection, create/edit/delete, and no-Kit fallback states behave correctly.
- [ ] Kit Solo and Live sessions retain the correct role/JD/preferences and selected Kit-document IDs in their session snapshot, keep drafts per Kit, exclude the shared document library, and do not overwrite the shared profile.
- [ ] Upload/select PDF, TXT, and Markdown supporting materials in a Kit; verify they remain account-local and visible only to that Kit, selected files alone ground its Solo/Live retrieval, removal clears the cached index, and deleting the Kit leaves shared documents unchanged.
- [ ] Ready Room distinguishes local service availability, configured providers, successful AI/voice tests, and OS/share-preview checks; provider-test usage is disclosed before any potentially billable call.
- [ ] Over the LLM cap: managed LLM routes 402 with the upgrade message
- [ ] Over the STT cap: managed WSS ticket/stream and uploaded `/transcribe` reject **before provider spend** with `stt_quota_exhausted`; failed reservation/provider attempts settle or refund correctly, including graceful shutdown
- [ ] Near the STT cap: a long upload cannot pass on “1 second remaining”; server-probed duration must reserve atomically before Deepgram is called
- [ ] BYOK mode: keys entered in Settings → Solo/Live use them, no hosted account quota is consumed
- [ ] What's New modal shows once after a version bump, then not again

## 8. Hosted deployment (when configured)

- [ ] Verify production HTTPS, WSS, account storage, provider logging, quota and usage reconciliation against the target backend. [Backend deployment guide](DEPLOY_BACKEND.md)
- [ ] If shipping the Vercel frontend or API, verify the Hobby plan stays within 12 serverless functions (PR #46 consolidated 15 → 12).
- [ ] Existing public `/api/ats-score`, `/api/referral`, `/api/resume-latex`, and `/api/tailor-resume` URLs still work through rewrites to the consolidated career function
- [ ] Public Vercel API remains default-deny unless `MOCKMATE_ALLOW_PUBLIC_API=1` is intentionally set

## 8b. Windows update signing and grant accounting

- [ ] Signed track. Verify `WIN_CSC_LINK`, `WIN_CSC_KEY_PASSWORD` and `MOCKMATE_WINDOWS_PUBLISHER`. `Get-AuthenticodeSignature` must report **Valid** for the NSIS installer and unpacked executable, with the exact publisher subject. Verify downloaded updater payloads.
- [ ] Isolated unsigned track. Verify **NotSigned** on both binaries, the Personal Preview app ID and data directory, installer checksum and absence of an embedded updater feed or published sidecars. The public isolated preview workflows’ embedded inspection is advisory. [Release guide](RELEASE.md#public-unsigned-preview-controls)
- [ ] For migration from an old normal-identity unsigned build, exercise a manually downloaded signed installer if the legacy updater cannot establish trusted provenance. Test isolated preview and stable as separate installations.
- [ ] Managed mode: every one-use gateway ticket and bounded stream uses authenticated quota reservation/settlement; verify safe behavior across reconnect, duplicate ticket replay, stop and backend graceful shutdown. A host crash still requires durable reservation reconciliation; do not claim precise provider-billed per-second accounting without real E2E evidence.
- [ ] Repeat an actual 10+ minute Live session with sleep/wake, device change, network flapping and diagnostics redaction on a Windows host.

## 9. Ship

- [ ] Verify the reviewed commit, `package.json` and both root lockfile versions, new tag, and changelog. Compare the downloaded artifact and checksum with the recorded evidence.
- [ ] Use the approved trigger only after the applicable automated, signing and prepublication device gates. For a published build, recheck its signature or unsigned status and run the applicable physical checks against the exact downloaded installer. [Release sequence](RELEASE.md#release-sequence)
- [ ] For signed updates, start from a prior trusted signed build and keep it installed through Check for updates → Downloading → Ready → Restart & install. Test rollback and data retention as well as clean install.
- [ ] Export diagnostics from Settings and verify the relevant updater, provider, STT and session events are present, with key, token, transcript, prompt and screenshot content excluded.

## Historical version-specific acceptance

These checklists document the original version-specific regressions. Re-run applicable cases against the current candidate and record the results with that candidate’s SHA.

### v1.6.6 Live acceptance checks

- [ ] Enter Live from Ready Room without collapsing first: initial dimensions fit the display and every edge/corner can resize.
- [ ] Verify main answer 27px, full answer 26px and code 24px remain readable at supported display scaling; longer content scrolls.
- [ ] Collapse/expand and drag the badge repeatedly: no growing black background; expanded resize still works.
- [ ] Microphone interviewer questions auto-answer after speaker lock; candidate/unknown speech does not auto-trigger. Verify speaker ID 0 and degraded audio.
- [ ] Explicit Answer this and retry never intentionally auto-skip; failures remain visible.
- [ ] End a session: Back/minimize/close stay reachable on notes. During report generation, leaving works and timeout returns notes without a report.

### v1.6.7 Windows startup regression acceptance (physical host)

- [ ] On a computer that experienced v1.6.6 local service timeouts, install the new Personal Preview **without deleting AppData, keys, sessions or local account storage**.
- [ ] Cold-launch and restart ten times; verify own local UI service on port 3002 and account service on port 4000 become ready and the renderer opens.
- [ ] Confirm local health responses report the service identity and process PID; the fallback must never accept a different process on either port.
- [ ] If account service cannot start, BYOK/guest remains available; preserve diagnostic logs and do not silently create a new account/profile.
- [ ] Reproduce both a slow-start and preoccupied-port case in an isolated test environment; no third-party process is killed.
- [ ] Verify local API keys, account sign-in and session history survive an in-place preview upgrade; check Windows Security Protection history if the utility process is blocked.
- [ ] Record Windows version, antivirus/endpoint protection, exact installer SHA256, boot duration and redacted startup diagnostic events. CI smoke is not physical confirmation.

### v1.6.8 Ready Room and workspace visual/audio acceptance (physical device)

- [ ] On the affected laptop, open Home, Interview Kits, Ready Room, Solo, Jobs, Resume Studio, Settings, and Sessions at Windows 100%, 125%, and 150% scaling. Verify sidebar icons never overlap labels; controls remain clickable and text wraps without clipping. Report other overflowing views for #125.
- [ ] In Ready Room, run the real provider test that asks what a hash map does in one sentence. It must return an answer (and not a `code_missing` error); a separate actual coding question must still demand complete code.
- [ ] After an AI error the readiness summary displays Failed and Retry rather than showing misleading indefinite Pending.
- [ ] Run microphone playback separately; then select System Audio for the intended display/Windows output, play spoken meeting audio, and verify a FINAL Deepgram transcript. Do not infer System Audio success from microphone success.
- [ ] Wait through the ten-second system capture and up to five-second finalization window; if system playback fails, preserve redacted diagnostics and note chosen Windows output device/source and whether any audio track was acquired.
- [ ] Confirm Live answer text is still legible and unaffected by management-workspace font sizing. Check Zoom/Teams meeting share-preview privacy manually.
- [ ] Do not uninstall the existing app, delete local AppData, or reset stored BYOK keys/sessions to run these checks.

### v1.6.9 Live transcript and candidate scoring acceptance (physical Windows laptop)

- [ ] On the real Personal Preview, run a benign mock interview with at least three *different* interviewer questions through System Audio. The saved notes must retain three distinct labeled question turns, not concatenate them into one massive paragraph.
- [ ] Verify Live displays an unscored/candidate-audio warning while using interviewer-only System Audio; no synthetic AI hints count as candidate answers.
- [ ] Separately test Microphone with two naturally alternating speakers. Verify a candidate response really appears as candidate speech before any evaluation score is displayed. Unknown or uncertain microphone speaker roles must not silently become a candidate.
- [ ] For a GenAI Kit/JD containing RAG, LangChain, LangGraph, reranker and fine-tuning, verify the STT socket uses context-based keyterms. These are *hints*, never text rewriting; compare transcript against true spoken audio and track actual WER/error.
- [ ] Check session notes, History copy/export, and Live recall after close/restart. Preserve all existing BYOK keys and session files; no uninstall/AppData wipe.
- [ ] Verify the separate known blockers: Ready Room `/api/hint` HTTP 502 (#132) and screen `VISION_UNAVAILABLE` (#130), which remain unfixed by this release.
- [ ] Record Windows version, selected output/headset/source, redacted diagnostics, and package SHA256; CI smoke is not a physical test.
