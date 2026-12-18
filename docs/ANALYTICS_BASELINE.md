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
| Test suite | files/tests passing per run | vitest | measured 2026-12-18: 198 files, 1,853 passed, 6 skipped (Node 22 local) |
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
