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
| CONTRACTS | Shared contracts have one canonical owner; no duplicated declarations | Verified | `verify:architecture` (322 modules, 9 contracts) and `verify:duplication` (0 pairs) pass on exact head `792b5c4`; `shared/contracts/nextFocus.js` added as the tenth canonical contract in this branch | — |
| PARITY | Desktop/mobile parity through `shared/`; differences explicit | Implemented | Mobile intentionally has no Sources/connectors surface (no connector code under `mobile/src`); shared transport/contracts verified by architecture checks; **interviewer-turn parity now uses the shared `shared/contracts/nextFocus.js` contract** — desktop Solo and mobile had drifted (mobile sent only `focus: objective`, desktop sent focus + follow-up depth + challenge mode + interview type + voice style), so the interviewer behaved differently on the same account | Recorded intentional difference (Sources/connectors surface) stands; revisit only with product decision |
| CLASSIFY | Deterministic interview turn classification is consistent and does not mis-route topics | Verified | `5ad7e65` + `shared/interviewClassify.regressions.test.js` (77 cases) pins three confirmed defects: coding-transform overmatch hijacking non-coding parents, mid-thread requirement changes degrading to `general`, and one interrogative shape routing three ways. Classifier version `classify_v4_concept_taxonomy` | — |
| BENCHMARK | Competitive benchmark covers all MockMate workflows with dev/held-out separation, including the shipped multilingual surface | Verified | `131082d` + `evals/benchmark/` — 259 scenarios (155 dev + 104 held-out) across 16 workflows and 14 capabilities; `benchmarkSplit.test.js` enforces disjoint ids, distinct domains, distinct roles, distinct failure modes and full coverage; deterministic grader needs no provider key. Multilingual coverage is now case-level: a scenario declares `requestedLanguage` and the grader detects **Hinglish** as its own romanised register, not as English and not as Devanagari Hindi | Live real-model tier needs a provider key (see external blockers); head-to-head vs competitors still unrun |
| VOICE | Native bidirectional voice evaluated against the current STT→text→TTS pipeline, with only independently justified changes made | Verified | `4c4565f`; `docs/NATIVE_VOICE_DECISION.md` records the decision (keep the pipeline) and the four conditions that would reopen it. Primary sources read 2027-01-01: Vertex `gemini-live-2.5-flash-native-audio` retired 2026-12-13; Gemini API `gemini-2.5-flash-native-audio-preview-12-2025` shuts down 2027-03-31; **`gemini-3.8-live` is GA today**, so this is a design choice, not a capability gap. The one justified code change: the registry had **no** Live-family entries at all, so the next native-audio attempt could have pinned a retired ID — dead/GA native-audio and TTS IDs added as dated defensive entries, with `shared/modelLifecyclePolicy.test.js` proving neither `-live` nor `-tts` can leak into chat routing on the curated or discovery path | A measured adoption claim still needs consented audio: ≥30 labelled questions across ≥4 recordings per `evals/voice/README.md` |
| GATEWAY-PRIVACY | A request carrying a résumé/transcript must not reach a data-collecting provider through our gateway | Verified | `2b8e2a7`; OpenRouter's `provider.data_collection` defaults to `"allow"`, so every gateway request now merges `{data_collection:"deny", zdr:true}` from `shared/policy/providerPrivacy.js` in both `completeJSON` and `streamText`; direct-provider requests are exempt because OpenAI rejects unknown top-level params. `shared/policy/providerPrivacy.test.js` (8 cases) + three wire-level cases in `api/_lib/providerTest.test.js` assert the outgoing body. Narrowed, not guaranteed — the user copy says so | No downstream provider can be verified from here; re-check wording when OpenRouter changes its docs |
| PRICING | User-facing provider pricing, free-tier and privacy claims match official sources at the date shown | Verified | `2b8e2a7`; `src/cost.js` charged the pre-2027 Gemini Flash intro rate ($0.75/$3.75); Google's standard paid tier moved to $1.50/$7.50 on 2027-01-01, so the session gauge understated by 2x — fixed with a dated guard in `src/cost.test.js`. `src/ApiKeys.jsx` no longer claims a standing Cerebras free tier (it is a $5, 30-day, payment-method trial) and the dangling "Gemini privacy note" reference became an explicit per-provider data-use disclosure | Rates move often; the cost test pins the value, not the schedule |
| PACKAGING | Reproducible hosted backend packaging with separated liveness/readiness | Implemented | `fa244fd`; `backend/Dockerfile` (pinned Node 24.21.0, both lockfiles, three runtime trees, non-root user), `.dockerignore`, `railway.toml` switched to the Dockerfile builder; `/livez` (liveness, datastore-independent), `/health` (process+store) and `/ready` separated in `backend/src/health.js`; `backend/src/health.test.js` + `backend/src/packaging.test.js` + `npm run verify:backend-packaging` (in CI) | An actual image build and a live deploy need a Docker daemon and a Railway account — external |
| PRACTICE-HINGLISH | Hinglish language, shared HR starters and Solo score progress | Implemented | PR #211: `src/lib/hinglish.test.js`, `src/lib/scoreProgress.test.js`, `src/Solo.retry.test.js`; `shared/commonQuestions.js` and `shared/scoreProgress.js` consumed by desktop/mobile; hosted web auth keeps main’s origin validation | Real Deepgram code-switching audio, mobile scored session and native device acceptance remain open; source v1.8.0 is not a public release |
| LIFECYCLE | Weekly provider/model lifecycle + SDK freshness audit (warnings only, never auto-upgrade) | Implemented | `14801be` schedule + `5a06dbf` SDK drift + `dbc5597` routing fixture; `scripts/audit-model-lifecycle.test.js`; native Anthropic SDK transport (`api/_lib/anthropicAdapter.js`, `@anthropic-ai/sdk` 1.25) behind the `core.js` provider abstraction with prompt-cache breakpoints; balanced Live answers lead with the strong tier (`automaticHintProvider`) instead of free/fast tiers, with raised explanation token budgets; long free-tier sessions survive via client budget-saver step-down (fast+concise), history diet, and one frugal server retry on rate/quota exhaustion (`frugalOnce`, never for pinned/managed); cache-stable prompt layout (stable system block cached, per-question blocks after it) in both hint transports; measured-TTFT route latency (probe + live EMA) tie-breaks automatic pickers; proactive rate-limit header tracking (`parseRateLimitRemaining`, fetch-seam capture in `core.js`) routes around header-exhausted families before predictable 429s, with headroom surfaced on usage events into the Live budget gauge/saver; managed-vs-BYOK decision + guardrails recorded in `docs/MANAGED_VS_BYOK.md` (BYOK default, managed prepaid-only, no pooled free keys), loopback Host guard on the local API | Weekly schedule activates when PR #210 merges to `main` |
| LANDING | Public landing page highlights features and not-yet-working gaps honestly | Implemented | `792b5c4` landing update; exact-head CI + Vercel preview green | Production page updates on merge of PR #210 (Vercel prod tracks `main`) |
| RECORDING | Local session recording + MP4 export | Blocked — external | In source with passing store/controller tests; not in published v1.7.0 installer | FFmpeg license determination, physical Windows capture QA, code signing (ledger FEAT-REC) |
| RELEASE-WIN | Published Windows installer beyond v1.7.0 unsigned preview | Blocked — external | v1.7.0 published 2026-12-03; v1.7.1 native is a test candidate only | Authenticode certificate + physical install/update/rollback QA |
| RELEASE-MOBILE | Published Android/iOS builds | Blocked — external | Offline Expo exports + `mobile:verify` green (ledger DIST-AND/DIST-IOS) | EAS project link, Android keystore, Apple Developer identity — supplied via secret stores, never chat |
| ROUTER-METRICS | Any routing claim must be falsifiable against a static best-single baseline, not asserted from design | Verified | `5a9ae0a`, `ed22d74`; `evals/router/metrics.js` (Gain@BestSingle / Gap@Oracle / CostSave with a seeded paired bootstrap CI) + `evals/router/metrics.test.js` (18 cases, written red-first before the module) + `evals/router/fromPilot.js` adapter with `assertNoFabricatedNumbers`; `npm run evals:router` renders the table from a pilot artifact. §7 P2-3 asked for these in `evals/models/benchmark.mjs`; they live in a pure module so any harness can import them, and the numbers themselves remain offline cost only | Metrics exist; the router is still UNPROVEN on quality. Quality requires a live arm run (authorized keys + a fixed judge + position-swapping) \u2014 `evals/pilot/run.mjs --live` reports not_run |
| MECH-FLOOR | Meeting mechanics must never consume a paid generation, and a real question must never be skipped as mechanics | Verified | `5951d85`; `evals/mechanics/logisticsFloor.test.js` (5 cases: zero over-skip on 12 look-alikes, a mutation check proving that floor has teeth, the four positives main already catches, a misses ratchet) over `evals/mechanics/phrasings.js` (15 positives + 12 look-alikes); `node evals/mechanics/recall.mjs` prints coverage \u2014 4/15 at `d20b192` | Recall is the open half: three PRs (#214, #220, #221) fix overlapping subsets, so the floors are deliberately neutral and pass on all four versions. Phrasings are synthetic; Gate 0 still has no consented audio |
| CTX-CACHE-PREFIX | The session-stable part of the candidate context must not be invalidated by per-turn retrieval | Verified | #221 (`701b41e`); `api/_lib/interview.js` `packCandidateContext` order identity \u2192 resume \u2192 JD \u2192 retrieved docs in both branches; `api/_lib/interview.test.js` byte-identical stable-head + no-loss assertions; pilot Arm A bytes unchanged (mean 1,213 est tokens) | Provider-side cache-hit ratio and Groq cached-token exemption are unmeasured: no cost/throughput claim is made from this |
| SKIP-COVERAGE | Meeting mechanics must never consume a paid generation, and real questions must never be dropped as mechanics | Verified | #221 (`b9ecfe3`); `shared/interviewClassify.js` `classify_v5_wrapped_logistics` (chunk-composed, fully anchored; layered on #217's `classify_v4_concept_taxonomy`): hesitation prefixes, politeness tails, mute/mic states; `shared/interviewClassify.test.js` (+10 positives, +5 negatives) and #217's `shared/interviewClassify.regressions.test.js` both green; `evals/pilot` skip detection 26/28 \u2192 28/28 with a CI floor in `evals/pilot/pilot.test.mjs` | Live-model `[SKIP]` contract stays the second line of defence; recall on unseen phrasings is unmeasured |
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
| PRICING-CATALOG | One catalog for plans, regional prices, bounded allowances and the entitlement matrix | Implemented | `shared/commercial/catalog.js` + `catalog.test.js` (24 tests: price ladder, no unlimited tier, margin guardrail, free MIT skills ungated, legacy `max`→`pro`); `backend/src/plans.js` derives `PLAN_LIMITS` from it (`plans.test.js`) | Prices are proposals — merchant account, provider price IDs, reviewed terms and owner approval before any live checkout |
| ENTITLEMENTS-API | Server-described entitlements instead of scattered UI booleans | Implemented | `GET /commercial/catalog` (anonymous, no price IDs/secrets) and `GET /commercial/entitlements` (authenticated effective plan) in `backend/src/routes/commercial.js`; `routes/pricingCatalog.http.test.js` (7 HTTP tests); `docs/ENTITLEMENTS.md` is asserted against the catalog by `shared/commercial/entitlementsDoc.test.js` | Website/renderer copy is still partly static; the enforcement column labels `client`/`none` gates honestly |
| CHECKOUT-SERVER-PRICE | Server-owned checkout amount and price ID; webhook grants the plan actually paid for | Implemented | `backend/src/checkoutPlans.js` + 11 tests (explicit env keys, legacy fallback limited to pro/INR/month, 503 on unconfigured price, client-supplied amount ignored, reverse price→plan lookup); `routes/billing.js` and `routes/razorpay.js` resolve per plan and no longer hardcode `pro` | No provider sandbox transaction was executed here; needs merchant credentials for the end-to-end purchase run |
| UNIT-ECONOMICS | Cost calculator for 1/100/1,000 customers across light/typical/heavy usage | Implemented | `scripts/unit-economics.mjs` (`npm run economics`) + `unit-economics.test.js` (16 tests): refuses partial pricing files, always bills a fixed infra baseline (no free-tier assumption), asserts positive contribution at full allowance consumption | Uses reference provider costs, not measured invoices; supply `--pricing <file>` before any spending decision |
| RELEASE-METADATA | One source for version, installer, checksum and platform availability; derived files generated, never hand-edited | Implemented | `release-metadata.json` + `scripts/release-metadata.mjs` (`release:check` / `release:write` / `--set-version` / `--set-published`); 34 tests in `scripts/release-metadata.test.js` (incl. CRLF round-trip, preview-counts-as-published, audit); README `product-release`/`release-status` blocks, `public/download.html` JS constants, `public/product-release.json`, `docs/DISTRIBUTION_REGISTRY.md` and the desktop/mobile manifests all generated; gate wired into `npm run verify`, desktop CI and the release provenance job | Publishing the GitHub release, uploading the installer and signed/physical acceptance stay manual/CI by design |

## Implemented but not used

| Item | Where | Disposition |
| --- | --- | --- |
| Composio compatibility spike (`preview.mjs`, `readPolicy.mjs`) | `spikes/composio-compat/` | Superseded by the real adapter in `351dff1`; kept as offline reference with its own tests; zero runtime imports (grep-verified this audit) |
| gstack tooling | `tools/gstack/` | Advisory only, development-only per `AGENTS.md`; zero runtime imports |
| Intent-revision experiment | `tools/intent-revision/` | WATCH / dev-only per ledger RADAR row; synthetic evidence only, not production |
| `suggestedAlternative` lifecycle hints | `shared/modelRegistry.js` | Advisory only by contract (registry header); zero runtime consumers — automatic routing never uses them |
| Activepieces | UI copy in `src/ConnectedSources.jsx` | Not implemented; copy exists only to state non-enablement |
| Local recording feature code | `electron/recording-*.cjs` | Implemented in source, intentionally absent from the published installer pending RECORDING blockers |
| Eval harnesses | `evals/` | Development evidence tooling (benchmarks/replays/pilot/router/mechanics), not runtime code — by design. `evals/router/` and `evals/mechanics/` are offline measurement tools added after the 2027-01-01 assessment; both run in `npm test` and neither is reached by any product flow |
| AI competitiveness pilot | `evals/pilot/` | Development evidence tooling added by `docs/AI_COMPETITIVE_ASSESSMENT_2027-01-01.md`: imports production routing/packing/gate functions read-only, zero runtime imports, offline by default (`provider calls: 0`), generated `out/` artifacts git-ignored; live arms A–H remain `not_run` without authorized keys |

| AgentCall vendor adapters and pilot lifecycle | backend/src/partners/agentCall*.js | Dev-only, unrouted until durable entitlement/settlement, revocation, consent interface and approved live-provider acceptance |
| Institutional pilot | backend/src/institutionalPilot.js, scripts/institutional-pilot-demo.mjs | Dev-only synthetic fixture; unrouted until authenticated durable tenant storage and institutional approval |
| Managed Sprouts Jobs pilot | backend/src/routes/sproutsJobs.js, backend/src/partners/sproutsJobsService.js, src/SproutsJobsPilot.jsx | Route and UI wired; fail-closed without real durable entitlement and accounting, not a production provider connector |
| `GET /commercial/catalog` | backend/src/routes/commercial.js | Live and tested but no first-party consumer yet: `public/pricing.html` and the renderer still carry static copy. Next action is to fetch it at build time or render from it, so a price change needs one edit rather than three |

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
- **Real-model benchmark tier (BENCHMARK):** a provider key the developer
  already pays for (any free tier — Groq, Google AI Studio, OpenRouter free
  models, Cerebras). The deterministic tier needs no key; the live tier
  refuses to run without `MOCKMATE_RUN_BENCHMARK_LIVE=1` **and**
  `MOCKMATE_BENCHMARK_MAX_REQUESTS`.
- **Head-to-head competitor benchmark (BENCHMARK tier 3):** trial accounts for
  Solidroad / Hyperbound / InterviewFlowAI. No comparison has been run, so
  **no competitive quality claim may be made**. Plan in
  `docs/COMPETITIVE_BENCHMARK.md`.
- **Hosted deployment verification (PACKAGING):** a Docker daemon to build the
  image, and a Railway account to deploy it. The repository proves the
  packaging *contract*; it does not prove a running service. Runbook in
  `docs/DEPLOY_ROLLBACK.md`.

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
| Backend packaging contract | `npm run verify:backend-packaging` | Dockerfile, `.dockerignore` and `railway.toml` agree with the backend code; liveness stays independent of the datastore |
| Competitive benchmark (deterministic) | `npx vitest run evals/benchmark/` | Dev/held-out separation, workflow and capability coverage, grader behaviour, runner spend gates |
| Benchmark plan (no provider calls) | `npm run eval:benchmark` | Prints the scenario/capability plan and the exact live commands; sends nothing |
| Exact-head PR CI | `verify`, `verify-desktop`, `windows-tests`, Vercel preview | Everything above on the candidate commit |

Last updated: 2027-01-01, reconciled onto main after PRs #212, #213 and #216 merged (see branch git log for the latest commit).
