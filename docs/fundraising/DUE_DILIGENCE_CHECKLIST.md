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
- ☐ Trademark/name clearance for "MockMate" [FILL: do a real search]

## 4. Security & privacy

- ◐ SECURITY.md, SECRET_ROTATION.md, recording privacy scope
- ◐ Legal/security checklist (docs/LEGAL_SECURITY_CHECKLIST.md)
- ☐ Independent security review (not started)
- ☐ Crash/incident log (none configured yet — state that)

## 5. Financials

- ☐ Financial model (revenue tiers exist as hypotheses only —
  docs/COMMERCIAL_PRICING.md)
- ☐ Revenue evidence (none — $0 to date; keep the empty folder honest)
- ☐ Costs: AI infrastructure spend [FILL: real monthly numbers], hosting,
  tooling
- ☐ Bank/entity status [FILL]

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
| Solo-founder capacity | open | [FILL: real plan] |
| Marketplace dependency | open | multi-channel registry (docs/DISTRIBUTION_REGISTRY.md) |
| Provider cost/availability | open | metering + fail-closed caps (verified code) |

## 9. Verification evidence pack

- ◐ Test/gate runs (198 files/1,853 tests 2026-12-18; boundary+release green)
- ◐ Release provenance (v1.7.0 tag/commit/checksum in product-release.json)
- ☐ Physical-device acceptance records (VALIDATION_STATUS.md — pending)

## Matters needing qualified advice (flagged, not answered here)

Incorporation/jurisdiction, equity & employment IP, tax, immigration (if
relocating for a batch), consumer-subscription law per market, AI-regulation
screening. **No commitments on the founder's behalf are made in any
MockMate document.**
