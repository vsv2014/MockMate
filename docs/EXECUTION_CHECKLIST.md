# MockMate execution checklist

Execution: `2027-01-01-durable-usage-leases`  
Started from: `fbd2907f5a0556fae1ec46773e192c51bc7c6024` (`origin/main`)  
Working branch: `arena/durable-usage-leases`  
Ending commit: pending local integration commit  
Next session: resume this file and the branch diff; do not restart the repository-wide audit.

## Status rules

Final dispositions are limited to **IMPLEMENTED AND VERIFIED**, **ALREADY IMPLEMENTED**, **REJECTED WITH JUSTIFICATION**, and **BLOCKED WITH EXACT REASON**. `IN PROGRESS` is allowed only while work is active. Evidence must name the exact commit/test or external limitation. No release, outreach, marketplace publication, spending, or external account action is authorized by this checklist.

## Current engineering register

| ID | Requirement | Status / final disposition | Evidence | Commit / PR | Blocker / next action |
|---|---|---|---|---|---|
| ENG-01 | Durable reservation, settlement, refund and crash recovery for managed streaming STT | IN PROGRESS | Red-before-green: `usageLeases.test.js` initially failed because durable methods were absent. Green file-store tests cover persistence, idempotent reservation, ownership, restart + concurrent reconciliation, exactly-once refund and dispatched-work conservation. Gateway tests cover durable dispatch and expiry before provider spend. | local branch; no PR/push | Real Mongo multi-instance and provider-invoice acceptance; migrate other metering adapters. |
| ENG-02 | Execution ownership, leases and reconciliation watchdog | IN PROGRESS | `reserveUsageLease`, `markUsageLeaseDispatched`, `heartbeatUsageLease`, `requestUsageLeaseSettlement`, `settleUsageLease`, `reconcileUsageLeases`; backend startup pass + `USAGE_LEASE_RECONCILE_MS` watchdog. | local branch | Process-local active-stream cap remains a separate defect; real Mongo watchdog evidence required. |
| ENG-03 | Cancellation, retries, timeouts, fallback and cleanup | ALREADY IMPLEMENTED (baseline; not re-audited) | Existing `managedSttGateway.test.js` 28/28 and backend suite passed after the lease change; prior `docs/EXECUTION_LEDGER_2026-12-22.md` records baseline contract coverage. | baseline `fbd2907` | Full cross-runtime/live-provider acceptance remains open. |
| ENG-04 | Session identity, context, memory, retrieval and retention | BLOCKED WITH EXACT REASON | Existing account-scoped persistence and session contracts were not changed in this increment. | baseline | Physical multi-account migration, retention and retrieval acceptance requires real browser/desktop/hosted evidence. |
| ENG-05 | ARCH, canonical contracts, connector gateway and shared transport | ALREADY IMPLEMENTED (baseline) | `npm run verify:architecture`: 277 modules, 9 canonical contracts, 8 owned exceptions; `verify:duplication`: 0 unapproved pairs at the current diff. | current diff | Open PR #209 contains additional unverified release-candidate changes; not merged here. |
| ENG-06 | Performance instrumentation and cost optimization | BLOCKED WITH EXACT REASON | No new paid benchmark or speculative optimization was run. | N/A | Requires authorized provider keys, representative workload and cost/latency baseline. |
| ENG-07 | Security, privacy, recording consent and native hardening | BLOCKED WITH EXACT REASON | No recording or native package was changed; existing baseline controls remain. | baseline | Physical OS keyring/capture/consent and recording licensing acceptance require real devices/counsel. |
| ENG-08 | Desktop/web/Android/iOS parity | BLOCKED WITH EXACT REASON | No physical-device or signed-package acceptance was claimed. | baseline | Requires signing identities, hosted endpoint and physical Windows/Android/iOS QA. |
| ENG-09 | Managed/BYOK registries, model lifecycle, SDKs and dependencies | ALREADY IMPLEMENTED (baseline) | Existing model lifecycle and dependency fixes are on `fbd2907`; no duplicate registry work added. | baseline | Live-provider smoke and upstream devDependency advisory resolution remain external. |
| ENG-10 | Electron/Vite/FFmpeg and applicable advisories | BLOCKED WITH EXACT REASON | No advisory claim was made from source inspection alone. | baseline | Exact production audit and FFmpeg license/binary acceptance remain required. |
| ENG-11 | Integrated CI, packaging, signing and release readiness | BLOCKED WITH EXACT REASON | Local targeted/backend tests and architecture gates passed; no exact-head remote CI or signed artifact exists for this branch. | local branch | Push/PR authorization, Node 24 remote CI, signing and physical install/update/rollback gates. |

## Research adoption register

All supplied names remain unverified until a primary paper/repository/license and a MockMate benefit are checked. `WATCH`/`SKIP` is preferred over adding a speculative dependency. Detailed candidate rows and primary-source evidence will be maintained here without duplicating the existing daily research automation.

## Commercial and distribution register

