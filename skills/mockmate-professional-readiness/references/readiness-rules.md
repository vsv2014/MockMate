# Readiness rules: dimensions, calibration, self-assessment (v1.0.0)

## Dimension sets

**Generic loop template** (used when format unknown — label it):

| Dimension | Typical assessment | Weight (inferred, labelled) |
|---|---|---|
| Coding | 1–2 algorithmic/implementation rounds | high |
| System design | 1 design round (scale for senior+) | high (mid+), med (junior) |
| Behavioral | 1–2 story rounds | med–high |
| Domain / company knowledge | product/industry sense round | med |
| Communication & logistics | every round + screens | med |

If the user states their real format, replace rows accordingly and keep
the evidence status column.

## Self-assessment set (max 6, batched)

1. Last time you solved a fresh <difficulty> coding problem unaided — when
   and how did it go?
2. Last design you walked through end to end — when, and what was the
   weakest part?
3. Your strongest behavioral story and your least confident one?
4. What do you know about the company's product/stage that you could
   defend for 2 minutes?
5. What have you already practiced for THIS loop (with what results)?
6. Logistics: date, format, time zones, setup — anything unresolved?

## Calibration ladder (score 0–5)

| Score | Meaning | Evidence rule |
|---|---|---|
| 0–1 | Gap blocks the dimension | quote the user's own gap statement, or `unknown` |
| 2 | Fragile under pressure | evidence or `unproven` label |
| 3 | Functional | **capped score without evidence: label `unproven mid`** |
| 4 | Reliable with minor gaps | evidence required (quote) |
| 5 | Strong across variants | evidence required (quote) — rare; don't hand out |

- Evidence = the user's stated result, prior scorecard, or concrete
  recount — quoted verbatim in the report.
- `unknown` is a valid value: it never rounds up, never disappears, and
  always becomes a risk row.
- Weights are inferred from typical loops and labelled as inferred; the
  user's stated format overrides.

## Risk ranking

risk = gap size (5 − score, unknown counts as 3) × loop weight ×
time-to-fix feasibility (days available ÷ needed). Rank desc; top 3–5.
Each mitigation names its specialist skill (design-rehearsal,
hld-rehearsal, coding-practice, behavioral-rehearsal,
tech-communication, role-interview-kit, resume-gap) or a concrete
self-check.

## Plan rules

- Dated (day-by-day to the loop date), time-boxed, verifiable outcomes —
  each item has a "verify by" clause.
- Under 3 days: triage mode — sleep/logistics protected, one light pass
  per weak dimension, no new-topic cramming promises.
- Rest and logistics are plan rows, not afterthoughts.
- Every practice item routes to a specialist skill — this skill does not
  run practice itself.

## Quality checklist (self-review — all must pass)

- [ ] Loop map from the real format, or generic template labelled
- [ ] Every score >3 evidence-capped (quote present); 3s labelled
      `unproven mid` when unevidenced; `unknown`s preserved
- [ ] No outcome guarantees anywhere ("will pass" = withdraw + footnote)
- [ ] Risks ranked with the formula logic visible; each has a mitigation
      and a routing skill
- [ ] Plan dated, time-boxed, verifiable, includes rest/logistics
- [ ] Footer lists uncertainties, assumptions, and any corrections
- [ ] No company-confidential content requested or included
