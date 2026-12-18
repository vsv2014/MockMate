# Design rehearsal rubric (v1.1.0)

Grade each criterion 0–5. Every score above 0 needs an exact contiguous quote
from the answer. A score of 0 may have an empty quote only when the criterion
is absent. Do not infer an implementation from keywords.

| Score | Meaning |
|---|---|
| 0 | Absent or materially incorrect |
| 1 | Names the concern but gives no workable mechanism |
| 2 | Partial mechanism with gaps |
| 3 | Adequate with gaps |
| 4 | Strong and justified |
| 5 | Complete and justified |

## Core criteria (grade initial and revised separately)

1. **Correctness** — Models the requirements and invariants. Does the design
   actually satisfy R1–R3, including boundaries and terminal states?
2. **Design quality** — Clear responsibilities: domain entities, orchestration,
   and persistence are separated and justified.
3. **State ownership** — One authoritative owner per piece of state. Derived
   values are consistent with the authority; reads do not leak mutable state.
4. **Extensibility** — New policies or types fit without rewriting lifecycle
   invariants. No speculative abstraction without a concrete seam.
5. **Concurrency** — Check-and-write is atomic where required. Lock scope,
   ordering, and retry behavior are specified.
6. **Failure handling** — Invalid transitions, duplicates, and transaction
   failures leave state consistent. Idempotency is explicit.
7. **Testing** — Boundary, identity, and concurrent-race tests. Deterministic
   races, not just happy paths.
8. **Trade-offs** — Consistency, contention, and operational costs are
   justified against at least one alternative.

## Changed-requirement criteria (grade revised answer only)

Each scenario defines two changed criteria (see
[scenarios.md](scenarios.md)). Grade them with the same 0–5 scale and
evidence rules.

## Critical violations

Some criteria carry a critical rule (for example: "explicitly permits
overlapping active reservations"). If — and only if — an exact quote
explicitly violates the rule, mark `criticalViolation: true`, cap that row at
1, and require a corrective action. Silence is never a violation. A critical
violation caps the overall percentage at 59% so high style scores cannot hide
a broken invariant.

## Scoring

- Percentage = 100 × (sum of scores) / (5 × number of criteria), capped at 59%
  when any critical violation is present.
- Report initial %, revised %, and changed-requirement % separately.
- Remaining gaps = all criteria below 4, weakest first.
- Next exercise = the weakest criterion's corrective action, or a new scenario
  when everything scores 4+.
