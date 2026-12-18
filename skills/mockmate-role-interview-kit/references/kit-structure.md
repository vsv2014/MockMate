# Kit structure & quality checklist (contract v1.0.0)

## Document structure

```
# Interview Kit — <role> (<level>)
Built: <date> · Sources: JD ✓/✗ · Resume ✓/✗ · Level: <stated|inferred>
## 1. Theme map          (table: theme | JD anchor (quote) | status | resume evidence)
## 2. Question bank      (grouped by theme, difficulty-tagged, anchors included)
## 3. Gap analysis       (gap rows + explicitly out-of-scope)
## 4. Prep plan          (prioritized, time-boxed, verifiable actions)
## 5. Provenance         (inputs used, assumptions made, what was skipped)
```

## Status tags

| Tag | Meaning | Requires |
|---|---|---|
| `covered` | resume shows it | exact resume quote as evidence |
| `gap` | JD requires it, resume silent | JD quote + resume-side statement of absence |
| `untested` | can't assess (no resume / ambiguous) | one-line reason; **no simulated gaps** |

## Traceability rules

1. Every theme maps to ≥1 JD quote, or is labelled `role norm (no JD)`.
2. Every question maps to exactly one theme.
3. Every `covered` tag carries a resume quote; every `gap` carries the JD
   quote and states what's missing from the resume — never what's missing
   from the person.
4. Anchors (what a good answer contains) may cite the JD, the resume, or
   general engineering practice — never invented details about the user's
   history ("when you scaled Kafka…" is forbidden if the resume doesn't
   say so; "a strong answer would show a time you…, e.g. from your work on
   <resume item>" is fine).

## Difficulty calibration

| Level | Question shape | Anchor focus |
|---|---|---|
| Junior | concrete how/what, single-component | correctness, basics of the named tech |
| Mid | trade-off within clear scope | alternatives considered, edge cases |
| Senior | ambiguity + cross-component impact | prioritization, failure modes, cost |
| Staff+ | org/system scale, conflicting constraints | strategy, sequencing, org trade-offs |

Level comes from the JD (title + verbs); if inferred, the header says
`Level: inferred`.

## Quality checklist (self-review — all must pass before presenting)

- [ ] Every theme has a JD quote or `role norm (no JD)` label
- [ ] Every question traces to a theme; no orphan questions
- [ ] Zero invented experience: every `covered` has a resume quote; anchors
      contain no fabricated specifics about the user
- [ ] Gaps cite the JD requirement and the resume's silence — never a
      judgment of the person; no gaps invented when no resume was provided
      (all themes are `untested`)
- [ ] Difficulty tags match the inferred/stated level
- [ ] Nice-to-haves are separated from must-haves; out-of-scope stated
- [ ] Prep plan actions are concrete, prioritized, and verifiable
- [ ] Provenance lists inputs, assumptions, and skips honestly
- [ ] Kit does not contain a rehearsal script — rehearsal is a different
      skill; pointers included instead
