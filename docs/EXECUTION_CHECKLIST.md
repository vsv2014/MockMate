# MockMate execution checklist

Execution: `2027-01-01-durable-usage-leases`  
Started from: `fbd2907f5a0556fae1ec46773e192c51bc7c6024` (`origin/main`)  
Working branch: `arena/durable-usage-leases`  
Ending commit: branch tip after the final local disposition commit; engineering milestone `94a5d8d821eb6f2b4c64f828f63b221ad3d577ab`
Next session: resume this file and the branch diff; do not restart the repository-wide audit.

## Status rules

Engineering, commercial, distribution, and venture/acceptance rows use **IMPLEMENTED AND VERIFIED**, **ALREADY IMPLEMENTED**, **REJECTED WITH JUSTIFICATION**, or **BLOCKED WITH EXACT REASON**. Research rows use the adoption decisions defined below. `IN PROGRESS` is allowed only while work is active. Evidence must name the exact commit/test or external limitation. No release, outreach, marketplace publication, spending, or external account action is authorized by this checklist.

## Current engineering register

| ID | Requirement | Status / final disposition | Evidence | Commit / PR | Blocker / next action |
|---|---|---|---|---|---|
| ENG-01 | Durable reservation, settlement, refund and crash recovery for managed streaming STT, grants, uploads and LLM metering | IMPLEMENTED AND VERIFIED (local evidence) | Shared executor plus file-store regressions cover streaming, direct grants, LLM consumption/cancellation, upload refunds and independent provider-attempted top-ups. Earlier shared-store real Mongo passed 15/15 and SIGKILL/two-process recovery passed; adapter-specific real-Mongo verification remains to be rerun. | local branch; no PR/push | Hosted Mongo/multi-instance, new adapter Mongo rehearsal and provider-invoice acceptance remain external. |
| ENG-02 | Execution ownership, leases, heartbeats and reconciliation watchdog | IMPLEMENTED AND VERIFIED (local evidence) | Usage leases retain ownership, dispatch, monotonic heartbeat, settlement and bounded reconciliation. Durable STT claims enforce two per-user/256 global slots with Mongo server-time acquire/heartbeat/reconcile, bounded cleanup, paused-owner fencing and singleton-contention coverage. Focused suites passed 4 files/50 tests; real-Mongo integration passed 20/20; independent-process recovery passed 4/4; full backend with real Mongo passed 24 files/191 tests. | local branch; no PR created | Hosted Mongo/multi-instance/load-balancer, mixed-version gateway drain, GitHub authentication for push/PR, and provider/deployment acceptance remain external. The file adapter is single-process. |
| ENG-03 | Cancellation, retries, timeouts, fallback and cleanup | ALREADY IMPLEMENTED (baseline + local regressions) | Existing `managedSttGateway.test.js` 28/28 plus new durable LLM cancellation and upload failure/missing-metadata/top-up regressions passed; prior `docs/EXECUTION_LEDGER_2026-12-22.md` records baseline contract coverage. | local branch | Full cross-runtime/live-provider acceptance remains open. |
| ENG-04 | Session identity, context, memory, retrieval and retention | BLOCKED WITH EXACT REASON | Existing account-scoped persistence and session contracts were not changed in this increment. | baseline | Physical multi-account migration, retention and retrieval acceptance requires real browser/desktop/hosted evidence. |
| ENG-05 | ARCH, canonical contracts, connector gateway and shared transport | ALREADY IMPLEMENTED (baseline) | `npm run verify:architecture`: 279 modules, 9 canonical contracts, 8 owned exceptions; `verify:duplication -- --base origin/main`: 499 files compared, 0 unapproved pairs. | current diff | Open PR #209 contains additional unverified release-candidate changes; not merged here. |
| ENG-06 | Performance instrumentation and cost optimization | BLOCKED WITH EXACT REASON | No new paid benchmark or speculative optimization was run. | N/A | Requires authorized provider keys, representative workload and cost/latency baseline. |
| ENG-07 | Security, privacy, recording consent and native hardening | BLOCKED WITH EXACT REASON | No recording or native package was changed; existing baseline controls remain. | baseline | Physical OS keyring/capture/consent and recording licensing acceptance require real devices/counsel. |
| ENG-08 | Desktop/web/Android/iOS parity | BLOCKED WITH EXACT REASON | No physical-device or signed-package acceptance was claimed. | baseline | Requires signing identities, hosted endpoint and physical Windows/Android/iOS QA. |
| ENG-09 | Managed/BYOK registries, model lifecycle, SDKs and dependencies | ALREADY IMPLEMENTED (baseline) | Existing model lifecycle and dependency fixes are on `fbd2907`; no duplicate registry work added. | baseline | Live-provider smoke and upstream devDependency advisory resolution remain external. |
| ENG-10 | Electron/Vite/FFmpeg and applicable advisories | BLOCKED WITH EXACT REASON | No advisory claim was made from source inspection alone. | baseline | Exact production audit and FFmpeg license/binary acceptance remain required. |
| ENG-11 | Integrated CI, packaging, signing and release readiness | BLOCKED WITH EXACT REASON | Final local root tests, build, architecture, duplication, audits, output and skill checks passed; no exact-head remote CI or signed artifact exists for this branch. | local branch | Push/PR authorization, Node 24 remote CI, signing and physical install/update/rollback gates. |

