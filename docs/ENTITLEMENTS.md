# Plan entitlements

Source of truth: [`shared/commercial/catalog.js`](../shared/commercial/catalog.js).
Both tables below are **generated** from that module — change the catalog, run
`npm run pricing:write`, and commit — and they are independently re-checked by
`shared/commercial/entitlementsDoc.test.js`, so they cannot drift silently.
Live values: `GET /commercial/catalog` (anonymous) and
`GET /commercial/entitlements` (authenticated).

Prices are **proposed launch prices pending commercial validation**. Nothing in
this document authorises a charge, and checkout stays disabled until the server
has a configured provider price ID and the owner has approved live payments.

## Enforcement is not uniform — read this first

| Marker | Meaning |
| --- | --- |
| `server` | The request is rejected server-side (metering, auth, route guard). A tampered client cannot get the feature. |
| `client` | UI visibility only. Treat as advisory; a determined user can bypass it. Do **not** describe these as paid-secured. |
| `none` | Catalog intent with no implementation wired yet. Not a gate. |

Client-side gating is never the payment boundary. The durable boundary today is
managed-usage metering in `backend/src/middleware/meter.js` plus authentication:
a plan's `llmCalls`/`sttSeconds` are reserved atomically before any provider
call, and BYOK plans carry zero managed units.

**Known gap (stated, not hidden):** the hosted-collaboration rows marked
`client` — connectors, Duo/Room, phone companion — are visible only in the UI and
require an authenticated hosted account, but they are *not* yet plan-gated on the
server. Do not sell the gap as a server-enforced entitlement.

The server half of that gate now exists and is **off by default**:
`backend/src/middleware/entitlement.js` (`requireEntitlement(feature)`) resolves
the account's effective plan and refuses a plan that does not include the
feature, with deterministic behaviour — 401 when there is no usable account, 503
(never 401/403) when the plan cannot be read, 403 `ENTITLEMENT_REQUIRED` when the
plan genuinely lacks the feature, and a construction-time throw for an unknown
feature so a typo fails a deploy instead of denying everyone. It is wired to the
phone-companion pairing route and stays a pass-through unless the owner sets
`MOCKMATE_ENFORCE_ENTITLEMENTS=1`. Turning it on for a visible feature is a
product decision with customer impact (a free-tier account that can pair a phone
today would stop being able to), and the `client`/`server` column above is only
updated once that decision is made and verified in a deployment.

## Matrix

| Feature | Free | BYOK | Student | Pro | Enforcement | Status |
| --- | --- | --- | --- | --- | --- | --- |
<!-- BEGIN GENERATED: entitlement-matrix -->
| solo | ✓ | ✓ | ✓ | ✓ | server | released |
| archRehearsal | ✓ | ✓ | ✓ | ✓ | server | released |
| interviewKits | ✓ | ✓ | ✓ | ✓ | server | released |
| resumeStudio | ✓ | ✓ | ✓ | ✓ | server | released |
| jobs | ✓ | ✓ | ✓ | ✓ | server | released |
| sessionHistory | ✓ | ✓ | ✓ | ✓ | server | released |
| exports | ✓ | ✓ | ✓ | ✓ | client | released |
| referrals | ✓ | ✓ | ✓ | ✓ | server | released |
| managedAi | ✓ | — | ✓ | ✓ | server | released |
| byok | ✓ | ✓ | ✓ | ✓ | server | released |
| liveAssist | ✓ | ✓ | ✓ | ✓ | client | released |
| duoRoom | — | ✓ | ✓ | ✓ | client | released |
| connectors | — | ✓ | ✓ | ✓ | client | released |
| mobile | ✓ | ✓ | ✓ | ✓ | client | released |
| phoneCompanion | — | — | ✓ | ✓ | client | released |
| advancedWorkflows | — | — | — | ✓ | client | experimental |
| prioritySupport | — | — | — | ✓ | none | experimental |
| institutionalDashboards | — | — | — | — | none | released |
| recording | — | — | — | — | none | unreleased |
<!-- END GENERATED: entitlement-matrix -->

## Plan summary (INR, monthly)

| Plan | Price | Managed AI units | Managed voice | Input cap | Trial |
| --- | --- | --- | --- | --- | --- |
<!-- BEGIN GENERATED: entitlement-summary -->
| Free | ₹0 | 40 | 30 min | 80k chars | — |
| BYOK | ₹200 | 0 (own keys) | none | 200k chars | 7 days, no card |
| Student | ₹1,000 | 700 | 300 min | 200k chars | 7 days, no card |
| Pro | ₹2,000 | 2,000 | 900 min | 320k chars | 7 days, no card |
<!-- END GENERATED: entitlement-summary -->

Annual scaffolding exists (`ANNUAL_FREE_MONTHS = 2`) but no annual price ID is
configured, so annual checkout fails closed. Regional prices for USD/EUR are
explicit amounts, not runtime FX conversions, and are marked `planned`.

## Deliberate choices

- **Free stays useful.** Solo practice, design rehearsal, kits, Resume Studio,
  jobs, history, exports, referrals and BYOK are free. Upgrades buy managed
  consumption and hosted collaboration, not access to basic quality. Restricting
  practice features purely to manufacture upgrades was rejected.
- **BYOK is first-class.** It carries zero managed units by design (the customer
  pays the provider), and it keeps connectors and Duo/Room. It is not a degraded
  tier; it is a different cost model.
- **No unlimited tier.** The previous `pro`/`max` caps (100k units, 500 h STT)
  were effectively unlimited and are replaced by bounded allowances derived from
  reference unit economics. Legacy `max` resolves to `pro`.
- **Recording is unreleased** and therefore not entitled on any plan, so nothing
  here implies the recording capability has shipped.
- **Institutional** dashboards are quote-only and never auto-charged.
- **Public MIT skills stay free.** The nine standalone skill packages and the
  guided demo are ungated (`PUBLIC_FREE_ASSETS`), asserted by test.

## Rejected alternatives

- Runtime currency conversion from INR: a published price must not drift with FX.
- A hardcoded `isPro` boolean per feature in the UI: replaced by the catalog plus
  the authenticated entitlements endpoint, because scattered booleans cannot be
  audited or tested for coverage.
- Per-feature client gating as the paid boundary: see the enforcement table.
