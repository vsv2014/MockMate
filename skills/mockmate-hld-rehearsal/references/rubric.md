# HLD rehearsal rubric (v1.0.0)

Grade each criterion 0–5. Every score above 0 needs an exact contiguous
quote from the answer. Score 0 may have an empty quote only when the
criterion is absent. Do not infer mechanisms from component names.

| Score | Meaning |
|---|---|
| 0 | Absent or materially incorrect |
| 1 | Names the concern, no workable mechanism |
| 2 | Partial mechanism with gaps |
| 3 | Adequate with gaps |
| 4 | Strong and justified |
| 5 | Complete and justified |

## Core criteria (grade capacity sketch and full design)

1. **Requirements coverage** — Functional + non-functional requirements
   addressed; stated assumptions are explicit and consistent.
2. **Capacity reasoning** — QPS/storage math follows the user's own
   assumptions; the design answers the numbers that matter (read-heavy vs
   write-heavy correctly identified). Grade consistency, not a golden value.
3. **Component architecture** — Clear separation: clients, stateless
   services, data layer, async paths; each component justified by a
   requirement or number.
4. **Data & state** — Store choice(s) fit the access pattern; replication,
   partitioning, and consistency expectations are stated where they matter.
5. **Bottlenecks & scaling** — The hot path is identified and addressed
   (cache, queue, shard, or shed — with its failure mode named).
6. **Failure & redundancy** — Explicit single points of failure and how
   each is removed or accepted consciously; recovery behavior stated.
7. **Trade-off justification** — At least one real alternative considered
   and rejected with a reason (consistency vs latency, cost vs complexity).
8. **Clarity** — The design could be drawn from the answer alone; terms
   defined; no unexplained acronyms on critical paths.

## Changed-requirement criteria (grade revised answer only)

Each scenario defines two changed criteria (see
[scenarios.md](scenarios.md)). Same scale and evidence rules.

## Critical violations

Scenario-level critical rules (for example: "every write synchronously
replicates to three regions with no failure path" for a stated
availability target). Only an exact quote that explicitly violates the rule
triggers `criticalViolation: true` → row capped at 1, corrective action
required, total capped at 59%. Silence is never a violation.

## Scoring

- Percentage = 100 × sum(scores) / (5 × criteria), capped at 59% on any
  critical violation.
- Report capacity %, design %, changed-requirement % separately.
- Remaining gaps = criteria below 4, weakest first.
- Next exercise = weakest criterion's corrective action, or a new scenario
  when everything scores 4+.
