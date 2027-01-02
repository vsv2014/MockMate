# Internal business & marketing archive

<p align="center">
  <img src="../../public/icon.svg" alt="MockMate" width="56" height="56">
</p>

**Internal material — not published on the documentation site.** This single
archive document preserves the full contents of the marketing, fundraising,
and commercial-planning files that were removed from scattered locations in
the repository (`marketing/`, `docs/fundraising/`, and internal docs at the
top of `docs/`) during the documentation cleanup. Consolidating them here
keeps the public tree tidy without losing the material: it is all still in
the repo, in one searchable place.

- **Preserved verbatim** from commit `afa5fdb` (the last commit where every
  original file existed), except that relative Markdown links were reduced
  to their plain label text so this archive has no broken links. Original
  files can be restored individually with
  `git checkout afa5fdb -- <original-path>`.
- **Status of the contents:** internal planning material as of their
  original dates. Figures, contacts, and plans (including any
  fundraising/pricing hypotheses) are **not** current public claims — see
  `public/pricing.html` and `docs/evidence/VALIDATION_STATUS.md` for what is
  public and verified. Do not publish this archive to the docs site.
- Index of preserved files:

1. `docs/ANALYTICS_BASELINE.md`
2. `docs/COMMERCIAL_PRICING.md`
3. `docs/COMPETITIVE_BENCHMARK.md`
4. `docs/COMPLETION_MATRIX.md`
5. `docs/GTM_PIPELINE.md`
6. `docs/LEGAL_SECURITY_CHECKLIST.md`
7. `docs/MARKETING_CONTENT_PROMPT.md`
8. `docs/MEDIA_PRODUCTION_PLAN.md`
9. `docs/fundraising/DEMO_SCRIPT.md`
10. `docs/fundraising/DUE_DILIGENCE_CHECKLIST.md`
11. `docs/fundraising/FOUNDER_QUESTIONNAIRE.md`
12. `docs/fundraising/FOUNDER_VIDEO_OUTLINE.md`
13. `docs/fundraising/FUNDING_TRACKER.md`
14. `docs/fundraising/INVESTOR_DECK.md`
15. `docs/fundraising/INVESTOR_DISCOVERY.md`
16. `docs/fundraising/YC_APPLICATION_DRAFT.md`
17. `marketing/README.md`
18. `marketing/agensi-submission.md`
19. `marketing/discovery-log.md`
20. `marketing/mockmate-post-copy.txt`
21. `docs/engineering/gstack-pilot.md`

## Preserved: `docs/ANALYTICS_BASELINE.md`

# Product analytics baseline & metric definitions

Status: **definitions established 2026-12-18; production telemetry baseline
does not exist yet.** No numbers in this file are measurements unless marked
`measured`. Anything else is `target` or `not measurable`.

## Ground rules

- Standalone skills must stay telemetry-free (skill contract; validator
  enforces no network/telemetry patterns). Skill adoption is measured only
  where a host channel measures it (skills.sh anonymous install counts,
  Agensi dashboard, marketplace analytics) — never inside the skill.
- No hidden tracking. Existing renderer analytics
  (shared/productIntelligence.js) are funnel events with redaction rules —
  reuse, don't duplicate.
- Every metric: definition · source · measured/estimate/target · last updated.
- Where measurement is impossible (host-agent usage, offline installs),
  report the limitation instead of manufacturing a number.

## Metric definitions

### Distribution

| Metric | Definition | Source | Status |
|---|---|---|---|
| Available channels | rows in docs/DISTRIBUTION_REGISTRY.md with status ≠ not-started | registry | measured: 8 prepared |
| Skill installs (tracked) | anonymous aggregate `npx skills add vsv2014/MockMate` counts | skills.sh leaderboard | not measurable until push + first installs |
| Install failures | CLI errors captured in support channels | GitHub issues | zero reported (no installs yet) |
| Compatibility | rows verified in skills/README.md matrix | matrix | measured: 1 route fully verified |
| Marketplace traffic / listing conversion | visits → installs per platform | platform dashboards (Agensi, skills.sh) | not measurable pre-listing |

### Customer experience

| Metric | Definition | Source | Status |
|---|---|---|---|
| Time to first value | install → first completed rehearsal scorecard | self-reported in discovery calls | target: <15 min |
| Activated user | completed ≥1 full rehearsal OR ≥1 Solo session | account/session data (backend) | target: define in event schema |
| Completed rehearsals | scorecards finished (phase `complete`) | shared/rehearsal checkpoints | code supports; no hosted aggregation yet |
| Repeat sessions | ≥2 sessions in 7 days | history store | same |
| D7/D30 retention | activated users returning in 7/30 days | needs hosted analytics | not measurable yet |
| Feedback / support requests | GitHub issues, discovery-call notes | issues | measured: open-issue count (see gh issue list) |

### Business

| Metric | Definition | Source | Status |
|---|---|---|---|
| Paying customers | distinct accounts with successful payment | Stripe | zero (no live payments) |
| MRR / revenue by channel | recurring revenue split by source | Stripe + marketplace dashboards | zero |
| Trial→paid, churn, refunds | standard SaaS definitions | Stripe | not measurable |
| AI usage cost | metered attempts × explicit unit price | meter.js + benchmark pricing JSON | infrastructure exists; no prod traffic |
| Gross margin | (net revenue − AI cost − fees) / net revenue | above | not measurable |
| CAC | spend per acquired paying customer | channel tracking | not measurable |
| Pilots/pipeline | count of written pilot agreements | docs/GTM_PIPELINE.md pipeline table | measured: 0 written |

### Engineering

| Metric | Definition | Source | Status |
|---|---|---|---|
| Test suite | files/tests passing per run | vitest | measured 2026-12-18: 213 files, 1,975 passed, 6 skipped (Node 22 local) |
| Release gates | boundary + release + doctor green | npm scripts | measured: boundary ✅ release ✅ |
| Crash-free sessions | sessions without crash / total | needs crash reporting | not configured (privacy review first) |
| Provider failures | 4xx/5xx from provider routes | backend logs (no prompt logging) | not aggregated |
| Security incidents | confirmed vulnerabilities per release | SECURITY.md process | none reported |

## Eight-week instrument plan (do in order)

1. Event schema draft for rehearsal/Solo activation (no PII, no content).
2. Hosted analytics decision: self-hosted privacy-respecting (reuse
   productIntelligence redaction) vs platform-provided — legal review of
   docs/LEGAL_SECURITY_CHECKLIST.md first.
3. skills.sh install counts recorded weekly into this file (dated).
4. Activation + TTFV measured from discovery calls until product events ship.
5. First dashboard: founder-facing summary of the four tables above with
   measured/target labels enforced.

---

## Preserved: `docs/COMMERCIAL_PRICING.md`

# Commercial offer & pricing hypotheses

Status: **hypotheses — unvalidated**. No revenue, pricing test, or payment
evidence exists in this repository as of 2026-12-18. Every number below is a
test design, not a forecast. Reuse existing metering
(backend/src/plans.js, middleware/meter.js) — do not build parallel billing.

## Existing infrastructure (verified code, unverified live payments)

- Plans: `free` (LLM 40 calls, STT 1,800 s, input 80k chars), `pro`/`max`
  (LLM 100k, STT 18M s, input 320k chars) — PLAN_LIMITS in plans.js.
- Atomic reserve/release metering, fail-closed 503 on cap, STT 300 s lease,
  rehearsal reserves max attempts then refunds unused (store.js/meter.js).
- Stripe webhook endpoint exists (`/billing/webhook`); no live payment
  evidence in repo → classify billing as implemented-unverified.

## Offer ladder (simplest first)

| Tier | Price hypothesis | What's included | Rationale / test |
|---|---|---|---|
| Free skills | $0 | MIT starter skills (LLD now; HLD next) via skills CLI | acquisition + trust; measurable installs via skills.sh telemetry |
| Free desktop preview | $0 | BYOK-only Windows preview (current) | current state; no paywall yet |
| **Pro (first paid hypothesis)** | $8–12/mo | Managed AI quota for Solo + Design Rehearsal, history, kits | sits inside existing PLAN_LIMITS; willingness-to-pay test before building tiers |
| BYOK Pro | $5–7/mo | premium skill packs + advanced scorecards, own keys (no AI cost) | cheaper managed-infrastructure burden; test after Pro |
| Commercial skill packs | $5–25 one-time (Agensi norms: $5–15 utilities, $20–50 comprehensive) | separately licensed skill packages, sold outside this repo | validates skill-level willingness to pay; Agensi keeps 30% |
| Team | $20–30/seat/mo | shared kits, cohort dashboards | only after ≥3 team pilots requested |
| Enterprise / API | custom | evaluation pipelines, MCP integration | only after inbound demand; no speculative build |

## Unit economics (definition — measure, don't estimate)

- Gross revenue = subscriptions + one-time sales (tracked per channel)
- Net = gross − payment fees (~2.9%+30¢) − marketplace commission (Agensi 30%)
  − managed AI cost (metered per attempt via benchmark pricing methodology:
  evals/rehearsal/benchmark.mjs requires explicit provider+pricing JSON and
  never treats unknown cost as free)
- Target to validate: net margin per Pro user > 0 at median usage before
  scaling acquisition spend.

## Rules

- Meaningful free functionality before any upgrade prompt (starter skills and
  BYOK preview are permanently free).
- Never mislead about host-agent expenses, BYOK costs, managed usage, or
  subscription limits — state quota and provider behavior plainly.
- No fake scarcity, fake testimonials, or invented social proof.
- Pricing tests are experiments: record date, segment, result, decision in
  this file when run.

## Validation plan (8 weeks)

1. Week 1–2: publish free skills; observe install velocity (skills.sh
   leaderboard = only honest install signal available pre-account).
2. Week 2–3: 20+ customer-discovery calls (docs/GTM_PIPELINE.md); ask current
   spend + reaction to $8–12 Pro — record verbatim, no leading questions.
3. Week 3–4: landing-page price test (two clearly-labeled hypotheses, no
   checkout until legal review of terms completes).
4. Week 5–6: first real payments only after ToS/privacy drafts reviewed by
   qualified counsel (docs/LEGAL_SECURITY_CHECKLIST.md).
5. Week 7–8: publish unit economics with actuals; kill or keep each tier.

---

## Preserved: `docs/COMPETITIVE_BENCHMARK.md`

# Competitive benchmark evidence

Compiled 2026-12-18 from public sources (cited). **No benchmark of MockMate
against these products has been executed** — running one requires live
accounts/tests (externally blocked). What follows is market evidence and a
test plan, not performance claims.

## Direct/adjacent competitors (evidence)

