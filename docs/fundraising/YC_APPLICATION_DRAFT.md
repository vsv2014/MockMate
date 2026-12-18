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
