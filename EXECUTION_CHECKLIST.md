# MockMate Execution Checklist (persistent ledger)

The living ledger for MockMate engineering requirements. Update it **in the
same commit** as the change it describes (see `AGENTS.md` → "Execution
ledger"). Deterministic enforcement: `npm run verify:execution-ledger`
(also a unit test in CI). Historical detail is **not** regenerated here — see
`docs/EXECUTION_LEDGER_2026-12-22.md` (rows FIX-1…RADAR) and
`docs/evidence/VALIDATION_STATUS.md`.

Status legend: `Verified` (commit/PR + named evidence required) ·
`Implemented` (code in place, verification incomplete or partially external) ·
`Blocked — external` (named credential/device/legal/account dependency) ·
`By-design not wired` · `Advisory only` · `Rejected`.

Engineering basis: publicly documented, independent practices only —
deterministic CI gates before merge, per-PR preview deployments,
small coherent commits, and measurable quality/latency/cost evidence before
scaling AI spend. No proprietary employer code or confidential information.

## Requirements

| ID | Requirement | Status | Evidence | Blocker / next action |
| --- | --- | --- | --- | --- |
| CONN-NATIVE | Native GitHub / Google Drive / Google Calendar OAuth through the canonical connector gateway | Verified | `55ee9a0` Track B gateway; `electron/connector-gateway.test.js` (77 tests) green in exact-head CI | — |
| CONN-COMPOSIO | Google Drive import via Composio as a regular supported connector (server-side key, read-only allowlisted tools, gateway lifecycle) | Implemented | `351dff1` + `f030cdb` + `9ec05b3` + hosted-identity/resilience follow-up; `tests/connector-composio-flow.test.js` end-to-end fixture; `electron/connector-owner.test.js`; adapter arg-casing retry tests | Dedicated Composio project + Google account; account owner sets backend env per `docs/COMPOSIO_SETUP.md`, then runs `npm run check:composio` |
| CONN-ACTIVEPIECES | Activepieces workflow automation | By-design not wired | Mentioned in `src/ConnectedSources.jsx` copy only; no adapter exists, by recorded decision | Revisit only via a new proposal with its own consent/scoping review |
| ARCH | Sources & ARCH reviewed imports + professional evidence graph (verbatim quotes, no invented claims) | Verified | `81d046f` milestone; `src/lib/archProfessional.test.js` and reviewed-flow fixtures in suite | — |
| DUO-ROOM | Duo/Room as the practice meeting experience | Verified | Wired since integration `a56ab6d` (#119); `src/Duo.jsx` + `src/Room.jsx` in `src/App.jsx`; privacy/report tests in suite | — |
| ACCT-METER | Durable accounting: caps, atomic STT leases, no double-refund | Verified | `b791e2c` (FIX-3 STT margin settlement, see `docs/EXECUTION_LEDGER_2026-12-22.md`); meter/transcribe tests in suite | — |
| SESSION-ISO | Session/account isolation for scoped storage and documents | Verified | `dd64452` account-scope restore + ARCH-3.3 ledger row; `src/lib/accountScope.js` used by docs/jobs/career stores; docs tests green | Physical multi-account switching QA remains release evidence, not a code blocker |
| CANCEL | Single-owner cancellation/deadlines (gateway sync, recording, API streams) | Verified | `b791e2c` (FIX-4 purge/close abort) + ARCH-3.2 ledger row; abort cases in `electron/connector-gateway.test.js` | — |
| PERMS | Scoped read-only connector permissions (native scopes + Composio tool allowlist) | Verified | Native `drive.readonly` / `calendar.events.readonly` scopes in gateway; Composio allowlist in `backend/src/composioDrive.js` (`351dff1`) | Composio auth-config scopes are owner-configured in their dashboard (setup doc) |
| REVOKE | Credential revocation lifecycle: disconnect, purge, upstream revoke, abort in-flight | Verified | Gateway `removeAccount`/`purgeOwner` tests; Composio revoke branch `351dff1` with owner-scoped server route | — |
| CONTRACTS | Shared contracts have one canonical owner; no duplicated declarations | Verified | `verify:architecture` (282 modules, 9 contracts) and `verify:duplication` (0 pairs) pass on exact head `792b5c4` | — |
| PARITY | Desktop/mobile parity through `shared/`; differences explicit | Implemented | Mobile intentionally has no Sources/connectors surface (no connector code under `mobile/src`); shared transport/contracts verified by architecture checks | Recorded intentional difference; revisit only with product decision |
| PRACTICE-HINGLISH | Hinglish language, shared HR starters and Solo score progress | Implemented | PR #211: `src/lib/hinglish.test.js`, `src/lib/scoreProgress.test.js`, `src/Solo.retry.test.js`; `shared/commonQuestions.js` and `shared/scoreProgress.js` consumed by desktop/mobile; hosted web auth keeps main’s origin validation | Real Deepgram code-switching audio, mobile scored session and native device acceptance remain open; source v1.8.0 is not a public release |
| LIFECYCLE | Weekly provider/model lifecycle + SDK freshness audit (warnings only, never auto-upgrade) | Implemented | `14801be` schedule + `5a06dbf` SDK drift + `dbc5597` routing fixture; `scripts/audit-model-lifecycle.test.js`; native Anthropic SDK transport (`api/_lib/anthropicAdapter.js`, `@anthropic-ai/sdk` 1.25) behind the `core.js` provider abstraction with prompt-cache breakpoints; balanced Live answers lead with the strong tier (`automaticHintProvider`) instead of free/fast tiers, with raised explanation token budgets; long free-tier sessions survive via client budget-saver step-down (fast+concise), history diet, and one frugal server retry on rate/quota exhaustion (`frugalOnce`, never for pinned/managed); cache-stable prompt layout (stable system block cached, per-question blocks after it) in both hint transports; measured-TTFT route latency (probe + live EMA) tie-breaks automatic pickers; proactive rate-limit header tracking (`parseRateLimitRemaining`, fetch-seam capture in `core.js`) routes around header-exhausted families before predictable 429s, with headroom surfaced on usage events into the Live budget gauge/saver; managed-vs-BYOK decision + guardrails recorded in `docs/MANAGED_VS_BYOK.md` (BYOK default, managed prepaid-only, no pooled free keys), loopback Host guard on the local API | Weekly schedule activates when PR #210 merges to `main` |
| LANDING | Public landing page highlights features and not-yet-working gaps honestly | Implemented | `792b5c4` landing update; exact-head CI + Vercel preview green | Production page updates on merge of PR #210 (Vercel prod tracks `main`) |
| RECORDING | Local session recording + MP4 export | Blocked — external | In source with passing store/controller tests; not in published v1.7.0 installer | FFmpeg license determination, physical Windows capture QA, code signing (ledger FEAT-REC) |
| RELEASE-WIN | Published Windows installer beyond v1.7.0 unsigned preview | Blocked — external | v1.7.0 published 2026-12-03; v1.7.1 native is a test candidate only | Authenticode certificate + physical install/update/rollback QA |
| RELEASE-MOBILE | Published Android/iOS builds | Blocked — external | Offline Expo exports + `mobile:verify` green (ledger DIST-AND/DIST-IOS) | EAS project link, Android keystore, Apple Developer identity — supplied via secret stores, never chat |
| PRIV-FREE-ROUTE | No interview content may reach an OpenRouter endpoint that stores or trains on it | Verified | `0daf1fc`; `api/_lib/core.js` `openRouterDataPolicy` / `withOpenRouterDataPolicy` applied at all five request sites (readiness probe, `completeJSON`, `streamText`, `visionComplete`, vision text-repair), transport-detected so `LLM_BASE_URL`/`VISION_BASE_URL` overrides are covered; `api/_lib/openRouterPolicy.test.js` (7 cases) + pilot check `openrouter-free-route-data-policy`. Fail-closed: no compliant endpoint \u2192 existing fallback/typed error, never a relaxed policy or a free\u2192paid swap | `zdr:true` intentionally not sent (endpoint-level filter, free-tier coverage unverified). Account-wide privacy setting exists server-side but is per-account and unverifiable from the client |
| CLAIM-ACCURACY | Free-tier and pricing copy shown to users must match current official provider facts | Verified | `ab695be`; `src/cost.js` Gemini 3.6/3.8 Flash row \u2192 $1.50/$7.50 (2027-01-01 step), `src/ApiKeys.jsx` Cerebras line \u2192 $5/30-day trial credit, not a standing free tier; `src/cost.test.js` (row + well-formedness guard), `src/ApiKeys.render.test.js` (copy), pilot checks `gemini-price-step` + `cerebras-free-claim` | Weekly lifecycle audit (`LIFECYCLE`) should re-verify pricing rows, not only model availability |
| CTX-CACHE-PREFIX | The session-stable part of the candidate context must not be invalidated by per-turn retrieval | Verified | `701b41e`; `api/_lib/interview.js` `packCandidateContext` order identity \u2192 resume \u2192 JD \u2192 retrieved docs in both branches; `api/_lib/interview.test.js` byte-identical stable-head + no-loss assertions; pilot Arm A bytes unchanged (mean 1,213 est tokens) | Provider-side cache-hit ratio and Groq cached-token exemption are unmeasured: no cost/throughput claim is made from this |
| SKIP-COVERAGE | Meeting mechanics must never consume a paid generation, and real questions must never be dropped as mechanics | Verified | `b9ecfe3`; `shared/interviewClassify.js` `classify_v4_logistics_wrapped` (chunk-composed, fully anchored); `shared/interviewClassify.test.js` (59 cases, 10 new positives + 5 new negatives); `evals/pilot` skip detection 28/28 with a CI floor in `evals/pilot/pilot.test.mjs` | Live-model `[SKIP]` contract stays the second line of defence; recall on unseen phrasings is unmeasured |
| MANAGED-LIVE | Live-provider compatibility (hosted auth, Managed AI/STT, connectors with real credentials) | Blocked — external | Contract/fixture tests only by design; see `docs/MANAGED_E2E_VERIFICATION.md` exit codes | Dedicated provider credentials + Mongo in a non-sandbox environment |

| PARTNER-AGENSI | Portable role-kit and rehearsal skill pilot | Blocked — external | Existing role kit and feedback; package regression and independent local manual ZIP install; see docs/PARTNER_ACCEPTANCE.md | Authorized independent agent and participant pilot, consent and acceptance |
| PARTNER-ANG | ANG Skills compatibility and publication | Blocked — external | Canonical manifest/package and local install checks | Authorized publisher account, real platform install, eligibility/payout and marketplace moderation |
| PARTNER-RESUME | Reactive Resume interoperability and mobile import | Implemented | Shared parser, desktop/mobile preview-confirm tests, omission of hidden/private fields | Authorized interoperability/fidelity acceptance, physical mobile QA; no external sync/export claims |
| PARTNER-AGENTCALL | Duo/Room voice, transcription and feedback pilot | Implemented | Unrouted consent- and owner-scoped server contracts; voice/lifecycle and feedback fixture tests | Durable reservation/reconciliation and revocation, trusted route/UI integration, approved provider access/spend/retention and physical meeting QA |
| PARTNER-SPROUTS | Managed optional Jobs intelligence | Implemented | Shared aggregate contract, authenticated hosted-only route, Jobs pilot and synthetic accounting fixtures; disabled by default | Approved data rights and schema, durable entitlement/ledger/reconciliation, approved provider access/spend and hosted acceptance |
| PARTNER-UNSTOP | Institutional practice cohorts and reporting | Implemented | Unrouted tenant-scoped in-memory pilot and synthetic demo, small-cohort privacy and learner consent/erasure tests | Durable account-aware storage, authenticated routes/UI, trusted grade and role revocation, privacy review and institutional approval |
| PARTNER-APIFY | Public-role Actor and MCP distribution | Blocked — external | Staged local INPUT/OUTPUT and default dataset schema tests; narrow file boundary | Authorized hosted container build, MCP installation/readback, rights/economics and marketplace acceptance |
| PARTNER-ASE | Agent Skill Exchange installation/listing | Blocked — external | Nine canonical skill packages independently extracted and byte-verified in local disposable directory | Authorized external agent install/execute/remove and publisher listing approval |
| PARTNER-HIREPRISE | HackCulture/HirePrise commercial-scope validation | Blocked — external | Public research only, no asserted relationship | Authorized counterpart and confirmed scope, consent and contractual approval |

## Implemented but not used

| Item | Where | Disposition |
| --- | --- | --- |
| Composio compatibility spike (`preview.mjs`, `readPolicy.mjs`) | `spikes/composio-compat/` | Superseded by the real adapter in `351dff1`; kept as offline reference with its own tests; zero runtime imports (grep-verified this audit) |
| gstack tooling | `tools/gstack/` | Advisory only, development-only per `AGENTS.md`; zero runtime imports |
| Intent-revision experiment | `tools/intent-revision/` | WATCH / dev-only per ledger RADAR row; synthetic evidence only, not production |
| `suggestedAlternative` lifecycle hints | `shared/modelRegistry.js` | Advisory only by contract (registry header); zero runtime consumers — automatic routing never uses them |
| Activepieces | UI copy in `src/ConnectedSources.jsx` | Not implemented; copy exists only to state non-enablement |
| Local recording feature code | `electron/recording-*.cjs` | Implemented in source, intentionally absent from the published installer pending RECORDING blockers |
| Eval harnesses | `evals/` | Development evidence tooling (benchmarks/replays), not runtime code — by design |
| AI competitiveness pilot | `evals/pilot/` | Development evidence tooling added by `docs/AI_COMPETITIVE_ASSESSMENT_2027-01-01.md`: imports production routing/packing/gate functions read-only, zero runtime imports, offline by default (`provider calls: 0`), generated `out/` artifacts git-ignored; live arms A–H remain `not_run` without authorized keys |

| AgentCall vendor adapters and pilot lifecycle | backend/src/partners/agentCall*.js | Dev-only, unrouted until durable entitlement/settlement, revocation, consent interface and approved live-provider acceptance |
| Institutional pilot | backend/src/institutionalPilot.js, scripts/institutional-pilot-demo.mjs | Dev-only synthetic fixture; unrouted until authenticated durable tenant storage and institutional approval |
| Managed Sprouts Jobs pilot | backend/src/routes/sproutsJobs.js, backend/src/partners/sproutsJobsService.js, src/SproutsJobsPilot.jsx | Route and UI wired; fail-closed without real durable entitlement and accounting, not a production provider connector |

## Genuine external blockers

- **Composio live trial (CONN-COMPOSIO):** account owner creates the Composio
  project + read-only Drive auth config and sets backend env vars; then the
  desktop Connect flow can be verified with a dedicated Google account.
- **Live-provider credentials (MANAGED-LIVE):** dedicated keys + MongoDB in a
  real deployment; runbook `docs/MANAGED_E2E_VERIFICATION.md`.
- **Recording/release gates (RECORDING, RELEASE-WIN):** FFmpeg license
  determination, Authenticode certificate, physical-device QA.
- **Mobile release identity (RELEASE-MOBILE):** EAS project, Android keystore,
  Apple Developer enrollment — via secret stores only.

- **Partner opportunities:** per-partner blockers, consent/rights/accounting requirements and independent acceptance runbook in docs/PARTNER_ACCEPTANCE.md; no hosted, provider, physical, publication, marketplace or commercial acceptance inferred from local fixtures.

## Deterministic checks

| Check | Command | Enforces |
| --- | --- | --- |
| Ledger integrity | `npm run verify:execution-ledger` | This file: sections, statuses, evidence, blockers |
| Unit/contract/fixture suite | `npm test` | Behavior regressions incl. connector/meter/session/cancellation contracts |
| Build | `npm run build` | Bundlable renderer |
| Architecture boundaries | `npm run verify:architecture` | Canonical owners, no duplicated contracts |
| Duplication budget | `npm run verify:duplication -- --base origin/main` | No unapproved copied blocks |
| Platform pins | `npm run verify:platform` | Electron/builder/updater version contract |
| Public boundary | `npm run verify:public-boundary` | No secrets/leaked inputs in public artifacts |
| Composio SDK compatibility | `npm run verify:composio-sdk` | Pinned SDK imports under Node + Electron-node (desktop CI) |
| Composio local readiness | `npm run check:composio` | Server env present (local only; exit 2 = not configured) |
| Exact-head PR CI | `verify`, `verify-desktop`, `windows-tests`, Vercel preview | Everything above on the candidate commit |

Last updated: partner-opportunity integration atop main after PR #212 (see branch git log for the latest commit).