| ID | Requirement | Status / final disposition | Evidence / exact blocker |
|---|---|---|---|
| COM-01 | Agensi role kits, solo practice, saved feedback, portable skill and demo | ALREADY IMPLEMENTED (baseline artifacts) | Existing `skills/mockmate-role-interview-kit`, Solo/feedback code and `marketing/agensi-submission.md`; no external submission. |
| COM-02 | ANG Skills packaging, compatibility, publisher terms and Indian payout eligibility | BLOCKED WITH EXACT REASON | Existing distribution registry has prepared artifacts only; publisher terms/payout verification and external submission require authorization. |
| COM-03 | Unstop institutional pilot, onboarding, reporting and organization isolation | BLOCKED WITH EXACT REASON | No institutional implementation or credentials were present in the inspected tree; no external pilot authorized. |
| COM-04 | Reactive Resume import and resume-to-rehearsal interoperability | BLOCKED WITH EXACT REASON | Existing resume-gap/resume draft functionality is not proof of Reactive Resume interoperability; no connector credentials. |
| COM-05 | Apify lawful Actor, MCP compatibility, packaging and unit economics | BLOCKED WITH EXACT REASON | No independently useful Actor or MCP contract was implemented; demand/economics evidence is absent. |
| COM-06 | Agent Skill Exchange publisher eligibility and portable packaging | BLOCKED WITH EXACT REASON | Existing MIT skill packages are reusable, but publisher eligibility/verification is external and unsubmitted. |
| COM-07 | AgentCall consent-based Meet/Zoom/Teams practice transport | BLOCKED WITH EXACT REASON | Gmail is disconnected; no authorized transport credentials or partner response evidence. Preserve existing voice providers. |
| COM-08 | SproutsData optional REST/MCP intelligence provider | BLOCKED WITH EXACT REASON | Gmail is disconnected; accuracy/freshness/coverage/latency/cost/data-rights benchmark cannot be performed without an authorized provider fixture. |
| COM-09 | HirePrise lawful competitive intelligence | BLOCKED WITH EXACT REASON | No competitor outreach or unauthorized data collection performed; verified product differentiation evidence is insufficient. |
| COM-10 | Skillfully qualification, revenue sharing, Indian payouts and packaging | BLOCKED WITH EXACT REASON | Marketplace terms, payout eligibility and external verification are unavailable in this session. |
| COM-11 | Techne official creator route only | BLOCKED WITH EXACT REASON | No creator application or retry was attempted; the bounced address must not be retried. |
| COM-12 | Gmail threads, approval-ready replies and authoritative private sales ledger | BLOCKED WITH EXACT REASON | `list_connector_tools(gmail)` returned `disconnected`; the supplied private library ID has no connected library tool in this session. No mail, delivery confirmation, revenue or ledger status was invented. |
| COM-13 | Sellbird isolated 30-qualified-prospect benchmark | BLOCKED WITH EXACT REASON | No isolated benchmark was run; requires synthetic data, pinned trusted source and no credentials/sending/spending. Excluded IIIT Hyderabad network remains excluded. |
| DIST-01 | Common Skills/MCP/API/SDK/hosted contracts, versioning, auth, cancellation, accounting, licensing and installation | IN PROGRESS | Existing nine-skill packaging and distribution registry reused; durable accounting contract added for streaming STT. MCP/API/SDK contracts were not duplicated. |
| DIST-02 | Global desktop/mobile/web distribution, release YAML, README, links, signing, checksums and demos | BLOCKED WITH EXACT REASON | Source artifacts exist, but exact-head CI, signed installers, physical devices and publication approval are absent. |
| DIST-03 | Truthful investor/YC materials, subscription/institutional/white-label pricing and economics | BLOCKED WITH EXACT REASON | Existing documents are hypotheses/drafts; founder actuals, counsel and demand evidence are required. No revenue invented. |

## Independent ventures and acceptance

| ID | Requirement | Status / final disposition | Evidence / exact blocker |
|---|---|---|---|
| VENT-01 | Preserve separate daily global research automation and monitor independent opportunities | BLOCKED WITH EXACT REASON | Existing daily automation was not duplicated or modified; no new venture winner is justified without buyer/demand/economics evidence. |
| VENT-02 | Rank up to five independent opportunities and prepare 48-hour/seven-day validation for a justified winner | BLOCKED WITH EXACT REASON | No sufficient verified demand and differentiation evidence yet; choosing a winner would be speculative. |
| ACC-01 | Regression-first fixes, focused and consolidated tests, coherent local commits/PRs within authorization | IN PROGRESS | Red/green durable-lease tests and backend suite are recorded; local commit and optional PR remain pending authorization. |
| ACC-02 | No fabricated benchmarks, licensing bypass, physical-device claims or unauthorized external actions | IMPLEMENTED AND VERIFIED | This execution used synthetic/local fixtures only; no push, PR, release, outreach, spending, deployment or marketplace publication was performed. |

## Completion calculation

The denominator is the number of rows in the three registers above (11 engineering + 13 commercial/distribution + 3 venture/acceptance = 27), plus each research candidate row added below. A row counts complete only for `IMPLEMENTED AND VERIFIED`, `ALREADY IMPLEMENTED`, or `REJECTED WITH JUSTIFICATION`; `IN PROGRESS` and `BLOCKED WITH EXACT REASON` do not count. Final percentage and ending commit will be calculated from the saved register, not estimated.
