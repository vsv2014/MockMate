# Intent revision replay lab

An opt-in, dependency-free developer experiment for exploring preparation reuse
when a partial request changes before its final revision. It does not alter
MockMate's runtime, workflows, dependencies, packages, or release artifacts.

## Run from the repository root

Use the Node version specified by the root package.

```sh
node --test tools/intent-revision/*.selftest.mjs
node tools/intent-revision/replay.mjs
```

- `fence.mjs`: isolated in-memory fixture for versioned dependencies, stale
  completion rejection and revision-bound simulated approval.
- `fence.selftest.mjs`: exercises duplicate/gap handling, corrections, ABA
  invalidation, cancellation, unknown facts, destination drift and replay.
- `mockmate.selftest.mjs`: imports the actual shared generation manager,
  transcript buffer and question capture directly from the checkout.
- `replay.mjs`: compares waiting until final intent, global invalidation,
  ordinary versioned memoization and the candidate over 13 named cases and
  1,000 deterministic seeded cases.

## Baseline and results

Verified locally with Node 24.24.0 against the five shared module blobs at
MockMate main commit `a2bcf5b683b0c56f0e74333f629c22431c926173`.
24/24 focused tests passed. The existing generation manager already rejects
stale completions after a topic switch or cancellation, and the existing
question-capture correction handles the tested transcript correction. These
checks are not an end-to-end verification of the desktop application.

For the deterministic simulation, recipe durations are assumed to be 45, 75
and 100 ms, preparations run in parallel, and started work is charged in full.
All four arms admitted 503 cases and held 510 with unknown final facts.

| Arm | Preparations | Assumed work units | Median post-final (assumed ms) | P95 (assumed ms) |
| --- | ---: | ---: | ---: | ---: |
| Wait until final | 1,509 | 110,660 | 100 | 100 |
| Global invalidation | 5,104 | 365,225 | 8 | 100 |
| Versioned memoization | 3,588 | 266,135 | 3 | 100 |
| Candidate | 3,588 | 266,135 | 3 | 100 |

The candidate matches ordinary versioned memoization in all 1,013 cases.
It uses roughly 27% less assumed work than global invalidation but more than
waiting for final intent. These are synthetic schedules, not measured
latency, tokens, cost, or user benefit. No separate runtime controller is
recommended based on this result.

## Boundaries

All input facts and actions are synthetic. There are no real tool calls,
external side effects, customer transcripts, model requests, microphone
access, or network access. The fixture assumes ordered authoritative facts
and a trusted approval input. It is not an authorization boundary, a durable
transaction protocol or a distributed destination-side CAS implementation.

Before any production adoption, benchmark actual provider and session
behavior against the existing generation manager and context revision
mechanisms; establish correctness, measured benefit, and lifecycle ownership.