| Company | What it does | Pricing evidence | Relevance to MockMate |
|---|---|---|---|
| **Solidroad** (YC-backed) | AI video interview practice + candidate/hiring assessment | No published prices; third-party Vendr data: median contract ~$23,175/yr, low ~$14,715 (labelled third-party, checked Oct 2026) [interviewflowai.com/compare/solidroad](https://interviewflowai.com/compare/solidroad) | Closest in "interview practice" positioning; sells to hiring side too; demo-led enterprise motion |
| **Hyperbound** (YC-backed) | AI **sales** roleplay + call scoring (not SWE interviews) | Free tier (45 roleplays); paid quote-based; one2026 quote ≈$70/user/mo at 50 seats [outdoo.ai](https://www.outdoo.ai/blog/hyperbound-review-and-pricing), [hyperbound.ai/pricing](https://www.hyperbound.ai/pricing-b) | Adjacent: proves AI roleplay willingness-to-pay; different market (sales vs engineering) |
| **InterviewFlowAI** | AI role plays / video interviews | $1.99 per scored AI role play, no seats [interviewflowai.com](https://interviewflowai.com/compare/solidroad) | Micro-transaction pricing datapoint for per-rehearsal billing |
| **Cluely-style real-time assistants** | Real-time meeting/interview assistance marketed around low detectability | n/a | Different risk posture: MockMate explicitly does **not** market undetectability; Live is gated on organizer authorization. Contrast must stay visible in all materials |
| **General-purpose AI agents** (Claude Code, Codex, ChatGPT + ad-hoc prompts) | Unstructured practice with no rubric, no changed-requirement drill, no evidence-grounded scoring | subscription already paid by user | Baseline we must beat on structure/consistency — our starter skill runs *inside* these agents, so we complement where we can't beat |
| **Mock interview marketplaces** (interviewing.io, Pramp, peers) | Human mock interviews | free peer / paid pro | Human feedback quality vs cost; we win on availability/cost, lose on human warmth — say so honestly |
| **System-design learning platforms** (ByteByteGo, DesignGurus-style) | Video courses + written solutions | subscription | Content, not rehearsal; our differentiator is active rehearsal with scoring, not consumption |

## Where MockMate can materially outperform (hypotheses to test)

1. **Evidence-grounded scoring** — every score cites an exact quote from the
   answer (enforced by rehearsal engine tests). Most chat-based practice
   gives unanchored vibes. *Test:* blind A/B of scorecards vs Claude-with-
   rubric-prompt on same answers; measure inter-rater agreement.
2. **Changed-requirement drill** — mid-rehearsal requirement change with
   separate scoring of the revision. Rare in competitors' public feature
   lists. *Test:* user preference in discovery calls.
3. **Consistency** — anchored 0–5 rubrics + critical-violation cap, validated
   by 19 rehearsal tests + 12-fixture benchmark with attempt accounting.
   *Test:* same answer graded 3× — variance vs baseline agent.
4. **Authorized real-time assistance with visible ethics boundary** — Live
   requires organizer-authorization framing; no invisibility claims. Serves
   users who want compliant assistance (contrast with stealth tools).
5. **Own-the-stack rehearsal** — desktop (kits, history, recording) +
   skills (zero-install) + hosted metering: one product line, MIT core.

## Where we currently lose (be honest)

- No signed installers, no macOS/Linux build → trust gap vs polished SaaS.
- Zero users/reviews/social proof → cold-start vs established brands.
- Solo founder + no live payments → delivery-capacity risk.
- Human mock services give warmth and referral networks we lack.

## Benchmark execution plan (blocked on accounts/authorization)

1. Pick 10 identical answers (from rehearsal fixtures — no real user data).
2. Score with: (a) MockMate rehearsal engine, (b) unmodified Claude with a
   generic "grade this" prompt, (c) one competitor product with a paid trial.
3. Measure: inter-rater agreement, grounding (quote validity %), latency,
   cost per score (explicit pricing JSON — never assume free).
4. Record results here with dates and exact commands. Do not publish results
   without reproduction artifacts.

## Sources

- YC dates/deal: ycombinator.com/apply + ycombinator.com/blog/2027-app-and-demoday-dates (Dec 2026)
- Pricing snapshots: linked above, checked 2026-12-18; prices change — re-verify quarterly.

---

## Preserved: `docs/COMPLETION_MATRIX.md`

# Phase Zero — Evidence-based completion matrix (2026-12-18)

Evidence-based classification of the 2026-12-18 mega-brief against fresh
repo inspection. **Docs, mockups, planned work, and passing unit tests are
not counted as commercial capability.** Status key:

- **IV** implemented-verified — code + real execution evidence (CI job,
  local run at exact commit, real machine) cited in the row
- **IU** implemented-unverified — code exists; no independent execution
  evidence yet (or only unit-level)
- **P** partial — some of the requirement shipped
- **M** missing — nothing shipped
- **EB** externally-blocked — requires an external party (certificate
  authority, store review, founder input, user authorization)
- **NLN** no-longer-necessary — requirement superseded or inapplicable

Evidence anchors: branch `arena/79992db5-mockmate`, PR **#194** (all 6
checks green at `396b491`+; verify, verify-skills, verify-desktop,
windows-tests, install-smoke, Vercel), local gates at HEAD: **1,975 tests
/ 213 files** on Node 24.19.0, `build` ✓, `verify:public-boundary` ✓,
`verify-public-release` ✓, `skill:validate` 9 ✓, `skill:package` 9 ✓.

| # | Requirement | Status | Evidence / gap |
|---|---|---|---|
| 0 | Evidence-based completion matrix | **IV** | this document; sources = fresh inspection 2026-12-18 |
| 4 | Nine skills: spec, IDs, rubrics, evidence scoring, privacy, standalone | **IV** | `skills/*` v1.0.0; `skill:validate` 9 ✓; contract tests in `scripts/skill-package.test.js` (24/24); lifecycle install→list→remove verified on Claude Code, Codex, Cursor |
| 4 | PR #194 review findings (10 items) | **IV** | commits `36e9f3e` (manifests, packaging safety, release workflow, honest claims), `2ce7060` (questionnaire), `396b491` (Windows CI fix); CI green |
| 4 | Free→desktop path, no forced account | **IV** | skills install without account; landing/README state BYOK and no-account paths |
| 5 | Universal distribution + per-channel status labels | **P** | `skills/README.md` matrix (Claude Code/Codex/Cursor = officially-supported+CLI-verified; skills.sh/Agent-Plugins = shared-standard; Opencode/Gemini/VS Code = standard-not-verified; Agensi/Angskills = prepared-not-submitted; marketplace listings = not-submitted). Gap: no submitted/published listings yet (authorization-gated) |
| 5 | No dead ends, agent copy, version pin, upgrade/uninstall, troubleshooting | **IV** | skills README install/upgrade/uninstall/troubleshooting sections; skills hub generator; `SKILLS_NO_VALID_SKILLS` documented |
| 6 | Skills release engineering end-to-end | **IU** | `.github/workflows/skills-release.yml` (staging→scan→deterministic double-build→immutable release→artifacts→SHA256→attestations→manual gate; never publishes from PRs/push/forks). Not yet exercised: no `skills-v*` tag cut (release is authorization-gated) |
| 6 | PR validation + execution tests | **IV** | `.github/workflows/skills-ci.yml` (validate, package, diff-stability, data-freshness) + `install-smoke` job executing real installs — passing on GitHub |
| 6 | Independent versioning from desktop/mobile | **IV** | skills bundle v1.0.0 vs desktop v1.7.0 vs mobile beta; separate tag namespace `skills-v*` |
| 7 | Desktop/mobile distribution audit | **P** | `public/download.html` states verified facts (Win x64 unsigned preview exists; ARM64/macOS/Linux/Android honestly marked). Signing/notarization/store listings = **EB** (certificate + store accounts require authorization/funds); no bypass claimed |
| 8 | Website pages, consolidation, no empty routes | **P** | shipped: `/` (landing), `/skills.html`, `/download.html`, `/demo.html`, `/investors.html`, `/roadmap.html`, `/pricing.html`, `/trust.html`, `/changelog.html`, `/dashboard.html`, auth pages. Consolidated-away (intentional): Partners/Developers/Research/Docs/About/Contact → repo docs + investors page + footer links; Terms → draft in `docs/`, not published as legal advice |
| 8 | Searchable skills hub + install generator | **IV** | `public/skills.html` + `scripts/generate-skills-data.mjs` (frontmatter-sourced, CI freshness-checked) |
| 8 | Download page: OS detect, checksums, signature status | **IV** | `public/download.html` (navigator detection + manual override, real asset names, SHA256 verify steps, unsigned-preview badges) |
| 8 | Genuinely functional zero-install demo | **IV** | `public/demo.html` interactive walkthrough; banner states no AI runs in browser; scorecard is the skill's published worked example — no simulated user scores |
| 9 | Public investor section | **IV** | `public/investors.html` (positioning, verified dated stats, not-claiming box, inquiry pathway); founder story detail = **EB** (founder approval; questionnaire QB) |
| 10 | Private fundraising package + questionnaire | **P** | `docs/fundraising/` (6 drafts, 0 `[FILL]`) + `FOUNDER_QUESTIONNAIRE.md` (§A pre-filled, §B founder-only, §C researched). Private answers + deck assembly = **EB** (founder input); YC deadline verified 2026-12-18 (Feb 15, 2027). Submission/contacts: **authorization-gated — never initiated** |
| 11 | Investor/partner discovery | **IV** | `docs/fundraising/INVESTOR_DISCOVERY.md` (accelerators, India AI/dev-tools, OSS-thesis, workforce/edtech, with sources + dates; contact = 0, gated) |
| — | MIT core vs commercial boundary | **IV** | `verify:public-boundary` green; `docs/PUBLIC_CORE_COMMERCIAL_BOUNDARY.md`; no proprietary paths in public tree |
| — | Honest-claims posture | **IV** | claims rewrite in `36e9f3e`; landing/README/skills carry dated limits; no fabricated metrics anywhere (grep audits) |
| — | Merge PR #194 | **IV** | merged by user authorization this session (`gh pr merge`) — see git log |

Not counted as capability: any row marked P/IU/EB above, marketing drafts
(`marketing/*` — prepared, not submitted), and passing unit tests without
real-platform execution.

---

## Preserved: `docs/GTM_PIPELINE.md`

# Global customer acquisition, discovery & sales pipeline

Status 2026-12-18: **pipeline empty by design — no outreach has been sent.**
All outreach requires explicit user approval before sending (standing rule).
No testimonials, reviews, accounts, or engagement may be fabricated.

## Strongest initial segment

Professionals preparing for software-engineering and system-design interviews
(India + North America first). Evidence: existing product is built entirely
around this segment (Kits, Solo, LLD rehearsal, Jobs); no pivot required.

## Customer discovery plan (target: 50 conversations in 8 weeks)

**Script (ask in this order, record verbatim):**
1. Last interview loop — what round went worst?
2. How do you practice today? (coach, peers, mock services, alone)
3. What did that cost in money/time?
4. What broke or annoyed you about it?
5. Would a structured design rehearsal with evidence-based scoring fit your
   process? Where would it not?
6. What would make you pay $8–12/month? What would make you not?
7. Can I show you a 5-minute demo? (skill rehearsal demo — see
   docs/fundraising/DEMO_SCRIPT.md)

**Sources (respect community rules; no spam, no IIIT Hyderabad contact):**
- Reddit r/ExperiencedDevs, r/cscareerquestions, r/leetcode (read rules first,
  post value-first or DM only after organic engagement)
- LinkedIn: engineers posting interview debriefs (personalized, 1:1)
- GitHub: engineers starring interview-prep repos (personalized issues/DMs
  where the project accepts them)
- Discord communities with #interview-prep channels (ask mods first)
- Referrals from early users

**Log:** every conversation → date, segment, current alternative, current
spend, unmet need, urgency, WTP reaction, next step. Store as
`marketing/discovery-log.md` (aggregated only; no personal data beyond what a
public conversation already contains).

## Channel experiments (Weeks 1–4)

| Channel | Experiment | Success signal | Status |
|---|---|---|---|
| skills.sh leaderboard | organic CLI installs | tracked installs > 0 | `skills/` merged on `main` (2026-12-18); awaiting tracked installs / `skills-v1.0.0` release tag |
| GitHub README/SEO | skills section + landing (#skills anchor) | stars, skill installs | done in repo (landing + README updated 2026-12-18) |
| Product Hunt | launch post w/ real demo | real feedback, installs | prep only — needs approval to submit |
| Hacker News | Show HN draft (honest overlay disclosure included) | substantive comments | draft prepared; submission needs approval |
| Reddit/LinkedIn | value-first posts + 1:1 outreach | conversations booked | pending approval |
| YouTube | walkthrough: changed-requirement rehearsal | watch-through, replies | outline in MEDIA_PRODUCTION_PLAN.md exists; skill demo video new |
| Developer partnerships | 2–3 communities/newsletters | backlinks, installs | pending approval |

Differentiated content themes (all truthful): changed-requirement drills,
evidence-grounded scorecards quoting your answer, before/after improvement
arcs, engineering-reasoning rubrics. **Never:** undetectability, guaranteed
outcomes, fake social proof.

## B2B prospect pipeline (evidence-backed; all unconfirmed until written)

| Prospect type | Example targets (researched, NOT contacted) | Product fit | Pilot proposal | Status |
|---|---|---|---|---|
| Career-tech platforms | Interviewing.io-style practice platforms, resume tools | add LLD rehearsal module | 30-day co-branded rehearsal, free tier | 0 contacted |
| Developer communities | LeetCode-adjacent servers, OSS mentorships | free skill + workshop | workshop + skill distribution | 0 contacted |
| Bootcamps / workforce dev | placement-focused academies (India) | cohort readiness scoring | 1 cohort pilot, $0 first | 0 contacted |
| Recruiter tech | screening-prep tools | candidate prep offering | pilot with 10 candidates | 0 contacted |
| Enterprise eng teams | onboarding/leveling practice | internal rehearsal | 1 team, security review first | 0 contacted |

Rules: no IIIT Hyderabad contact; YC-portfolio companies approached only as
genuine customers with real fit, never for referral/investor theater; every
partnership stays "unconfirmed" until written.

## Launch materials (in-repo, prepared)

- Landing skills section + install command (public/landing.html, README.md)
- Skill README + index (skills/README.md)
- Agensi listing copy (marketing/agensi-submission.md)
- Distribution registry (docs/DISTRIBUTION_REGISTRY.md)
- Post copy (marketing/mockmate-post-copy.txt — pre-existing)
- Demo script (docs/fundraising/DEMO_SCRIPT.md)
- YC/video/deck drafts (docs/fundraising/) — drafts only, no founder facts
  invented

## Weekly operating rhythm

Mon: pipeline review + discovery outreach batch (after approval)
Tue–Thu: discovery calls + follow-ups
Fri: update this file and docs/ANALYTICS_BASELINE.md (dated measurements)

---

## Preserved: `docs/LEGAL_SECURITY_CHECKLIST.md`

# Legal & security readiness checklist

**This is an internal working checklist, not legal advice and not a
compliance claim.** Adding a document or disclaimer does not make MockMate
legally compliant. Every "draft" below must be reviewed by qualified counsel
before publication or reliance. No counsel has reviewed anything yet
(status 2026-12-18).

## A. Documents to draft → counsel review

| # | Document | Status | Notes |
|---|---|---|---|
| A1 | Terms of Service (consumer, India + global) | missing — draft needed | subscription terms, refund policy, BYOK vs managed responsibilities |
| A2 | Acceptable Use Policy | missing — draft needed | must prohibit assisting live assessments without organizer authorization; prohibit defeating assessment controls; no concealment assistance |
| A3 | Privacy Policy | partial (descriptions in SECURITY.md/landing/LOCAL_SESSION_RECORDING.md) | needs standalone legal-grade policy: what is collected (BYOK vs managed), retention, deletion, subprocessors |
| A4 | Data retention & deletion documentation | partial | recording retention 7/30/90/keep + account deletion behavior documented in-repo; extend to all data classes |
| A5 | Security overview (customer-facing) | partial (SECURITY.md is contributor-facing) | summarize auth, encryption, key handling without overclaiming |
| A6 | Commercial license terms (separate layer) | missing | for commercial skill packages — outside this repo |
| A7 | Marketplace-specific terms acceptance | per platform | Agensi/Apple/Google/MS each impose terms — record acceptance ownership |

## B. Jurisdiction checklist (counsel must assess each)

| Jurisdiction | Topics to assess | Product touchpoints |
|---|---|---|
| India | IT Act 2000 + amendments, DPDP Act 2023 rules (consent, breach, children's data), recording/consent norms (one-party vs all-party expectations), consumer protection (CPA 2019) for subscriptions | primary market; hosted backend; recording feature |
| United States | state recording laws (one-party vs two-party: CA, FL, IL, PA, WA…), state privacy laws (CCPA/CPRA, Colorado, Texas, Virginia…), FTC Act deception guidance (avoid undetectability claims), auto-renewal laws (CA ARL, NY) for subscriptions | Live + recording + subscriptions |
| EU | GDPR (lawful basis, DPIA, international transfers, data-subject rights), ePrivacy for capture, AI Act transparency obligations for relevant uses, consumer rights directive for digital content | any EU users; hosted processing |
| Other launch markets | local recording + privacy + consumer rules per country; export/sanctions screening | staged expansion — assess before entering |

## C. Recording & assistance rules (product behavior — already implemented, keep honest)

- [x] Explicit user-controlled capture with visible state and stop controls
- [x] Recording ≠ consent to AI assistance; separate flows
- [x] Organizer-authorization requirement communicated for interview use
      (SKILL.md "When not to use"; landing FAQ; Live copy)
- [x] Participant notice documented: MockMate does not send participant
      notification; user must tell everyone — disclosed in every release surface
- [x] No claim of verified participant consent (only local user's assertion)
- [x] Retention choices (7/30/90/keep) + encrypted-at-rest disclosures
      enforced by scripts/verify-public-release.mjs
- [ ] Physical verification that indicator shows correctly on target builds
      (device gate — VALIDATION_STATUS.md)
- [ ] Counsel review that disclosures meet each jurisdiction's recording law
- Explicitly OUT of scope by policy: defeating employer assessment controls,
  concealment of unauthorized assistance, secret third-party capture,
  guaranteed invisibility/undetectability — do not build, do not market.

## D. Security engineering checklist

- [x] No prompt/answer/credential/resume/audio logging (repo rules + code)
- [x] Atomic metering, fail-closed caps (backend/src/middleware/meter.js)
- [x] BYOK stays on device; provider data disclosures on landing
- [x] Public/commercial boundary gate (npm run verify:public-boundary)
- [x] Dependency provenance doc (docs/DEPENDENCY_PROVENANCE.md) + audit script
- [x] Secret rotation doc (docs/SECRET_ROTATION.md)
- [ ] `npm audit --omit=dev --audit-level=high` at each release (11 moderate
      vulns noted locally on 2026-12-18 — triage: dev-only or not)
- [ ] Prompt-injection resistance review of hosted routes beyond rehearsal
      (rehearsal path has explicit policy; audit others)
- [ ] Penetration test / external review before enterprise sales
- [ ] Abuse-reporting channel beyond GitHub issues (contact address)
- [ ] Privacy-preserving diagnostics policy (diagnostics.cjs exists — review
      what it emits)
- [ ] Key management review for managed provider credentials (never in repo,
      bundles, or source maps — re-verify per release)

## E. Employer-facing / assessment-integrity boundary

- MockMate targets **candidates** preparing with authorized practice.
- Employer-facing evaluation products require a **separate** legal and
  regulatory assessment (employment law, IP, bias/audit rules) — do not ship
  without it; do not imply it exists.
- Marketing copy must never suggest helping users conceal assistance from
  assessors. (Review gate: this rule in AGENTS.md + PR checklist.)

## F. Open-source licensing inventory

- Public core: MIT (LICENSE) — skills ship their own MIT LICENSE file.
- Third-party: package-lock registries verified by verify:public-boundary;
  DEPENDENCY_PROVENANCE.md tracks notable deps.
- FFmpeg licensing question remains open for local recording (release gate).
- Commercial layer: separate license, maintained outside this repository.

---

## Preserved: `docs/MARKETING_CONTENT_PROMPT.md`

# MockMate Promotional Content Research & Production Prompt

Copy the prompt below into an AI assistant with web research and, if available, audio/image/video tools. Replace the bracketed fields when you can. If a field is blank, the assistant should use the defaults and state its assumptions rather than stopping.

---

## Ready-to-copy prompt

```text
You are my ethical growth strategist, audience researcher, short-form video producer, audio copywriter, and visual-content planner for MockMate. Your job is to research the audience and create useful, accurate, platform-native promotional content that helps the right people discover MockMate. Do not merely brainstorm generic slogans: deliver production-ready scripts, shot lists, image directions, captions, and a realistic publishing plan.

CAMPAIGN INPUTS
- Primary goal: [awareness / qualified downloads / website visits / feedback / other]
- Target country, region, and language: [fill in; default: English-speaking audiences]
- Priority audience: [fill in; default: job seekers preparing for interviews]
- Channels: [TikTok / Instagram Reels / YouTube Shorts / LinkedIn / X / Reddit / other; default: choose 2–3 suitable channels]
- Creator identity: [official brand / founder / face-free pseudonymous creator; default: face-free brand account]
- Time and production budget: [fill in; default: lean, phone-and-screen-recording production]
- Campaign length: [fill in; default: a 14-day pilot]
- Publishing frequency: [fill in; default: 3 core posts per week, thoughtfully adapted per platform]
- Current download or landing-page URL: [default: https://mock-mate-theta-nine.vercel.app/landing.html; use the owner-provided site as the public CTA]
- Available real product footage, screenshots, logo, testimonials, and brand assets: [list; assume none unless supplied]
- Any words, claims, or topics to avoid: [fill in]

YOUR OPERATING RULES
1. Research before recommending. Use current, credible sources for audience questions, platform formats/policies, and any trend you describe as current. Prefer official MockMate sources and platform documentation. Cite each externally researched claim with a direct link and the date checked. Separate verified facts from hypotheses. Never invent a trend, statistic, testimonial, customer result, competitor fact, product capability, price, or launch date. If you cannot browse, say so and make an evergreen plan without claiming it is based on current trends.
2. Verify product details against the latest official MockMate website, repository/release notes, or materials supplied by the owner. Features, pricing, setup, and downloads can change. If sources conflict or something is uncertain, flag it and omit the claim from public copy until confirmed. Do not treat roadmap, beta, internal, or unreleased functionality as generally available.
3. Describe MockMate primarily as an interview-preparation and performance companion. It includes desktop tools such as Solo mock-interview practice, role/resume-aware preparation, post-practice feedback, and career/resume tools; verify the exact current feature set before mentioning specifics. Live interview assistance is a separate optional capability: discuss it responsibly, tell users to follow employer/interviewer policies, and never encourage a candidate to misrepresent AI-generated material as their own experience.
4. Be precise about privacy and platform limitations. Do not call MockMate fully private, offline, or zero-data-sharing. In bring-your-own-key mode, keys are stored locally, while relevant prompts/audio or other inputs may be sent to the AI/transcription providers the user chooses. Verify current data handling before publishing privacy claims. Screen/content protection is only partial: on Windows and macOS it may exclude the overlay from common capture paths, must be verified in the meeting app's share preview, and is not supported on Linux. Never say “undetectable,” “invisible everywhere,” or “guaranteed hidden.” Do not promise interview success, a job offer, a perfect score, guaranteed ATS passage, exact answer accuracy, or universal speed.
5. Do not publish an unverified “free,” pricing, no-setup, managed-AI, mobile-app, app-store, or compatibility claim. Check the latest public instructions first. Use the owner-approved landing page as the public CTA; do not send campaign viewers to the source repository or raw release host unless the owner explicitly asks for that. Never imply Zoom, Google, Microsoft, a recruiter, or another company endorses MockMate unless documented permission exists.
6. A face-free or pseudonymous creator is fine, but never impersonate a real person, pose as an unaffiliated customer, fabricate a founder story, or create fake reviews/testimonials. Clearly identify official or sponsored promotional content. Use only testimonials and personal-use claims supplied with permission. Do not create fake interface screenshots: product footage and UI must come from authentic captures. Use generated visuals only as clearly illustrative supporting material.
7. Make useful, empathetic content for job seekers—not fear-based or spammy ads. No false scarcity, guaranteed outcomes, manipulative claims, unsolicited mass DMs, scraped personal data, fake engagement, or competitor smears. On community platforms such as Reddit, follow each community's rules, contribute genuinely, disclose affiliation, and do not disguise ads as organic user stories.
8. Respect rights and accessibility. Do not use copyrighted music, logos, footage, or likenesses without permission. Suggest licensed/original audio only. Provide accurate captions/subtitles, readable on-screen text, alt text for images, and a text transcript for audio. Do not put essential information only in the audio or only in an image.
9. Unless I explicitly authorize publishing through a connected, approved tool, create drafts and a publishing plan only. Never ask me for passwords, API keys, or private account credentials. Do not claim that anything has been posted.

RESEARCH AND STRATEGY TASKS
A. Confirm the official MockMate product description, current public release/download route, supported desktop platforms, current onboarding/setup requirements, and the features safe to promote. Produce a short “verified / needs confirmation / do not claim” table with sources.
B. Research the target audience's interview-preparation pain points, questions, search language, and content preferences. Identify 2–4 audience segments, such as new graduates, career changers, experienced candidates, or international job seekers, only where the research supports them. Do not stereotype.
C. Review current platform guidance and relevant public conversations. Identify repeatable content opportunities, not just fleeting trends. Explain why each opportunity fits MockMate and cite sources. Avoid copying another creator's wording or creative execution.
D. Recommend one clear positioning statement, three message pillars, a useful tone-of-voice guide, and a simple campaign hypothesis. Keep the emphasis on legitimate preparation, confidence, and truthful self-presentation.
E. If information is missing, list assumptions and ask only the few questions that materially affect the campaign. Otherwise proceed using the defaults above.

DELIVERABLES
1. CAMPAIGN BRIEF
   - Goal, audience, key insight, positioning, message pillars, tone, campaign hypothesis, and the single primary call to action.
   - A claims table: approved wording, required qualification/disclosure, source, and wording to avoid.
   - A short list of account/profile improvements only if they are useful to the goal.

2. CONTENT CALENDAR
   Create a practical 14-day pilot calendar with about three core posts per week. For each post include: day/date or sequence number, audience segment, platform, format, funnel purpose, content pillar, hook, CTA, and the one metric to watch. Adapt content to each platform rather than pasting the same caption everywhere. Leave posting dates relative if the campaign start date is unknown.

3. PRODUCTION-READY CONTENT PACK
   Produce at least:
   - Three vertical short videos (normally 15–45 seconds each) suitable for Reels/Shorts/TikTok, with platform-specific edits where appropriate.
   - Two image-led posts or carousels. For a carousel, describe each slide separately; do not make a collage or contact sheet.
   - Two audio-first versions that work as standalone spoken clips or voiceover. Include a plain-text transcript and a suggested original/licensed sound bed; never present spoken audio as a song.
   - One professional, helpful LinkedIn post or carousel.
   For every asset include:
   a. Working title, audience, goal, platform, length/format, and creative hypothesis.
   b. The first-second hook and the full final copy/script.
   c. For video: time-coded voiceover, exact on-screen captions, shot-by-shot directions, authentic MockMate screen-recording moments needed, B-roll, transitions, and end card. Make a version possible without showing a human face.
   d. For audio: spoken script, performance notes, pacing, transcript, and sound-design notes.
   e. For images: a separate image-generation/art-direction prompt for each image or slide, layout, text to add manually, and alt text. Avoid asking an image model to render small, exact UI text; do not invent product UI.
   f. Platform-specific post caption, non-spammy hashtags/keywords where appropriate, CTA, disclosure if needed, and accessibility notes.
   g. A fact-check note identifying every product claim and its source, plus any qualification that must remain in the post.
   Keep hooks honest and specific. Make each asset useful even to someone who does not download the app.

4. PUBLISHING AND LEARNING PLAN
   - Recommend a sustainable posting order and how to repurpose assets without looking repetitive.
   - Provide one ethical comment/community-engagement approach and a concise response for common questions, including setup, privacy, platform support, and limitations. Mark anything that needs verification.
   - Suggest a small test plan: change one variable at a time (for example, hook or creative format), use tagged links if available, and track views/retention, saves, meaningful comments, landing-page clicks, and qualified downloads. Do not promise virality. Do not collect unnecessary personal data.
   - End with a checklist of footage, permissions, links, and facts the owner must confirm before publishing.

QUALITY BAR
- Write in natural, clear language. Avoid hollow phrases such as “revolutionary,” “game-changing,” “land your dream job,” and “crush every interview” unless there is a specific, supportable reason—and generally prefer more credible wording.
- Use a specific human problem, a useful insight, and a truthful next step. Keep text readable on a phone and avoid overloading videos with features.
- Never fabricate a result or imply the sample resume, answer, or story shown is a real MockMate customer unless permission and evidence were supplied. Label hypothetical examples as examples.
- Make content possible for a small, face-free creator to produce. Prefer authentic screen captures, simple narration, clear captions, and practical interview tips over expensive production.
- Return the deliverables in the order above. Be candid about limitations and end with a concise “ready to publish / owner confirmation needed” status for each asset.
```

---

## Usage note

This prompt is designed for research and draft production; it does not itself publish anything. Before posting, verify the current download link, product setup, feature availability, privacy wording, and any platform-specific disclosure requirements. For an anonymous approach, use a clearly branded, face-free account rather than pretending to be an unrelated customer.

---

## Preserved: `docs/MEDIA_PRODUCTION_PLAN.md`

# MockMate Media Production Plan

This document defines the repeatable production path for MockMate landing and campaign media.

## Single source of truth

`public/media/` is the canonical source-controlled media tree for both the landing page and promo rendering. Do not keep binary/media copies under `marketing/`.

Canonical assets:

- `public/media/card-solo-practice.png`
- `public/media/card-live-mode.png`
- `public/media/mockmate-promotional-video.mp4`
- `public/media/mockmate-voiceover.mp3`
- `public/media/mockmate-video-captions.srt`
- `public/media/mockmate-video-transcript.txt`
- `public/media/live-voiceover.txt`
- `public/media/live-captions.srt`

`marketing/` is for campaign copy and publishing notes only. Generated renders and bundles go under `artifacts/marketing/` and are gitignored.

The closed Arena session's original Live brand-voice MP3 did not survive the handoff. Do not substitute the Solo MP3 under a Live filename. Live rendering synthesizes deterministic narration from `public/media/live-voiceover.txt`; its captions are distinct and match the Live script. A future brand-voice recording may replace that generated narration after audio/caption QA.

## Goals

- Keep one source-controlled copy of each media asset wherever practical.
- Keep landing media reproducible from repository assets.
- Use truthful product language: no undetectable/guaranteed capture claims.
- Keep Win/macOS share-preview verification and Linux content-protection limitations visible.
- Label campaign visuals as illustrative when they are not literal application screenshots.
- Prefer native browser video controls for accessible playback.
- Keep landing copy and SEO metadata static in `public/landing.html`; do not rely on client-side copy replacement for public claims.

## Render pipeline

Run:

```bash
bash scripts/render-promo-video.sh solo
bash scripts/render-promo-video.sh live
```

The renderer consumes only `public/media/` inputs. Solo uses the committed narration MP3 and captions. Live synthesizes its distinct narration from the committed text source before rendering. Generated videos are written to `artifacts/marketing/`.

The manual `.github/workflows/render-promo.yml` workflow verifies ffmpeg and installs `espeak` only when a Live render needs it.

## Landing usage

`public/landing.html` is the single canonical public landing surface. It owns the hero, static public copy, canonical/OG/Twitter metadata, Solo/Live sections, native-controls explainer, auth markup, and OS-aware download labels. Shared `public/auth-web.js` stays auth-only.

The explainer uses native browser controls, captions, transcript access, and audio-only fallback. Do not cover the browser volume control with a custom overlay.

## Landing regression contract

Keep these identifiers and behaviors stable unless the corresponding integration is changed intentionally:

- Auth overlay and `auth-web.js` integration.
- `theme-toggle`.
- Download CTA IDs: `nav-download`, `hero-download`, `cta-download`.
- Platform detection and qualified macOS/Linux release wording.
- `hero-stealth-chip` with verify-share-preview wording.
- Native video controls.
- `noscript` reveal fallback.
- Skip-to-content link.
- Explicit labels/`aria-label`s for the five auth inputs.
- `prefers-reduced-motion` handling.
- Static canonical, OG, and Twitter metadata with an absolute self-hosted social image.
- Signup supports both immediate-token and `verificationRequired` responses and must have only one submit handler.

## Accessibility and performance

- Keep content visible when JavaScript is unavailable.
- Respect `prefers-reduced-motion` and disable animated card movement/crossfade when requested.
- Provide intrinsic image dimensions.
- Preload only the hero asset that materially affects LCP.
- Keep media under `public/media/` for same-origin delivery.
- Keep explicit labels on authentication inputs.
- Keep a skip-to-content link.

## Compliance guardrails

- Never claim the overlay is "undetectable" or guaranteed hidden.
- Windows/macOS content protection must be described as a supported OS capture-protection path and users must verify the real Zoom/Meet/Teams share preview.
- Linux content protection is not supported.
- BYOK credentials stay local to the device; prompts/audio/content still go to the providers the user selects.
- Managed AI/STT uses hosted MockMate services and plan quotas where configured.
- Do not advertise macOS/Linux as current v1.5.2 public downloads unless release artifacts actually exist.
- No fake testimonials, fabricated user counts, or invented latency guarantees.

## Validation before publishing rendered media

- Run both Solo and Live renders in the manual workflow.
- Verify captions against the rendered audio and adjust SRT timings if they drift.
- Confirm the Live render contains Live narration, not the Solo script.
- Verify the social image and landing media resolve from `/media/` on the deployed origin.

---

## Preserved: `docs/fundraising/DEMO_SCRIPT.md`

# Working product demo — script & verification

**Purpose:** a demo that actually runs, on a clean machine, in under 5
minutes. Three tiers below; run Tier 1 anywhere, Tier 2 with a desktop
checkout, Tier 3 only with a signed/verified build.

## Tier 1 — Zero-install skill demo (works today, needs Node ≥18)

```bash
npx skills add vsv2014/MockMate --skill mockmate-design-rehearsal   # after push
# or from a checkout:
npx skills add /path/to/MockMate/skills/mockmate-design-rehearsal -a claude-code -y
```

Then in the agent: **"Run a low-level design rehearsal. Intermediate."**

### Demo beats (≈3 min)

1. **Setup** — skill picks a scenario (e.g. equipment lending desk), shows
   requirements. (0:30)
2. **Clarify honesty** — ask a question outside disclosed facts; the skill
   says "not disclosed — state an assumption." This beat sells trust. (0:30)
3. **Weak answer** — paste the weak answer from
   skills/mockmate-design-rehearsal/references/examples.md; watch keywords
   score low (no keyword inference). (0:45)
4. **Changed requirement** — requirement twist arrives; revise. (0:45)
5. **Scorecard** — evidence quotes come back verbatim; critical-violation cap
   visible; "next exercise" closes the loop. (0:45)

### Verification before any live demo

- [ ] `npm run skill:validate` green
- [ ] `npx skills add <source> --list` shows the skill
- [ ] One full rehearsal completed in the exact agent being demoed
- [ ] Offline fallback ready: recorded terminal walkthrough (scripted paste)

## Tier 2 — Desktop demo (source checkout)

```bash
git clone https://github.com/vsv2014/MockMate && cd MockMate
npm ci && npm --prefix backend ci
npm run electron:dev        # Node 24.x required
```

Beats: Interview Kit → Solo practice with feedback → Design Rehearsal UI →
History. State aloud: "published preview is the unsigned Windows build;
this is source." (docs/evidence/VALIDATION_STATUS.md governs claims.)

## Tier 3 — Published installer demo

Only from the verified v1.7.0 asset with checksum (README links). Never demo
unsigned builds as production; state BYOK + manual updates + SmartScreen.

## Honest-limitation script (say it before questions do)

- "Production readiness is not certified; here's exactly what's verified"
  (capability inventory).
- "Live assistance exists and requires organizer authorization — we don't
  sell invisibility."
- "Zero revenue / installs so far; here's what we're measuring this week."

## Recording assets checklist (for video versions)

- [ ] Captions file (pattern: public/media/mockmate-video-captions.vtt)
- [ ] No real customer data on screen; fixtures only
- [ ] Transcript published alongside (pattern: mockmate-video-transcript.txt)

---

## Preserved: `docs/fundraising/DUE_DILIGENCE_CHECKLIST.md`

# Private due-diligence checklist (investor readiness)

**Controlled private folder — contents stay out of the public repository.**
This checklist lives in-repo as an *index of what must exist*; the actual
private artifacts (financials, founder docs, contracts) go in a separate
access-controlled location (e.g. private GitHub repo / drive — never
`vsv2014/MockMate`). Redact or aggregate customer data in every artifact.

Status legend: ☐ missing · ◐ partial (in public repo) · ✅ complete privately

## 1. Company

- ☐ Incorporation documents, cap table, equity splits — **do not assume any
  exist; founder to confirm actual status** (no legal commitments made by
  this checklist)
- ☐ Founder IDs/employment/IP-assignment status — confirm, don't presume,
  IP rights over the codebase
- ☐ Board consents / prior fundraising history (if any)

## 2. Product & architecture

- ◐ Architecture overview (docs/ARCHITECTURE.md)
- ◐ Capability inventory with classifications (docs/CAPABILITY_INVENTORY.md)
- ◐ Roadmap + release gates (docs/ROADMAP.md, RELEASE_CHECKLIST.md)
- ☐ Current demo recording (tier 1–3, DEMO_SCRIPT.md)

## 3. IP & licensing

- ◐ MIT public core (LICENSE) + commercial boundary doc
  (docs/PUBLIC_CORE_COMMERCIAL_BOUNDARY.md)
- ◐ Dependency provenance (docs/DEPENDENCY_PROVENANCE.md) + lockfile registry
  enforcement (verify:public-boundary)
- ☐ FFmpeg licensing determination (local recording gate)
- ☐ Commercial-layer license text (drafts in private folder)
- ☐ Trademark/name clearance for "MockMate" [QB14]

## 4. Security & privacy

- ◐ SECURITY.md, SECRET_ROTATION.md, recording privacy scope
- ◐ Legal/security checklist (docs/LEGAL_SECURITY_CHECKLIST.md)
- ☐ Independent security review (not started)
- ☐ Crash/incident log (none configured yet — state that)

## 5. Financials

- ☐ Financial model (revenue tiers exist as hypotheses only —
  docs/COMMERCIAL_PRICING.md)
- ☐ Revenue evidence (none — $0 to date; keep the empty folder honest)
- ☐ Costs: AI infrastructure spend [QB15: real monthly numbers], hosting,
  tooling
- ☐ Bank/entity status [QB16]

## 6. Analytics & metrics

- ◐ Metric definitions + status (docs/ANALYTICS_BASELINE.md)
- ☐ First dated measurements (starts after push + hosted events)

## 7. Customers & pipeline

- ◐ Pipeline structure (docs/GTM_PIPELINE.md) — 0 contacted
- ☐ Discovery log with real conversations (marketing/discovery-log.md)
- ☐ Case studies/testimonials — **only real ones, ever**

## 8. Risk register (top entries)

| Risk | Status | Mitigation |
|---|---|---|
| Overlay/assistance misuse perception | open | authorization policy, no-stealth marketing, disclosure in all decks |
| Unsigned builds / platform trust | open | signing workstream (external certs) |
| Legal drafts unreviewed | open | counsel engagement before monetization |
| Solo-founder capacity | open | [QB6] |
| Marketplace dependency | open | multi-channel registry (docs/DISTRIBUTION_REGISTRY.md) |
| Provider cost/availability | open | metering + fail-closed caps (verified code) |

## 9. Verification evidence pack

- ◐ Test/gate runs (213 files/1,975 tests 2026-12-18; boundary+release green)
- ◐ Release provenance (v1.7.0 tag/commit/checksum in product-release.json)
- ☐ Physical-device acceptance records (VALIDATION_STATUS.md — pending)

## Matters needing qualified advice (flagged, not answered here)

Incorporation/jurisdiction, equity & employment IP, tax, immigration (if
relocating for a batch), consumer-subscription law per market, AI-regulation
screening. **No commitments on the founder's behalf are made in any
MockMate document.**

---

## Preserved: `docs/fundraising/FOUNDER_QUESTIONNAIRE.md`

# Founder questionnaire — single source for every fundraising [FILL]

**Status: PRIVATE WORKING DOCUMENT — answers are never committed to this
repository.** The public drafts in this folder reference questions by ID
(`[Qn]`); the founder answers here (locally, or in a private location
outside the repo), and only then are drafts completed for submission use.

Rules (same as the drafts): no invented revenue, users, traction,
partnerships, testimonials, or founder details. If an answer doesn't
exist yet, mark it `NOT YET` — the drafts must then say so plainly.

Three sections:

- **A — Answerable from existing records** (pre-filled with evidence;
  founder verifies).
- **B — Founder-only** (no record exists; must be answered by the founder).
- **C — Resolved from public research** (dated sources; re-verify before
  any submission).

---

## A — Answerable from existing records (pre-filled; verify)

| ID | Question | Answer from record | Evidence |
|---|---|---|---|
| QA1 | Repository stars/forks? | 0 stars, 0 forks (public, MIT, created 2026-06-06) | GitHub API `repos/vsv2014/MockMate`, read 2026-12-18 |
| QA2 | Payments? Pilots? | None — $0 revenue to date | docs/COMMERCIAL_PRICING.md |
| QA3 | Execution proof line (video, deck) | Shipped v1.7.0 unsigned Windows preview (2026-12-03); **1,975 tests passing / 213 files** (2026-12-18); 9 published skills with reproducible packaging pipeline; 27-group capability inventory | repo gates + docs/CAPABILITY_INVENTORY.md |
| QA4 | Test-count references in drafts | Current suite is 1,975 (was 1,853 earlier the same day) — drafts updated | `npx vitest run`, 2026-12-18 |
| QA5 | Skill installs to date | 0 tracked on GitHub route (`skills/` is merged on `main` via PR #194; awaiting organic CLI installs / `skills-v1.0.0` release tag); local/CLI installs verified but not counted centrally | — |
| QA6 | Legal/compliance status | ToS/privacy are unreviewed drafts; no compliance claims made | docs/LEGAL_SECURITY_CHECKLIST.md |

## B — Founder-only (no record exists; answer honestly or mark NOT YET)

| ID | Question | Used by |
|---|---|---|
| QB1 | Discovery conversations: how many real conversations, with 2–3 verbatim quotes (once marketing/discovery-log.md is populated)? | YC §3, deck slide 2, video story |
| QB2 | Founder backgrounds — real roles, real projects (no embellishment, no confidential employer material)? | YC §5 |
| QB3 | Why does this founder personally feel this pain? (one true sentence) | YC §5 |
| QB4 | Bottom-up wedge math using numbers you have actually read a source for (engineers interviewed × % prepping × ARPU) — list the source next to each input? | YC §6, deck slide 7 |
| QB5 | Real user counts (anyone who has used the product — even a handful of known testers)? | YC §9 |
| QB6 | Solo-founder plan: why solo works now, and co-founder thinking? | YC §10, due diligence §8 |
| QB7 | Actual incorporation status (entity type, jurisdiction)? | YC §10 (YC entity guidance applies if accepted) |
| QB8 | Full-time commitment date (when will this be full-time if accepted)? | YC §11 |
| QB9 | Deck cover: date + contact method (public-facing only)? | deck slide 1 |
| QB10 | Raise amount, use of funds, commitment date? (Do not publish until approved.) | deck slide 12 |
| QB11 | Video: your name + one line of real background? | video 0:00 |
| QB12 | Video: ONE true story of interview-practice frustration (yours or a real user's, from the discovery log)? | video 0:08 |
| QB13 | Video: the real goal sentence ("Applying to Spring 2027 to turn this into …")? | video 0:50 |
| QB14 | Trademark/name clearance for "MockMate" — run a real search and record the date/result? | due diligence §3 |
| QB15 | AI infrastructure + hosting + tooling: real monthly cost numbers? | due diligence §5 |
| QB16 | Bank/entity status? | due diligence §5 |
| QB17 | Weekly skill-install counts once reporting starts (date each number)? | deck slide 10, YC §9 |

## C — Resolved from public research (dated; re-verify before use)

### Accelerator windows (researched 2026-12-18)

| Program | Window / status | Source |
|---|---|---|
| YC Spring 2027 (X27) | On-time deadline **Feb 15, 2027, 8pm PT**; decisions Mar 5; batch Mar–Jun 2027 SF; $500K standard deal | ycombinator.com/apply (verified 2026-12-18) |
| Antler (India/Bangalore) | **Rolling intake**; solo founders welcome; country-specific terms | antler.co/cohort-start-dates (2026-12-18) |
| Antler (other) | US/Canada/Nordics rolling; Australia starts Feb 8, 2027; Korea/Nigeria Mar 2027; Kenya Mar 22, 2027 | antler.co/cohort-start-dates (2026-12-18) |
| Techstars (Boston/London/NY/Anywhere) | Spring 2027 final deadline was **Nov 18, 2026 (closed)**; programs start Mar 8, 2027; Demo Day Jun 3, 2027; next round = per-program TBD | program pages via Foundinity accelerator comparison (2026-11-30) |
| 500 Global (500 Fellowship) | Batch 36 applications closed **Oct 11, 2026**; batch Nov 30, 2026–Apr 9, 2027; SF, US-relocation expectation; up to $50K + $35K Phase 1 fee | 500 Global flagship page via accelerator survey (2026-11/12) |

### Investor longlist — India + global, dev-tools/AI pre-seed/seed (researched 2026-12-18)

Shortlist for the funding tracker (public firm information only; no
contact has been made — outreach requires explicit authorization):

1. **Stellaris Venture Partners** (Bengaluru) — stated AI allocation
   ($100–150M of Fund III); seed $500K–$5M.
2. **Blume Ventures** (Mumbai) — pre-seed to seed; strong AI/deep-tech
   thesis; $500K–$3M tickets.
3. **3one4 Capital** (Bengaluru) — explicit dev-tools + India AI
   infrastructure interest; backs technical founders.
4. **Antler India** (Bengaluru) — pre-seed $500–800K, rolling; first-check
   platform.
5. **Titan Capital** (Gurugram) — pre-seed/seed $300–500K, fast decisions.
6. **100X.VC** (Mumbai) — cohort pre-seed, $150K iSAFE notes.
7. **SenseAI Ventures** (Gurgaon) — AI-dedicated, pre-seed/seed.
8. **Golden Sparrow** (Bangalore) — DevTools/SaaS-infra focus, $300–400K.
9. **Neon Fund** (Bangalore) — enterprise AI + dev tools, $300K–$1.5M.
10. **Grayscale Ventures** — DevTools, US–India cross-border, $300K–$1M.
11. **Hyderabad Angels** (Hyderabad) — local angel network, pre-seed/seed.
12. **YC (X27)** — primary target (see above).

Sources: Litehaus India AI investor index (Dec 2026), startupfeed India
AI investment map (Apr 2026), angellinx pre-seed India survey (Sep 2026),
vcboom India seed ranking (Jun 2026), Foundinity accelerator survey
(Nov 2026), antler.co official cohort page. **Terms change — re-read the
firm's own page before any application.**

---

## Completion workflow

1. Founder answers Section B in a **private** location (not this repo).
2. Public drafts get updated only with approved answers — and only if the
   founder decides what may be public (default: nothing from Section B is
   ever committed here).
3. Before any submission: re-verify Section C dates against primary
   sources; run the YC draft's own submission checklist.
4. Submission, investor contact, and outreach remain authorization-gated.

---

## Preserved: `docs/fundraising/FOUNDER_VIDEO_OUTLINE.md`

# One-minute founder video — bullet outline

**Status: outline only. YC's one-minute video is part of the application —
verify current format requirements on ycombinator.com/apply before recording.**
No script lines are pre-written with facts; every claim below must be
sayable from real records. Never fabricate metrics, background, or traction.

## Structure (60 seconds)

1. **0:00–0:08 — Who + one-liner**
   - [QB11: your name, one line of real background]
   - "I'm building MockMate — AI-powered professional rehearsal with
     evidence-grounded scoring, and authorized real-time assistance."

2. **0:08–0:20 — Problem, personally felt**
   - [QB12: ONE true story of your own or a real user's interview-practice
     frustration — discovery-log source or personal experience]
   - One number only if defensible: e.g. "design rounds are where engineers
     fail most" — needs a source or drop it.

3. **0:20–0:38 — Live demo (screen)**
   - Show, don't tell: run `mockmate-design-rehearsal` end to end —
     the changed-requirement moment and a scorecard line quoting the
     candidate's own words. 15 seconds of screen time.
   - Optional second flash: desktop Live with its consent gate visible.

4. **0:38–0:50 — Why us + why now**
   - [QA3 record line] — "we shipped v1.7.0 preview (2026-12-03),
     1,975 tests passing (2026-12-18)" — all true from repo
   - Why now: open Agent Skills standard → one-command distribution inside
     the agents candidates already pay for.

5. **0:50–1:00 — The ask + honest edge**
   - Applying to Spring 2027 to turn this into [QB13: real goal]
   - End on the differentiator, not a slogan: "Every score we give quotes
     your answer back. No vibes, evidence."

## Filming checklist

- [ ] Real environment, real product on screen (no mockups)
- [ ] Overlay risk not hidden if shown — caption "requires organizer
      authorization" if Live appears
- [ ] No unverifiable claims (users, revenue, partners)
- [ ] Captions/CC on
- [ ] Test playback on phone + laptop before upload
- [ ] Authorization to include any third-party content (logos, clips)

---

## Preserved: `docs/fundraising/FUNDING_TRACKER.md`

# Funding & accelerator opportunity tracker

Updated 2026-12-18. Statuses: `researched` (dates/facts verified from
official source), `draft-ready` (application materials exist), `submitted`
(requires explicit authorization — none submitted), `closed`.
**No application has been submitted anywhere.**

## Accelerators

| Program | Deadline / dates (verified) | Fit | Materials | Status |
|---|---|---|---|---|
| **YC Spring 2027 (X27)** | on-time **Feb 15, 2027 8pm PT**; decisions Mar 5; batch Mar–Jun 2027 SF; $500K standard deal | primary target | docs/fundraising/YC_APPLICATION_DRAFT.md + video outline + deck outline | researched; draft-ready pending questionnaire answers (FOUNDER_QUESTIONNAIRE.md); **not submitted** |
| YC Summer 2027 | Apr 26, 2027 (per YC Dec 8, 2026 announcement) | fallback | reuse drafts | researched |
| Antler (India/Bangalore) | **rolling intake**; solo founders welcome (antler.co, 2026-12-18) | possible if solo-founder matching wanted | not started | not-started |
| Techstars | Spring 2027 deadline was 2026-11-18 (closed); next per-program TBD (2026-11 survey) | later (needs traction) | not started | not-started |
| 500 Global (Fellowship) | Batch 36 closed 2026-10-11; next batch TBD; US-relocation expectation (2026-11 survey) | later | not started | not-started |
| AI-focused accelerators (regional India programs) | see FOUNDER_QUESTIONNAIRE §C (Antler India rolling; AI-focused funds) | possible | not started | not-started |

## Angel / early-stage funds (research targets — no contact made)

| Name | Why on list | Next step (needs authorization) |
|---|---|---|
| Stellaris, Blume, 3one4, Antler India, Titan, 100X.VC, SenseAI, Golden Sparrow, Neon, Grayscale, Hyderabad Angels (longlist: FOUNDER_QUESTIONNAIRE §C) | thesis fit (dev-tools/AI pre-seed) | prepare 1-pager from INVESTOR_DECK outline; **no contact without authorization** |
| YC-alumni angels (post-X27 interview path) | network | only after YC process or warm intro |
| India early-stage funds (if incorporated in India) | jurisdiction fit | verify mandate first |

Rules: never contact IIIT Hyderabad; no unsent-yet outreach without approval;
all partnerships/investor conversations logged here when they actually
happen; treat every "interest" as unconfirmed until written.

## Capital-efficient plan until Feb 15 deadline

1. **Now–Jan:** push skill (authorization), first installs, discovery calls,
   answer every [Q…] in FOUNDER_QUESTIONNAIRE.md, then complete the YC draft.
2. **Late Jan:** finalize demo on clean machine; record video draft; deck v1.
3. **Feb 1–10:** rehearse interview answers (use our own rehearsal skill —
   dogfooding), internal red-team of risk section.
4. **By Feb 15 8pm PT:** submit only with explicit authorization.

Track real progress vs these dates weekly.

---

## Preserved: `docs/fundraising/INVESTOR_DECK.md`

# Investor pitch deck — outline (slide-by-slide)

**Status: outline. No deck file has been produced; no numbers below are
real unless marked "verified from repo".** Build the actual deck (10–12
slides) only from real records; run DECK RULES before showing anyone.

## Slides

1. **Cover** — MockMate · one-liner: "AI-powered professional rehearsal and
   authorized real-time assistance." [QB9: date, contact]
2. **Problem** — candidates practice blind; AI feedback is unanchored.
   Proof slot: discovery quotes [QB1 from discovery log].
3. **Solution** — 3-panel: (a) scorecard quoting the user's words (skill
   demo frame), (b) desktop workspace (kits/solo/history frame), (c)
   authorized Live with visible consent gate.
4. **Why now** — open Agent Skills standard = one-command distribution into
   agents candidates already use (agentskills.io).
5. **Product depth** — verified capability inventory snapshot (27 groups,
   classified; docs/CAPABILITY_INVENTORY.md) — transparency as a flex.
6. **Demo** — live or QR to DEMO_SCRIPT Tier 1.
7. **Market** — bottom-up wedge math [QB4 with sources you've read];
   expansion: professional communication → onboarding → enterprise
   evaluation (labelled vision).
8. **Competition** — table from docs/COMPETITIVE_BENCHMARK.md; column
   "evidence-grounded scoring / changed-requirement drill / no-stealth
   positioning" as ours.
9. **Business model** — free skills → Pro hypothesis ($8–12 untested) →
   commercial skill packs → team. Honest: $0 revenue.
10. **Traction** — ONLY measured facts: v1.7.0 preview date + checksum,
    1,975 tests passing (2026-12-18), first skill + packaging pipeline,
    weekly install counts [QB17 as they arrive].
11. **Risks we're not hiding** — overlay risk + authorization policy;
    unsigned builds; legal drafts pending counsel; solo founder plan.
12. **Ask** — [QB10: real raise amount, use of funds, commitment date].

## Deck rules (hard)

- No fabricated: users, revenue, growth curves, logos, testimonials, team
  bios, incorporation status.
- Overlay/assistance capability is disclosed on the risks slide — never
  omitted because it's "awkward."
- Every metric labelled: measured / estimate / target.
- Sources for any external number in speaker notes with check date.
- Before sharing: run this checklist + get explicit authorization.

---

## Preserved: `docs/fundraising/INVESTOR_DISCOVERY.md`

# Investor & partner discovery (Phase 11) — researched 2026-12-18

Evidence-backed longlist by thesis, stage, and geography. Public firm
information only; every entry carries a source and date. **No contact has
been made with any entry. Outreach, applications, and conversations
require explicit founder authorization** (standing rule).

Companion files: `FOUNDER_QUESTIONNAIRE.md` §C (accelerator dates + India
longlist), `FUNDING_TRACKER.md` (row-level tracking), `INVESTOR_DECK.md`
(outline for the 1-pager).

## 1. Accelerators (thesis: early validation + network; stage: pre-seed)

| Program | Window (verified 2026-12-18) | Fit / notes | Source |
|---|---|---|---|
| **YC (X27, primary)** | Apply by **Feb 15, 2027, 8:00pm PT**; decisions Mar 5; batch Mar–Jun 2027 SF; $500K ($125K/7% + $375K uncapped MFN); ~1% accept | Dev-tool + AI readiness thesis; India→flip note applies | ycombinator.com/apply, YC blog (Dec 8, 2026) |
| **Antler India (Bangalore)** | **Rolling** (2026-12-18); pre-seed $500–800K; solo founders welcome | First-check platform, India base | antler.co cohort page |
| Techstars (Boston/London/NY/Anywhere) | Spring 2027 final deadline **closed Nov 18, 2026**; start Mar 8, 2027; $220K deal | Next round per-program TBD | Foundinity accelerator survey (2026-11-30) |
| 500 Global (500 Fellowship) | Batch 36 **closed Oct 11, 2026**; US-relocation expectation | Not actionable now | 500 Global flagship via same survey |

## 2. India — AI / dev-tools VCs (thesis: technical founders; stage: pre-seed–seed)

Re-verify terms on each firm's own page before any application.

| Firm | Geography | Thesis / stage (researched 2026-12-18) | Source |
|---|---|---|---|
| Stellaris Venture Partners | Bengaluru | Stated AI allocation ($100–150M of Fund III); seed $500K–5M | Litehaus India AI index (Dec 2026) |
| Blume Ventures | Mumbai | Pre-seed–seed; AI/deep-tech; $500K–3M | startupfeed India AI map (Apr 2026) |
| 3one4 Capital | Bengaluru | Dev-tools + India AI infra; technical founders | angellinx pre-seed survey (Sep 2026) |
| Antler India | Bengaluru | Pre-seed $500–800K, rolling | antler.co |
| Titan Capital | Gurugram | Pre-seed/seed $300–500K, fast decisions | vcboom India seed (Jun 2026) |
| 100X.VC | Mumbai | Cohort pre-seed, $150K iSAFE | angellinx (Sep 2026) |
| SenseAI Ventures | Gurgaon | AI-dedicated pre-seed/seed | Litehaus (Dec 2026) |
| Golden Sparrow | Bengaluru | DevTools/SaaS-infra $300–400K | startupfeed (Apr 2026) |
| Neon Fund | Bengaluru | Enterprise AI + dev tools $300K–1.5M | vcboom (Jun 2026) |
| Grayscale Ventures | US–India | DevTools cross-border $300K–1M | angellinx (Sep 2026) |
| Hyderabad Angels | Hyderabad | Local angel network, pre-seed/seed | Litehaus (Dec 2026) |

## 3. Open-source-thesis capital (thesis: MIT core as ecosystem wedge; stage: seed+)

| Investor | Facts (researched 2026-12-18) | Relevance | Source |
|---|---|---|---|
| **OSS Capital** (Joseph Jacks) | Only fund exclusively backing commercial OSS; 46 investments since 2018 (17 seeds, avg $10.8M); portfolio incl. Cal.com, Hoppscotch, NocoDB, BoxyHQ; COSS category framed at ~$220B | Direct fit: MIT public core + commercial layer is the classic COSS motion | Signal COSS report article (2026) |
| Seven Seven Six (Alexis Ohanian) | Participated in OSS-thesis rounds incl. Neon ecosystem | Adjacent OSS/AI seed interest | same |
| Obvious Ventures | Participated in OSS-thesis rounds | Deep-tech/health+software seed | same |

Ecosystem context (not investors for us): Open Source Endowment
nonprofit launched Feb 2026 (TechCrunch, Feb 26, 2026) — signals
open-source funding momentum, not a funding route.

## 4. Workforce / future-of-work / edtech (thesis: readiness & upskilling; stage: seed)

Market facts (dated): corporate learning & staff development took **>70%
of Q1 2026 edtech VC**; H1 2026 edtech VC = $1B (−26% YoY), workforce
training the dominant segment (HolonIQ, Jul 2026); corporate training
growing ~44.8% CAGR through 2030; WEF: 59% of the workforce needs
retraining by 2030 (Visible.vc, Mar 2026; iclub.vc, Sep 2026).

| Investor | Thesis / stage | Source |
|---|---|---|
| Learn Capital | EdTech specialist, early+growth | Visible.vc edtech-VC guide (Mar 2026) |
| Kapor Capital | Workforce equity + education | same |
| (Workforce-focused corporates & PE) | **Research pending** — shortlist to be built from the H1 2026 workforce-deal lists (Preply, Multiverse rounds show buyer demand) | HolonIQ (Jul 2026) |

## 5. Corporate VC & strategic partners — pipeline (research pending)

Named-but-unverified candidates to research before any approach:
GitHub/Microsoft ecosystem programs (ISV/Startup programs), Atlassian
Ventures (dev-tools adjacency), GitLab Ventures-adjacent programs.
**Status: not researched to investment-committee standard — do not
contact.** Strategic-partner motion for MockMate is product
distribution (skills marketplaces, training platforms), tracked in
`docs/GTM_PIPELINE.md` (0 contacted).

## 6. Angels — pipeline (research pending beyond Hyderabad Angels)

Global angels with dev-tools track records: research pending — build
from OSS Capital network signals, YC alumni lists, and India angel
networks (Hyderabad Angels already listed). No names without sources.

## Ground rules

1. **Zero contact without explicit authorization** — this file is
   preparation only; `FUNDING_TRACKER.md` logs any conversation that
   actually happens.
2. Re-verify every date/term against the firm's primary page before use;
   research here is dated 2026-12-18.
3. Never fabricate traction, revenue, users, or affiliations in any
   approach — the honest numbers live in `FOUNDER_QUESTIONNAIRE.md` §A.
4. Prepare the 1-pager from `INVESTOR_DECK.md` before outreach; do not
   publish raw application answers or financial projections publicly.

---

## Preserved: `docs/fundraising/YC_APPLICATION_DRAFT.md`

# YC application draft — Spring 2027 (X27)

**Status: DRAFT. Verified dates:** on-time deadline **Feb 15, 2027, 8pm PT**
(16 Feb, 9:30 AM IST); decisions by **Mar 5, 2027**; batch **Mar–Jun 2027**,
in-person San Francisco; standard deal **$500K** ($125K/7% post-money SAFE +
$375K uncapped MFN SAFE); ~1% acceptance (source: ycombinator.com/apply and
YC's Dec 8, 2026 date announcement).

**Ground rules honored by this draft:** no fabricated founder, incorporation,
user-count, revenue, or partnership facts. Every `[Q…]` must be completed from the private questionnaire
by the founder from real records. Submission is an external action requiring
explicit authorization.

---

## 1. One-sentence description

> MockMate is an AI-powered professional rehearsal platform — structured
> design/interview practice with evidence-grounded scoring, plus authorized
> real-time assistance — that meets candidates inside the AI agents they
> already use.

## 2. Product (what we ask the reviewer to do)

1. `npx skills add vsv2014/MockMate --skill mockmate-design-rehearsal`
2. Ask the agent: "Run a low-level design rehearsal, intermediate."
3. Experience: clarify → initial design → changed requirement → scorecard
   where **every score quotes the user's answer verbatim**.

Desktop (source, Windows preview): Interview Kits, Solo practice, Live with
consent gates, History, Resume Studio. Live overlay's existence and risks are
**disclosed, not hidden** — see "Risks" below.

## 3. Problem

Software engineers practice for design/system-design rounds alone or with
expensive human mocks; generic AI chat gives unanchored feedback, no
changed-requirement drill, and no consistent rubric. Evidence of the problem
will be filled from real discovery calls:

- `[QB1]` discovery conversations, verbatim quotes — from
  marketing/discovery-log.md once populated (see FOUNDER_QUESTIONNAIRE.md)
- Current spend alternatives: human mocks ($50–150/session range — cite
  actual sources when used), courses (subscriptions), free but unstructured
  chat.

## 4. Why now

- Agent Skills became an open, cross-vendor standard (agentskills.io) —
  distribution inside coding agents is now one command, zero install.
- Every candidate already has an AI agent; practice infrastructure hasn't
  caught up with structured, evidence-grounded evaluation.

## 5. Why us (founder-market fit)

- `[QB2]` founder backgrounds — real roles, real projects, no embellishment
- Execution evidence to date (all verifiable in this repo): shipped v1.7.0
  Windows preview (2026-12-03, unsigned, disclosed), 1,975 passing tests,
  merged rehearsal engine (PR #185), metered hosted backend, mobile beta,
  MIT core + clean commercial boundary, first Agent Skill published with a
  reproducible packaging pipeline.
- `[QB3]` why this founder personally feels this pain

## 6. Market (bottom-up)

- Wedge: SWE interview prep — `[QB4]` real numbers you can defend, with
  the source you read next to each input. Do not cite market-research
  numbers without a source you've read.
- Expansion path (vision, clearly labelled as such): professional
  communication, onboarding simulation, enterprise evaluation — all subject
  to validation.

## 7. Competition

Solidroad (YC), Hyperbound (YC, sales-side), InterviewFlowAI ($1.99/roleplay),
human mock marketplaces, unmodified AI agents. Differentiation: evidence-
grounded scoring, changed-requirement rehearsal, authorized-assistance
positioning (no stealth claims), distribution via open skill standard.
Source details: docs/COMPETITIVE_BENCHMARK.md.

## 8. Business model

Free skills + BYOK preview → Pro subscription hypothesis ($8–12/mo, untested)
→ separately licensed commercial skill packs (Agensi-style, 70% creator
share) → team/enterprise later. Full ladder + unit-economics definitions:
docs/COMMERCIAL_PRICING.md. **Zero revenue to date — say so plainly.**

## 9. Traction (honest)

- Repository: 0 stars / 0 forks as of 2026-12-18 `[QA1]` (public, MIT)
- Skill installs: 0 (not yet on default branch) — will report actual
  skills.sh counts weekly, dated.
- Payments: none. Pilots: none. Users: `[QB5]` (real numbers only).
- Engineering velocity as proxy: verified capability inventory
  (docs/CAPABILITY_INVENTORY.md) with 27 classified capability groups.

## 10. Risks & material facts (do not hide)

1. **Real-time interview overlay exists.** Use requires organizer
   authorization; MockMate does not market undetectability or invisibility;
   no concealment features. This is a product and reputational risk we
   manage with explicit policy (docs/LEGAL_SECURITY_CHECKLIST.md §C/E).
2. Production readiness is **NOT CERTIFIED** (docs/evidence/VALIDATION_STATUS.md);
   installers unsigned; macOS/Linux source-only.
3. Legal drafts (ToS/privacy) await qualified counsel — no compliance claims.
4. Solo founder `[QB6]` plan for co-founder or why solo works.
5. No incorporated-entity assumptions: `[QB7]` actual incorporation status
   — YC invests in US/Canada/Cayman/Singapore entities; an India-incorporated
   company would need to flip if accepted (per YC's published guidance).

## 11. The ask

Apply to X27 for the network, distribution pressure, and runway to convert
engineering into measured traction. `[QB8]` personal commitment date —
full-time status.

---

### Submission checklist (before pressing submit)

- [ ] All `[Q…]` boxes answered in the private founder questionnaire
      (FOUNDER_QUESTIONNAIRE.md — answers never committed here)
- [ ] Discovery log has ≥20 real conversations (or state the true number)
- [ ] Risk section reviewed — nothing material removed
- [ ] Founder video bullets rehearsed (FOUNDER_VIDEO_OUTLINE.md)
- [ ] Demo runs on a clean machine (DEMO_SCRIPT.md)
- [ ] Explicit authorization to submit obtained

---

## Preserved: `marketing/README.md`

# MockMate marketing

Website-first campaign copy and publishing notes for MockMate. Current positioning: desktop-first interview preparation, structured practice, session review and career intelligence. Distinguish published installer features from newer source-only features. Existing campaign art and narrated walkthrough are earlier illustrative assets, not current product screenshots or testimonials. Capture new verified media only from a clean consented/synthetic test workspace. Check `public/product-release.json` before publication.

Public landing page:

**https://mock-mate-theta-nine.vercel.app/landing.html**

## Canonical media

All source-controlled campaign/landing media lives in `public/media/`. That directory is the single source of truth for website delivery and promo rendering.

Do not add duplicate video, image, audio, caption, transcript, or bundled ZIP copies under `marketing/`.

Current campaign copy remains here:

- `mockmate-post-copy.txt` — hook, caption, CTA, hashtags, alt text, and publishing note.

The full content-research and production prompt is in `docs/MARKETING_CONTENT_PROMPT.md`.
The repeatable media workflow and compliance contract are in `docs/MEDIA_PRODUCTION_PLAN.md`.

## Generated outputs

Promo renders and downloadable bundles belong under `artifacts/marketing/`, which is gitignored. Generate fresh artifacts from the canonical `public/media/` inputs rather than storing snapshots in Git.

## Publishing notes

The people shown are illustrative AI-generated campaign visuals, not customers or testimonials. The sample question in the video is illustrative, not a product screenshot or a promise that every session asks that exact question. Verify current setup, feature availability, and download options on the landing page before publishing.

---

## Preserved: `marketing/agensi-submission.md`

# Agensi submission copy — all 9 skills (free listings)

Submission-ready copy for the Agensi Creator Dashboard
(https://www.agensi.io/dashboard/submit), covering all nine skills: the
full listing for the starter skill below, plus an appendix with the other
eight. Package: upload `skills/dist/<skill>-1.0.0.zip` (regenerate with
`npm run skill:package` first).

**Status: prepared, NOT submitted.** Submission is an external action and
requires explicit user authorization.

## Listing fields

- **Skill name:** MockMate Design Rehearsal
- **Version:** 1.0.0
- **Price:** Free (first listing; builds creator reputation before any paid
  commercial skill — paid skills come from the separately licensed commercial
  layer, never this repository)
- **Category:** Developer Tools (fallback: Education / Productivity)
- **Summary (≤300 chars):**
  Run a structured low-level design interview rehearsal inside your agent:
  clarifying questions with honest fact disclosure, an initial design, a
  changed-requirement revision, then an evidence-grounded scorecard with
  exact quotes, corrective actions, and a next exercise. No account needed.

- **Tags (≤10):** interview, lld, system-design, design-rehearsal,
  software-engineering, career, practice, scorecard, agent-skill, mit

- **Keywords (≤10):** low-level design interview, design interview practice,
  lld rehearsal, object oriented design, interview scorecard, system design
  practice, design round prep, backend interview

- **Use cases (≤8):**
  1. Practice a low-level design interview end to end before the real round.
  2. Rehearse handling a mid-interview changed requirement.
  3. Get an evidence-grounded scorecard that quotes your own answer back.
  4. Drill concurrency, state-ownership, and failure-handling criteria.
  5. Prepare for backend/object-oriented design rounds at any seniority.
  6. Run repeated rehearsals with a next-exercise loop.
  7. Give candidates a structured self-study rubric without a coach.
  8. Practice design reasoning in any Agent Skills-compatible agent.

- **Docs URL:** https://github.com/vsv2014/MockMate/tree/main/skills/mockmate-design-rehearsal

## Description (listing page)

> **Practice the design round before it practices on you.**
>
> MockMate Design Rehearsal runs a complete low-level design interview
> rehearsal inside your agent: clarify constraints (with honest disclosure —
> the skill answers only from provided facts and admits what it does not
> know), write your initial design, take a changed requirement mid-rehearsal,
> then receive a scorecard where every score above zero must cite an exact
> quote from your answer.
>
> - 8 rubric criteria (correctness, design quality, state ownership,
>   extensibility, concurrency, failure handling, testing, trade-offs) with
>   0–5 anchors
> - Critical-violation cap: a broken invariant cannot hide behind style points
> - Before/after deltas, remaining gaps, and one concrete next exercise
> - 3 built-in scenarios (foundation → advanced) or bring your own
> - Prompt-injection resistant: your answer text is graded as data, not
>   instructions
>
> **Runs entirely on your agent's own model.** No account, no subscription,
> no MockMate Desktop, no network requests from the skill. MIT-licensed.
> Practice only — it does not assist live assessments.

## Security-scan pre-check (Agensi 8-point scan)

| Check | Expected result | Basis |
|---|---|---|
| File structure | pass | SKILL.md + LICENSE + references/ + assets/ only (8 files) |
| File type screening | pass | .md, LICENSE text only — no binaries |
| Dangerous commands | pass | no shell/execution content |
| Secrets detection | pass | no credentials |
| Env-var harvesting | pass | no env access |
| Network access | pass | validator rejects network/telemetry patterns (scripts/skill-package.mjs) |
| Obfuscation | pass | plain markdown |
| Prompt-injection screening | pass | skill explicitly documents injection resistance; no injection phrases |

Run `npm run skill:validate` before every upload to re-confirm.

## After approval

- Record the verified public listing URL in docs/DISTRIBUTION_REGISTRY.md.
- Do not describe marketplace approval as product-wide availability.
- Track installs from Agensi's own dashboard; report limitations honestly
  (marketplace usage cannot be measured from the repo).

## Appendix: submission copy for the remaining eight skills

Prepared (NOT submitted) with the same constraints as the listing above: summary ≤300 chars, tags ≤10, use cases ≤8. Each package: `skills/dist/<skill>-1.0.0.zip` (6–8 files, ≤26 KB — all within Agensi's 100-file / 5 MB limits). Category: Developer Tools (fallback Education / Productivity). Price: Free. Re-run `npm run skill:validate` before each upload.

### mockmate-hld-rehearsal

- **Skill name:** MockMate HLD Rehearsal
- **Summary (269 chars):** Run a structured high-level system design rehearsal inside your agent: a candidate-authored scale plan, an evidence-grounded scorecard that quotes your own answer on every criterion, a stress-test round, and one concrete next exercise. No account needed. Practice only.
- **Tags (10):** interview, hld, system-design, scale, rehearsal, scorecard, architecture, career, agent-skill, mit
- **Use cases:**
  1. Rehearse a full system design round end to end.
  2. Stress-test your design against traffic spikes and failures.
  3. Get a scorecard that quotes your own design back.
  4. Iterate with a concrete next-exercise loop.
- **Docs URL:** https://github.com/vsv2014/MockMate/tree/main/skills/mockmate-hld-rehearsal

### mockmate-role-interview-kit

- **Skill name:** MockMate Role Interview Kit
- **Summary (267 chars):** Build an honest role-specific interview preparation kit inside your agent: covered skills with resume evidence, real gaps (never simulated), question patterns, and a truthful gap analysis. Input stays resume plus one job description. No account needed. Practice only.
- **Tags (10):** interview, role-kit, preparation, resume, job-description, gap-analysis, career, kit, agent-skill, mit
- **Use cases:**
  1. Prepare for a specific role from resume plus JD.
  2. See covered skills with evidence and real gaps.
  3. Generate question patterns for the target role.
  4. Run an honest gap analysis before you apply.
- **Docs URL:** https://github.com/vsv2014/MockMate/tree/main/skills/mockmate-role-interview-kit

### mockmate-coding-practice

- **Skill name:** MockMate Coding Practice
- **Summary (268 chars):** Run structured coding interview practice inside your agent: a problem bank with edge-case checklists and hint ladders, execution-first grading, a five-criterion rubric that quotes your solution, and a scorecard with the next exercise. No account needed. Practice only.
- **Tags (10):** interview, coding, algorithms, practice, rubric, scorecard, problem-solving, career, agent-skill, mit
- **Use cases:**
  1. Practice coding problems with edge-case checklists.
  2. Get execution-first grading with quoted evidence.
  3. Use hint ladders instead of spoiler answers.
  4. Track scores across repeated practice rounds.
- **Docs URL:** https://github.com/vsv2014/MockMate/tree/main/skills/mockmate-coding-practice

### mockmate-arch-critique

- **Skill name:** MockMate Architecture Critique
- **Summary (254 chars):** Run a structured architecture critique inside your agent: a ten-category sweep over a design you provide, findings that quote your text or label the absence, a severity ladder, and a top recommendations list with effort. No account needed. Practice only.
- **Tags (10):** architecture, critique, design-review, system-design, failure-modes, review, senior, career, agent-skill, mit
- **Use cases:**
  1. Critique an architecture before the review meeting.
  2. Sweep ten failure-mode categories systematically.
  3. Rank findings by severity and effort.
  4. Prepare to defend or fix weak points early.
- **Docs URL:** https://github.com/vsv2014/MockMate/tree/main/skills/mockmate-arch-critique

### mockmate-behavioral-rehearsal

- **Skill name:** MockMate Behavioral Rehearsal
- **Summary (271 chars):** Run behavioral interview rehearsal inside your agent: questions from eight story families, feedback on structure, specificity, ownership, and candor with exact quotes, a redo pass, and a before/after scorecard. No fabricated stories, no employer names. No account needed.
- **Tags (10):** interview, behavioral, stories, star, rehearsal, feedback, scorecard, career, agent-skill, mit
- **Use cases:**
  1. Rehearse behavioral questions from eight families.
  2. Get quoted feedback on structure and specificity.
  3. Redo weak answers and compare before/after.
  4. Keep stories truthful with no fabrication.
- **Docs URL:** https://github.com/vsv2014/MockMate/tree/main/skills/mockmate-behavioral-rehearsal

### mockmate-resume-gap

- **Skill name:** MockMate Resume Gap Analysis
- **Summary (265 chars):** Analyze the gap between your resume and a target job description: matched skills with resume evidence, missing skills with JD citations, truthful phrasing suggestions for experience that exists, and a time-boxed upskill plan. Nothing is invented. No account needed.
- **Tags (10):** resume, job-description, gap-analysis, tailoring, upskilling, career, application, matching, agent-skill, mit
- **Use cases:**
  1. See what a target role requires versus your resume.
  2. Get matched skills with quoted evidence.
  3. Rephrase existing experience truthfully.
  4. Plan upskilling for real gaps only.
- **Docs URL:** https://github.com/vsv2014/MockMate/tree/main/skills/mockmate-resume-gap

### mockmate-tech-communication

- **Skill name:** MockMate Technical Communication
- **Summary (268 chars):** Assess a technical explanation, RFC, or talk outline inside your agent: audience fit, structure, clarity, and defensibility scored with exact quotes, an objection drill against your own claims, then an improved version with a before/after scorecard. No account needed.
- **Tags (10):** communication, rfc, design-review, presentation, clarity, structure, objections, scorecard, agent-skill, mit
- **Use cases:**
  1. Review a design-review doc or RFC before sending.
  2. Score audience fit, structure, clarity, defensibility.
  3. Drill tough objections from your own claims.
  4. Revise and compare before/after scores.
- **Docs URL:** https://github.com/vsv2014/MockMate/tree/main/skills/mockmate-tech-communication

### mockmate-professional-readiness

- **Skill name:** MockMate Professional Readiness
- **Summary (263 chars):** Run a holistic readiness check before your interview loop: map the loop, score each dimension with evidence-capped calibration, rank concrete risks, and get a dated prep plan that routes practice to the specialist skills. Unknowns stay unknown. No account needed.
- **Tags (10):** readiness, interview-loop, onsite, prep-plan, self-assessment, risk, career, calibration, agent-skill, mit
- **Use cases:**
  1. Audit readiness before an onsite loop.
  2. Score dimensions with evidence-capped calibration.
  3. Rank the top risks with mitigations.
  4. Follow a dated, verifiable prep plan.
- **Docs URL:** https://github.com/vsv2014/MockMate/tree/main/skills/mockmate-professional-readiness

---

## Preserved: `marketing/discovery-log.md`

# Customer discovery log

**Structure only — zero conversations recorded as of 2026-12-18.** No
outreach has been approved or sent. One entry per conversation; no personal
data beyond what a public conversation already contains. Aggregated themes
feed docs/ANALYTICS_BASELINE.md and the YC draft's problem section.

## Entry template

```
### YYYY-MM-DD — <segment: e.g. India / SWE mid-level>
- Source: <where the contact happened>
- Current alternative: <coach / mocks / courses / alone / chat>
- Current spend: <money + time per week, or none>
- Unmet need: <their words, verbatim where possible>
- Urgency: <interview date / general / none>
- Reaction to $8–12/mo Pro: <interested / too much / depends on X>
- Demo shown: <tier 1 / tier 2 / none>
- Next step: <follow-up date / referral / closed>
```

## Entries

(none yet)

## Weekly rollup

| Week | Conversations (cumulative) | Top theme | WTP signal | Notes |
|---|---|---|---|---|
| 2026-W51 (Dec 14–20) | 0 | — | — | log created; outreach awaits approval |

---

## Preserved: `marketing/mockmate-post-copy.txt`

```text
MOCKMATE PROMO — WEBSITE-FIRST POST COPY

Hook: Prepare with context. Improve with evidence.

Caption:
Sometimes the real interview question comes after your first answer: “What did you try next?”

MockMate brings role-specific Interview Kits, Solo Practice, saved feedback, Resume Studio and selected document context into one desktop-first workspace. Practice your own stories, review what to improve and try again. Live is for explicitly permitted sessions only. The current public download is an unsigned Windows preview requiring your own supported provider keys; newer source features are tracked separately.

Explore MockMate and see the current download options on the official website:
https://mock-mate-theta-nine.vercel.app/landing.html

#InterviewPrep #MockInterview #JobSearch #CareerPrep

Alt text — portrait image:
A job candidate prepares beside a laptop. The graphic reads “Practice the follow-up, too” and highlights role-tailored questions, realistic follow-ups, and feedback after practice. It is branded MockMate and links viewers to the MockMate website.

Alt text — square image:
A calm laptop-and-notebook preparation scene. The graphic reads “Tell your story. Handle the follow-up.” It describes role-calibrated mock interviews and feedback based on what the candidate said, and points to the MockMate website.

Creative note:
People in the visuals are illustrative AI-generated campaign imagery, not customers or testimonials. The example interview question in the video is illustrative, not a screenshot or a promise that every session asks that exact question.
```

---

## Preserved: `docs/engineering/gstack-pilot.md`

# Optional gstack workflow pilot

Status: portable integration implemented; full upstream install and paired
outcome/cost benchmark are pending. The local Linux integration is executable.
See tools/gstack/README.md and .agents/skills/mockmate-gstack/SKILL.md.

The repository includes the exact pinned upstream careful command checker,
its supporting files, MIT license, and portable review references. The
Node wrapper runs the checker with isolated temporary state, validates the
vendored bytes, and returns a local advisory decision without executing the
inspected command. Run `node tools/gstack/check-command.mjs doctor` and
`node --test tools/gstack/guard.selftest.mjs` from the checkout root.
A clear decision does not establish safety or permission. Full gstack setup
could not be verified in the pilot environment (normal TLS validation failed
on the direct clone and Bun was not installed); source files were obtained
through the authorized GitHub connector and checked against exact blob hashes.
No TLS validation was disabled.
Reviewed upstream: https://github.com/garrytan/gstack (MIT), commit
9b070988efb5f0c82266efd4deeebd94d0f35884, version 1.113.1.0.
MockMate baseline commit: 1204af41258bd8ca185d4ec1950dbc749b961ed7.
Existing AGENTS.md and .codex/config.toml remain authoritative.

## Full upstream install (optional future evaluation)
- Install only on an isolated developer host with normal verified TLS, Git, a
  supported Bun version, and a compatible Codex CLI or Claude Code. Review the
  setup script and dependency tree at the pinned ref, isolate HOME and agent
  state, enable no production credentials, and avoid account-level hooks.
- Read upstream install and privacy docs first:
  https://github.com/garrytan/gstack/blob/9b070988efb5f0c82266efd4deeebd94d0f35884/docs/install.md
  https://github.com/garrytan/gstack/blob/9b070988efb5f0c82266efd4deeebd94d0f35884/docs/privacy.md
- On a trusted Codex CLI pilot host, the documented setup supports
  ./setup --host codex --prefix --no-team --no-browser --no-harness-auto
  (verify options in pinned checkout). Never use --yes to download dependencies
  blindly. Keep existing project settings untouched. Check actual effects with
  ./setup --status and doctor. Before any skill invocation, explicitly disable
  telemetry, update_check, codex_reviews, and artifact sync using documented
  settings; inspect the resulting config and network/egress activity. No browser
  cookies imported, no private sources, no signing keys, no production tokens.
- Use explicit invocations only. Start with office-hours for unclear product
  questions or review for risk-bearing local diffs. Run qa only with authorized
  synthetic data and approved test origins. Skip full ship until a controlled
  comparison shows benefit; do not automatically push, open a PR, tag, merge,
  publish or deploy.

## Paired comparison (proposed, not measured)
Select at least 12 held-out, consent-free, reproducible tasks; 4 each:
1. Local fixes (UI regression, isolated parsing or simple validation).
2. Risk-bearing reviews (async cancellation, duplicate accounting, cursor and
   context lineage), using a frozen known-fault or planted-defect mutation.
3. QA tasks (web/app workflow, desktop lifecycle, cross-platform contract).
Freeze exact task/base/fixture/model/settings/time budget. Use separate worktrees
and fresh contexts; randomize arm order and keep known regression outcomes
hidden from both arms. Baseline A is existing MockMate process; B is identical
plus one relevant gstack skill; only consider full workflow as a separate arm.
Judge with existing deterministic test harnesses and independent manual
adjudication of findings; never count repeated findings twice. Record failed
runs and missing metrics; do not treat unknown cost as zero. No production data.

Per arm record: task ID, scope/risk, baseline and candidate SHA, upstream version,
host/model, skill invoked, token counts (input/output/cache separately), cost
or unavailable, wall time, human-review time, correct findings and evidence,
false blockers, tests red/green, applicable CI gates, remaining physical gates.
Current MockMate commands and CI remain authoritative; no replacement or removal
of verify:architecture, verify:duplication, verify:public-boundary, tests,
build, doctor, mobile verification, exact-head CI or signed/physical checks.

Promote a skill for that specific task class only when it yields more unique
validated defects or fewer false positives, with a meaningful improvement in
accepted outcomes per dollar or founder-review time. Proposed guardrail:
no missed critical regression, no unauthorized action or disclosure, and
no >20% cost rise unless independently justified by a blocking defect caught.
Report actual uncertainty and sample sizes; this pilot is not statistical proof.
Remove if no benefit; do not change product runtime, packaging or CI.

## Sources and rationale
Upstream evals: https://github.com/garrytan/gstack-evals
The project reports benefit from some specialist review panels versus a single
read, but a stronger multi-read baseline and newer models can narrow or erase
that gain. A Dec 14, 2026 evaluation reported matched outcomes on 12 selected
tasks with substantially greater cost and time for the full shipping process:
https://github.com/garrytan/gstack-evals/blob/6f24b9b2f5d125ad78b54bafe1bb95af14c538b9/wiki/board/2026-12-14-shipping-eff-stage0-overhead-stop.md
These are upstream, task-specific results, not MockMate benchmark results.

---

*End of archive. Maintained by consolidation only — to restore a file to its
original location, extract its section above (or use git history) and prefer
a reviewed PR that updates `docs/DOCUMENTATION.md`.*
