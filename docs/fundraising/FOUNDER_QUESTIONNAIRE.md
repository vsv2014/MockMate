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
| QA2 | Payments? Pilots? | None — $0 revenue to date | docs/PROGRESS.md, docs/COMMERCIAL_PRICING.md |
| QA3 | Execution proof line (video, deck) | Shipped v1.7.0 unsigned Windows preview (2026-12-03); **1,975 tests passing / 213 files** (2026-12-18); 9 published skills with reproducible packaging pipeline; 27-group capability inventory | repo gates + docs/CAPABILITY_INVENTORY.md |
| QA4 | Test-count references in drafts | Current suite is 1,975 (was 1,853 earlier the same day) — drafts updated | `npx vitest run`, 2026-12-18 |
| QA5 | Skill installs to date | 0 tracked on GitHub route (`skills/` is merged on `main` via PR #194; awaiting organic CLI installs / `skills-v1.0.0` release tag); local/CLI installs verified but not counted centrally | docs/PROGRESS.md |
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
