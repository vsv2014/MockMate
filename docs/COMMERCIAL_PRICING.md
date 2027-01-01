# Commercial offer & pricing hypotheses

Status: **hypotheses — unvalidated**. As of 2027-01-01, this document does
not approve or activate a MockMate price, and no revenue, pricing test, or
payment evidence exists in this repository. Every number below is a test
design, not a forecast. Reuse existing metering (backend/src/plans.js,
middleware/meter.js) — do not build parallel billing.

## Existing infrastructure (verified code, unverified live payments)

- Plans: `free` (LLM 40 calls, STT 1,800 s, input 80k chars), `pro`/`max`
  (LLM 100k, STT 18M s, input 320k chars) — PLAN_LIMITS in plans.js.
- Atomic reserve/release metering, fail-closed 503 on cap, STT 300 s lease,
  rehearsal reserves max attempts then refunds unused (store.js/meter.js).
- Stripe webhook endpoint exists (`/billing/webhook`); no live payment
  evidence in repo → classify billing as implemented-unverified.

## Pricing channel guardrails (2027-01-01)

This document does not approve or activate a price. In particular:

- Hosted Pro remains an **$8–12/month hypothesis**; test it only after the
  managed-hosting, billing, legal, and customer-discovery gates below.
- BYOK Pro remains a **$5–7/month hypothesis** and requires a separately
  licensed premium offer.
- The nine public MIT skills remain **$0**. Do not create a paid ANG listing
  for them.
- ANG skill prices are **credits, not dollars**. Its current publisher terms
  are 10–300 credits and a seller share of $0.025 per credit. At 50 credits the
  seller share is $1.25 per sale; at 100 credits it is $2.50. The buyer's
  payment depends on how they obtained credits. These are platform terms, not
  a sales forecast. Source: https://angskills.com/earn (checked 2027-01-01).
- Agensi, ANG, and a direct store have different fees and payout terms. Verify
  the exact channel before using its commission in unit economics.

## Offer ladder (simplest first)

| Tier | Price hypothesis | What's included | Rationale / test |
|---|---|---|---|
| Free skills | $0 | MIT starter skills (LLD now; HLD next) via skills CLI | acquisition + trust; measurable installs via skills.sh telemetry |
| Free desktop preview | $0 | BYOK-only Windows preview (current) | current state; no paywall yet |
| **Pro (first paid hypothesis)** | $8–12/mo | Managed AI quota for Solo + Design Rehearsal, history, kits | sits inside existing PLAN_LIMITS; willingness-to-pay test before building tiers |
| BYOK Pro | $5–7/mo | premium skill packs + advanced scorecards, own keys (no AI cost) | cheaper managed-infrastructure burden; test after Pro |
| Commercial skill packs | Historical $5–25 one-time hypothesis; channel-specific | separately licensed skill packages, sold outside this repo | Validate willingness to pay and current channel fees; this is not an ANG credit price or forecast |
| Team | $20–30/seat/mo | shared kits, cohort dashboards | only after ≥3 team pilots requested |
| Enterprise / API | custom | evaluation pipelines, MCP integration | only after inbound demand; no speculative build |

## Unit economics (definition — measure, don't estimate)

- Gross revenue = subscriptions + one-time sales (tracked per channel)
- Net = gross − payment fees (~2.9%+30¢) − marketplace/channel commission
  (verify the exact channel's current terms) − managed AI cost (metered per
  attempt via benchmark pricing methodology:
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
