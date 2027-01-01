# evals/mechanics — meeting-mechanics coverage harness

Offline, deterministic, zero provider calls. Measures `isLogisticalCheck`
([`shared/interviewClassify.js`](../../shared/interviewClassify.js)) in both failure directions, because
they are not equally dangerous: skipping a real question loses candidate intent silently and
irrecoverably, while letting a "you're on mute" through only wastes a generation.

| Command | What it does |
| --- | --- |
| `node evals/mechanics/recall.mjs` | coverage table for the current checkout; always exits 0 (diagnostic, not a gate) |
| `node evals/mechanics/recall.mjs --json` | same numbers, machine-readable — diff two branches with it |
| `npx vitest run evals/mechanics` | the CI floors |

## Measured at `d20b192`, 15 positives / 12 look-alikes

| checkout | mechanics caught | substantive over-skip |
| --- | --- | --- |
| `main` `classify_v4_concept_taxonomy` | **4/15 (27 %)** | 0/12 |
| PR #220 `classify_v5_concept_boundaries` | 7/15 (47 %) | 0/12 |
| PR #214 `classify_v5_concept_taxonomy_scenario` | 9/15 (60 %) | 0/12 |
| PR #221 `classify_v5_wrapped_logistics` | 13/15 (87 %) | 0/12 |

Three open PRs fix overlapping subsets of one defect. That is a coordination problem, not a coverage
problem, so the CI floors here are deliberately **neutral**: they pass on all four versions (verified by
running them against each). They pin (a) zero over-skip on the look-alikes, (b) the four phrasings main
already catches, so no rewrite may quietly trade coverage away, and (c) a misses ratchet whose ceiling
may only be *lowered* as fixes land.

`recall.mjs` prints today's remaining work list — that list is the handoff to whoever ends up owning
`isLogisticalCheck`. It is not asserted as a pass condition: a red build is the wrong way to communicate
a known gap.

Synthetic utterances, not transcripts. Gate 0 in [`docs/EVALS.md`](../../docs/EVALS.md) still has no
consented audio, so none of this may be described as real-meeting recall.
