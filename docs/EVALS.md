# Offline evals / CI gate

MockMate does **not** run live LLM judge evals in CI (cost + flakiness). The automated gate is:

```bash
npm test   # vitest — playbooks, packCandidateContext hierarchy, glanceLayers contract, shared helpers
```

**Release (manual) evals** — required before tagging, recorded on [`RELEASE_CHECKLIST.md`](./RELEASE_CHECKLIST.md):

| Rubric | Pass bar |
|---|---|
| Solo grounded main questions (resume/JD named) | ≥80% of 10 turns |
| Solo anti–answer-loop phrases | 0 occurrences |
| Solo follow-ups reference candidate content | ≥70% of follow-ups |
| Live stream ↔ JSON fallback same glance shape | opener + bullets + full |

When adding a hosted LLM-judge suite later, keep it opt-in (`MOCKMATE_RUN_LLM_EVALS=1`) and never block the default `npm test` path.

## Harness registry (offline, zero spend)

The 2027-01-01 competitiveness assessment (§7.4 of [`AI_COMPETITIVE_ASSESSMENT_2027-01-01.md`](./AI_COMPETITIVE_ASSESSMENT_2027-01-01.md))
found that MockMate's defects were not invisible — they were unrun. Several harnesses already existed
and none of them executed in CI or on a schedule. Rule before writing a new one: **run an existing
harness and record the output.** This table is the index.

| Harness | Command | Answers | Cannot answer |
| --- | --- | --- | --- |
| unit + contract suite | `npm test` | does a function do what its spec says | does the model answer well |
| API smoke | `npm run smoke:api` | route-level behaviour against the stubbed provider set | real provider compatibility |
| competitive benchmark (256 dev/held-out scenarios, graded deterministically) | `node evals/benchmark/run.mjs` | whether an answer satisfies a scenario's contract | preference-quality, latency, cost |
| control-plane pilot | `node evals/pilot/run.mjs --out evals/pilot/out/latest.json` | routing decisions, output contracts, gating, grounding, context isolation, prompt **bytes** | answer quality, billed tokens, latency (arms C–H are `not_run` without keys) |
| router metrics | `npm run evals:router` | Gain@BestSingle / Gap@Oracle / CostSave over a recorded arm×case matrix; offline it yields the cost side from pilot bytes and reports quality as `insufficient_data` | any quality claim, any currency figure — by construction (`assertNoFabricatedNumbers`) |
| mechanics coverage | `npm run evals:mechanics` | how much of the wrapped-mechanics phrasing set the logistics filter catches, and whether it over-skips real questions | real-meeting recall — there is still no consented audio (Gate 0 below) |
| model benchmark | `node evals/models/benchmark.mjs` (add `--live` with a key) | latency/TTFT/throughput per provider/model | quality |
| lifecycle audit | `npm run audit:model-lifecycle` | whether pinned model ids are deprecated/retired upstream | whether a replacement is as good |
| prompt / judge evals | `npm run evals:prompt` | judge-scored answer quality — **opt-in only**, needs an authorized key budget | anything offline |

A harness number is evidence for a claim only with its commit, its date, and its unit attached. Where an
arm was not run, say `not_run`; never let a fixture, an estimate or a dry-run table become a measurement.

## Gate 0: representative Live session

Gate 0 was defined for the v1.6.3 comparison with v1.6.2, ahead of the original ARCH professional-model proposal. Keep the rubric for repeatable comparisons. For current candidates, record the exact revisions and authorized fixture and also run the packaged Live acceptance protocol. [Original sequencing](PROFESSIONAL_MODEL.md#10-gates-and-sequencing) · [Current Live acceptance](LIVE_60_MIN_ACCEPTANCE.md)

### Fixed setup (identical for every build and for LockedIn)

- Use the same résumé, job description, selected documents or Kit, answer style (balanced) and AI provider keys. Record the provider and models that "Which model answers" shows.
- Use **System audio** as the source and play one recorded ~90-minute interviewer track through the meeting app or a second device. Do not improvise questions.
- Script about 35 questions:
  - 4 introduction or background
  - 8 behavioural
  - 6 résumé deep-dives that need specific projects or numbers
  - 6 technical concepts, each with 2 follow-ups
  - 2 coding, including "write it as code" refinements
  - 2 long multi-part system-design questions with 1–3 s pauses mid-question
  - 3 topic switches
  - 2 interviewer corrections ("actually, I meant…")
- Mark which questions are follow-ups and which need résumé or job-description context.
- MockMate builds: keep the early answer start at its default (on). At the end, use **Settings → Export logs** and keep the session in History.

### Score

```bash
node scripts/session-report.mjs MockMate-Diagnostics-<timestamp>.jsonl --scoresheet gate0-v1.6.3.csv
```

The report gives per-session timing, failures, provider attempts and fallbacks, early-start hits, speech-to-text quality and reported token usage. The scoresheet has one row per committed question.

Diagnostics contain no question or answer text, so match rows to your question script by order and time, using the session in History. Fill in the rubric columns from the History transcript. Score LockedIn on the same script by hand.

Gemini and Claude streams do not report token usage to MockMate, so take session cost from the provider's usage page.

| Column | Criterion (fixed; do not change between builds) |
|---|---|
| A | Answered the question actually asked: 0 wrong or a different question, 1 partly, 2 yes |
| B | Complete: 0 cut off or missing the main part, 1 minor gaps, 2 complete |
| C | Résumé, job-description and prior-turn context used correctly: 0 wrong or invented, 1 generic, 2 specific and correct, NA if not needed |
| D | Follow-up continuity: 0 ignores the previous answer, 1 partial, 2 builds on it; NA for new topics |
| E | Seconds from the end of the question to the first useful words |
| F | Usable as spoken: 0 no, 1 with edits, 2 as is |

Also count missed questions (no card), wrong or partial captures, duplicate cards, incomplete answers and visible errors.

### Decision rule (write any threshold changes down before the session)

The gap is **closed** if all of these hold against LockedIn on the same script:

- mean A+B+C+D (scored /8, NA scaled) is no more than 0.5 below LockedIn's
- there is no question category where LockedIn wins on 3 or more questions
- at most 1 incomplete answer and at most 1 missed question
- median E is no more than 1 s above LockedIn's

v1.6.3 must also be at least as good as v1.6.2 on A, B and D, with fewer incomplete answers.

If any condition fails, **name the gap** (the category and criterion that lost) before adding features.
