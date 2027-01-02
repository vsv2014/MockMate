# Commercial offer & pricing

Status: **proposed launch prices — unvalidated**. This document does not approve
or activate a MockMate price. No revenue, pricing test or payment evidence exists
in this repository. Reuse the existing metering (`backend/src/plans.js`,
`middleware/meter.js`) and the shared catalog — do not build parallel billing.

## Proposed launch pricing (2027-01-02)

India-first, monthly, in INR. These are proposals awaiting commercial
validation; the entitlement matrix is in [ENTITLEMENTS.md](ENTITLEMENTS.md) and
the machine-readable source is
[`shared/commercial/catalog.js`](../shared/commercial/catalog.js).

| Plan | Price | Managed AI units/mo | Managed voice/mo | What it is for |
| --- | --- | --- | --- | --- |
<!-- BEGIN GENERATED: commercial-pricing-plans -->
| Free | ₹0 | 40 | 30 min | Local BYOK practice, kits, history, referrals, small managed trial |
| BYOK | ₹200 | 0 (own keys) | none | Paid platform access; the customer pays the provider directly |
| Student | ₹1,000 | 700 | 300 min | Managed AI + voice for active interview preparation |
| Pro | ₹2,000 | 2,000 | 900 min | Higher allowances plus advanced professional workflows |
<!-- END GENERATED: commercial-pricing-plans -->

The table above, the price cards on `public/pricing.html` and both tables in
[ENTITLEMENTS.md](ENTITLEMENTS.md) are **generated**
from [`shared/commercial/catalog.js`](../shared/commercial/catalog.js): change the
price or allowance there, run `npm run pricing:write`, and commit the result.
`npm run pricing:check` (part of `npm run verify` and Desktop CI) fails when a
published price, allowance, badge or plan label disagrees with the catalog, so a
price decision is one edit rather than three. Prose, disclaimers and the
"not on sale" framing stay hand-written — they are approved copy, not derived
values.

Rules these numbers must obey (enforced by tests in
`shared/commercial/catalog.test.js`, not by convention):

- Bounded allowances only. No tier is unlimited, and no tier may claim to be.
- Every paid plan is monotonic in price and never regresses in allowance.
- Reference provider cost stays ≤ 35% of gross revenue per plan, with positive
  contribution margin at **full** allowance consumption (`npm run economics`).
- The nine public MIT skills and the guided demo stay free and ungated.
- BYOK keeps zero managed units, so it can never spend managed provider money.

Scaffolding that exists but is deliberately inert: annual pricing (2 free
months, no price ID configured → annual checkout fails closed), regional USD/EUR
amounts marked `planned` (explicit amounts, never runtime FX), promotional
arithmetic (`priceAfterDiscount`; codes themselves stay server-validated),
institutional seats (quote-only, minimum 10, never auto-charged) and a 7-day
no-card trial config that is not yet activated.

**Blocker:** activating any of this needs a merchant account decision
(Razorpay vs Stripe for India), provider price IDs in environment configuration,
reviewed terms/privacy/refund text, and explicit owner approval to accept
payments. Code alone sells nothing.

## Existing infrastructure (verified code, unverified live payments)

- Plans: `free`, `byok`, `student`, `pro` — allowances live in the shared
  catalog and `PLAN_LIMITS` (`backend/src/plans.js`) is derived from it, so
  metering, UI and docs cannot drift. Legacy `max` resolves to `pro`.
- Atomic reserve/release metering, fail-closed 503 on cap, STT 300 s lease,
  rehearsal reserves max attempts then refunds unused (store.js/meter.js).
- Checkout is server-resolved: the client names plan/currency/interval, the
  server owns the amount (`priceFor`) and the provider price ID
  (`backend/src/checkoutPlans.js`). An unconfigured price returns 503 rather than
  charging a different plan's price; an unknown client-supplied amount is
  ignored, not validated.
- Webhooks grant the plan that the paid price ID maps to (reverse lookup),
  instead of a hardcoded `pro`.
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
