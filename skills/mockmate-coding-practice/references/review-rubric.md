# Coding practice review rubric (v1.0.0)

Grade each criterion 0–5. Every score above 0 cites an exact contiguous
quote (1–240 chars) from the user's code or stated reasoning. Never infer a
mechanism from names alone.

| Score | Meaning |
|---|---|
| 0 | Absent / demonstrably wrong |
| 1 | Attempted but fails its own examples |
| 2 | Works on examples; major gaps |
| 3 | Works on examples + some edge cases |
| 4 | Passes all executed/desk-checked cases; minor issues |
| 5 | Passes all cases; clean structure; verified complexity |

## Criteria

1. **Correctness** — Passes examples and enumerated cases (executed or
   desk-checked; label applies). Reviewer-found bugs reduce this: list them
   with the failing case and severity (blocker / major / minor).
2. **Edge-case coverage (theirs)** — Score from **their** Phase 3 list
   relative to the final list: empty list = 0; partial = 2–3; complete with
   correct expected outputs = 4–5. You adding cases does not raise their
   score — it feeds `correctness`.
3. **Complexity honesty** — Their stated time/space matches the code.
   Wrong-but-reasoned = 2–3 with the correcting line quoted; never stated
   = 1; verified correct with justification = 4–5.
4. **Code quality** — Naming, structure, no dead paths, idiomatic for the
   stated language. Interview-appropriate brevity, not production gold
   plating.
5. **Communication** (if they narrated) — Approach explained before
   coding, trade-offs named, failure cases surfaced unprompted. Not
   narrated → mark `n/a` and exclude from the percentage (state the
   adjusted denominator).

## Severity ladder for reviewer-found bugs

- **Blocker:** wrong answer on a stated example or core constraint → caps
  correctness at 1.
- **Major:** wrong on an edge case or unhandled constraint → correctness ≤ 2.
- **Minor:** style/perf with correct answers → note only.

## Critical violation (total cap 59%)

Only when an exact quote claims success ("this passes", "O(1)") **and** the
shown output/line contradicts it. Quote both sides. Untested claims are
`unverified`, not violations.

## Output

Percentage = 100 × sum(scores) / (5 × active criteria), capped at 59% on
any critical violation. Report: score, per-criterion rows, bugs found with
cases, 2 most valuable fixes, next problem targeting the weakest criterion.