## Research adoption register

Research decisions use `ALREADY IMPLEMENTED`, `REUSE`, `BENCHMARK`, `IMPLEMENT`, `WATCH`, and `SKIP`. `SKIP` and `ALREADY IMPLEMENTED` are closed research dispositions; `WATCH`, `BENCHMARK`, `IMPLEMENT`, and `REUSE` remain open until their stated evidence gate is satisfied. No candidate code or dependency was added. A targeted name search found no direct candidate integration; that is not proof that no equivalent capability exists. Primary papers/repositories are linked for audit, and no benchmark or production-security claim is made.

| ID | Candidate and primary evidence | Decision | Reason / exact next gate |
|---|---|---|---|
| RES-01 | [SkyCUA](https://arxiv.org/abs/2612.48821), [repository](https://github.com/Accio-org/SkyCUA) — Apache-2.0 | SKIP | Computer-use scope has no verified MockMate integration requirement; no dependency added. |
| RES-02 | [RSI-Galaxy](https://arxiv.org/abs/2612.41368) | WATCH | Harness evolution/SFT requires substantial MCP/training infrastructure; no verified official implementation and license were located. |
| RES-03 | [RSIBench](https://arxiv.org/abs/2612.41450), [repository](https://github.com/AgentExams/RSIBench) — Apache-2.0 | BENCHMARK | A held-out harness benchmark could be evaluated only in an authorized isolated fixture; no benchmark or product dependency was run/added. |
| RES-04 | [FastRSI](https://arxiv.org/abs/2612.45300) | SKIP | Production inference-engine/GPU optimization is outside this increment and the exact repository identity is unresolved; do not confuse the embodied-agent namesake. |
| RES-05 | [Cadence](https://arxiv.org/abs/2612.46053), [repository](https://github.com/woodywff/cadence) — MIT | SKIP | Requires a patched Voyager fork that is not included; no direct reuse or fork was approved. |
| RES-06 | [Engram](https://arxiv.org/abs/2612.41935) | WATCH | Verified shared-memory/cost-accounting paper; repository/license identity remains unresolved, so no code adoption or equivalence claim. |
| RES-07 | [Memory in the Last Place](https://arxiv.org/abs/2612.41406) | WATCH | Bounded-loss memory rule is research evidence only; no verified implementation was located and existing retrieval is not claimed equivalent. |
| RES-08 | [TriggerDSL](https://arxiv.org/abs/2612.45175) | SKIP | The prototype explicitly tests single-host/local recovery, not distributed reliability; no dependency or full-equivalence claim. |
| RES-09 | [AgentBounds](https://arxiv.org/abs/2612.45306) | WATCH | Independent authorization evidence is relevant to review, but no verified repository/license or authorized security benchmark exists; no production-safety claim. |
| RES-10 | [Cross-Carrier Composition Attacks](https://arxiv.org/abs/2612.41397) | WATCH | Security research only; no verified implementation. Require cross-carrier review before adopting third-party skills/MCP components. |
| RES-11 | [Grant Once, Revoke Everywhere](https://arxiv.org/abs/2612.44375), [artifact](https://github.com/kofujimura/tctc-ica2026-artifact) — Apache-2.0 | SKIP | On-chain credential infrastructure is not a current MockMate fit; no production-security claim or adoption. |
| RES-12 | [FlashCodeReview](https://arxiv.org/abs/2612.45092), [repository](https://github.com/RISE-X-Lab/FlashCodeReview) | SKIP | Repository has no published license; no code copied and no benchmark run. |
| RES-13 | [Meta-Rubrics](https://arxiv.org/abs/2612.49083) | WATCH | RL rubric discovery/judging paper; no verified code/license. Existing local rubrics remain authoritative. |
| RES-14 | [OmniRUA](https://arxiv.org/abs/2612.45239), [repository](https://github.com/boss-server-ops/OmniRUA) — Apache-2.0 | SKIP | Robot-use 9B/27B model and GPU/real-robot requirements are outside MockMate's current scope. |
| RES-15 | [Hadar / Orion / Altair planning case studies](https://arxiv.org/abs/2612.48240) | SKIP | Automated-planning research has no verified code release on the abstract and no MockMate planner requirement. |
| RES-16 | [CADFlow_Bench](https://github.com/wangyuchi369/CADFlow_Bench) — MIT | SKIP | Professional CAD benchmark is not a current product fit; no benchmark or dependency was added. |
| RES-17 | [SteMy](https://arxiv.org/abs/2612.45214) | WATCH | Study evidence only; implementation identity/license and MockMate benefit remain unverified. |
| RES-18 | [WeTrain](https://arxiv.org/abs/2612.45090), [repository](https://github.com/isLinXu/WeTrain) — MIT | SKIP | Training control-plane adapters and GPU experiments are outside this increment; no dependency added. |
| RES-19 | [LiveTrainBench](https://arxiv.org/abs/2612.44999) | WATCH | Sandboxed training-supervision benchmark; no verified repository/fixture or authorized benchmark run. |
| RES-20 | [KVInterventions](https://github.com/raeesiarya/KVInterventions) — MIT | SKIP | KV-cache/GPU research has no direct MockMate dependency or product requirement. |
| RES-21 | [3DGameAgentBench](https://arxiv.org/abs/2612.41291), [repository](https://github.com/suyoumo/3DGameAgentBench) — Apache-2.0 | BENCHMARK | Browser-game evaluation could be used only in an isolated authorized benchmark; no run or product dependency was added. |
| RES-22 | [PanoExchange](https://arxiv.org/abs/2612.47118), [repository](https://github.com/sunboy0617/PanoExchange) | SKIP | No repository license was published and trained checkpoints are unavailable; no code adoption. |
| RES-23 | [GNU Gzip formal verification](https://arxiv.org/abs/2612.44904), [repository](https://github.com/tjark/gzip-verified) — GPL-3.0 | SKIP | Formal-verification research is not a dependency candidate; no GPL code was copied or adopted. |
| RES-24 | [Hidden-error autonomy research](https://arxiv.org/abs/2612.45280) | WATCH | Safety research only; exact implementation and license remain unverified, with no autonomy claim. |
| RES-25 | [White-box decision strategies](https://arxiv.org/abs/2612.49047) | WATCH | Research principles only; exact implementation identity/license and MockMate benefit remain unverified. |
| RES-26 | [Aeriscalus BDD generation](https://arxiv.org/abs/2612.46143) | WATCH | Replication caution applies: a tuned single-shot prompt can match the critic, so no headline-only adoption. |
| RES-27 | [BrinAI](https://arxiv.org/abs/2611.38338) | WATCH | Identity, artifact, and replication evidence remain unresolved; no adoption. |
| RES-28 | [METR control assessment](https://metr.org/blog/2026-12-22-anthropic-control-assessment/) | WATCH | Located but not primary-fetched/reproduced in this pass; no claim relies on it. |
| RES-29 | Video-as-Code / Remotion | WATCH | Name is ambiguous and Remotion is source-available rather than permissively open source; exact candidate and license review required. |
| RES-30 | Agentic navigation | WATCH | Exact candidate is unidentified; no repository, license, benchmark, or implementation decision is justified. |

## Commercial and distribution register

| ID | Requirement | Status / final disposition | Evidence / exact blocker |
|---|---|---|---|
| COM-01 | Agensi role kits, solo practice, saved feedback, portable skill and demo | ALREADY IMPLEMENTED (baseline artifacts) | Existing `skills/mockmate-role-interview-kit`, Solo/feedback code and `marketing/agensi-submission.md`; no external submission. |
| COM-02 | ANG Skills packaging, compatibility, publisher terms and Indian payout eligibility | BLOCKED WITH EXACT REASON | Existing distribution registry has prepared artifacts only; publisher terms/payout verification and external submission require authorization. |
| COM-03 | Unstop institutional pilot, onboarding, reporting and organization isolation | BLOCKED WITH EXACT REASON | No institutional implementation or credentials were present in the inspected tree; no external pilot authorized. |
| COM-04 | Reactive Resume import and resume-to-rehearsal interoperability | BLOCKED WITH EXACT REASON | Existing resume-gap/resume draft functionality is not proof of Reactive Resume interoperability; no connector credentials. |
| COM-05 | Apify lawful Actor, MCP compatibility, packaging and unit economics | BLOCKED WITH EXACT REASON | No independently useful Actor or MCP contract was implemented; demand/economics evidence is absent. |
| COM-06 | Agent Skill Exchange publisher eligibility and portable packaging | BLOCKED WITH EXACT REASON | Existing MIT skill packages are reusable, but publisher eligibility/verification is external and unsubmitted. |
| COM-07 | AgentCall consent-based Meet/Zoom/Teams practice transport | BLOCKED WITH EXACT REASON | Read-only review of the AgentCall README/SKILL/API reference, MIT license and privacy policy found a separate hosted meeting transport requiring an account/API key and meeting consent. No code was copied, no signup/key/API call occurred, and the existing LiveKit/Deepgram architecture is preserved. Authorized transport credentials, consent/privacy review, and full dependency/artifact license evaluation remain required. |
| COM-08 | SproutsData optional REST/MCP intelligence provider | BLOCKED WITH EXACT REASON | Read-only review of the official REST/MCP docs and OpenAPI spec found server-side `X-API-Key` auth, live paid calls, and no test keys. The official terms at https://sproutsdata.ai/terms prohibit republishing, selling, sublicensing, copying, or redistributing content. No signup, key, API call, spending, or data redistribution occurred; accuracy/cost benchmarking and data/commercial rights require an authorized provider fixture and terms review. |
| COM-09 | HirePrise lawful competitive intelligence | BLOCKED WITH EXACT REASON | No competitor outreach or unauthorized data collection performed; verified product differentiation evidence is insufficient. |
| COM-10 | Skillfully qualification, revenue sharing, Indian payouts and packaging | BLOCKED WITH EXACT REASON | Marketplace terms, payout eligibility and external verification are unavailable in this session. |
| COM-11 | Techne official creator route only | BLOCKED WITH EXACT REASON | No creator application or retry was attempted; the bounced address must not be retried. |
| COM-12 | Gmail threads, approval-ready replies and authoritative private sales ledger | BLOCKED WITH EXACT REASON | `list_connector_tools(gmail)` returned `disconnected`; the supplied private library ID has no connected library tool in this session. No mail, delivery confirmation, revenue or ledger status was invented. |
| COM-13 | Sellbird isolated 30-qualified-prospect benchmark | BLOCKED WITH EXACT REASON | No isolated benchmark was run; requires synthetic data, pinned trusted source and no credentials/sending/spending. Excluded IIIT Hyderabad network remains excluded. |
| DIST-01 | Common Skills/MCP/API/SDK/hosted contracts, versioning, auth, cancellation, accounting, licensing and installation | BLOCKED WITH EXACT REASON | Existing nine-skill packaging and distribution registry reused; durable accounting contract added for streaming STT. MCP/API/SDK contracts were not duplicated, and hosted/external installation acceptance remains unverified. |
| DIST-02 | Global desktop/mobile/web distribution, release YAML, README, links, signing, checksums and demos | BLOCKED WITH EXACT REASON | Source artifacts exist, but exact-head CI, signed installers, physical devices and publication approval are absent. |
| DIST-03 | Truthful investor/YC materials, subscription/institutional/white-label pricing and economics | BLOCKED WITH EXACT REASON | Existing documents are hypotheses/drafts; founder actuals, counsel and demand evidence are required. No revenue invented. |

## Independent ventures and acceptance

| ID | Requirement | Status / final disposition | Evidence / exact blocker |
|---|---|---|---|
| VENT-01 | Preserve separate daily global research automation and monitor independent opportunities | BLOCKED WITH EXACT REASON | Existing daily automation was not duplicated or modified; no new venture winner is justified without buyer/demand/economics evidence. |
| VENT-02 | Rank up to five independent opportunities and prepare 48-hour/seven-day validation for a justified winner | BLOCKED WITH EXACT REASON | No sufficient verified demand and differentiation evidence yet; choosing a winner would be speculative. |
| ACC-01 | Regression-first fixes, focused and consolidated tests, coherent local commits/PRs within authorization | IMPLEMENTED AND VERIFIED | Red/green durable-lease and stream-cap/dispatch-race tests, real-Mongo clock/contention/bounded-cleanup regressions, paused-owner and SIGKILL process coverage, rolling-upgrade fail-closed coverage, and backend/consolidated suites are recorded. The stream-slot review is committed locally; GitHub push/PR remains blocked by credentials, so no remote or PR claim is made. |
| ACC-02 | No fabricated benchmarks, licensing bypass, physical-device claims or unauthorized external actions | IMPLEMENTED AND VERIFIED | This execution used synthetic/local fixtures only; no push, PR, release, outreach, spending, deployment or marketplace publication was performed. |

## Final local verification (2027-01-01)

- Node 24 backend suite: **18 files / 147 tests passed; 1 file / 15 tests skipped**. Real temporary MongoDB 7.0.14 integration: **15/15 passed**.
- Full root suite: **220 files / 2,084 tests passed; 1 file / 15 tests skipped** (221 files and 2,099 tests total). The Electron updater test also passed independently.
- Local crash/two-instance rehearsal: owner `SIGKILL`, two real backend processes, startup reconciliation and periodic watchdog passed; final counter **30**, with one 30-unit refund and one zero-refund dispatched settlement; both servers exited cleanly on `SIGTERM`.
- `npm run build`: **2,107 modules transformed**. `verify:vite-output`: **249 assets**. Architecture: **277 modules, 9 canonical contracts, 8 owned exceptions**. Duplication: **494 files, 0 unapproved pairs**. Root and backend production audits: **0 vulnerabilities** each. Skills: **9/9 valid**. Public-boundary check passed.
- `npm run doctor` remains blocked by missing `libgtk-3.so.0`; no runnable-Electron, physical-device, signing, hosted-Mongo, provider-invoice, push, PR, release, outreach, or publication claim is made.

## Durable adapter and stream-slot increment verification (2027-01-01)

- Node 24 full root suite without the integration URI: **224 files / 2,105 tests passed; 2 files / 20 tests skipped**. This includes the backend and API suites; the skipped files are the Mongo-only integration suites.
- Node 24 full backend suite with temporary real MongoDB: **24 files / 186 tests passed**, including the real-Mongo integration and independent-process suites.
- Focused gateway/file suite: **35/35 passed**. Real-Mongo integration: **17/17 passed**. Independent-process cap and SIGKILL/reassignment suite: **3/3 passed**.
- Direct backend process: startup reclaimed one expired stream claim, `/health` and `/ready` returned 200, the watchdog reclaimed three newly expired claims, the registry ended empty, and `SIGTERM` drained with exit code 0.
- Architecture: **281 modules, 9 canonical contracts, 8 owned exceptions**. Duplication: **503 files compared with `origin/main`, 0 unapproved pairs**. The shared file-store test fixture removed copied setup without adding an allowance. Public-boundary verification passed with the candidate files included in a temporary Git index; no real index or commit was changed.
- The earlier 223-file/2,098-test and 21-file/159-test results are historical pre-stream-slot checkpoints. Current results are local synthetic/file-store or temporary-MongoDB evidence only; at those checkpoints, no hosted-provider, physical-device, push, PR, deployment, release, or outreach claim was made.

## Completion calculation

The denominator is the actual rows in the registers: **31 non-research rows** (11 engineering + 16 commercial/distribution + 4 venture/acceptance) **+ 30 research rows = 61**. For this progress metric, non-research rows count only for `IMPLEMENTED AND VERIFIED`, `ALREADY IMPLEMENTED`, or `REJECTED WITH JUSTIFICATION`; research rows count for `ALREADY IMPLEMENTED` or `SKIP`. `IN PROGRESS`, `BLOCKED WITH EXACT REASON`, `WATCH`, `BENCHMARK`, `IMPLEMENT`, and `REUSE` remain open.

Current register calculation: **21 closed / 61 total = 34.4%** (8 non-research closures + 13 research skips; 40 open). This is a checklist progress measure, not a release-readiness or overall task-completion claim. The branch tip is the final local disposition commit; no remote or release disposition is implied.
