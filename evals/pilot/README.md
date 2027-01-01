# MockMate AI pilot benchmark (offline, zero-cost)

Held-out, representative pilot for the 2027-01-01 AI competitiveness assessment
([`docs/AI_COMPETITIVE_ASSESSMENT_2027-01-01.md`](../../docs/AI_COMPETITIVE_ASSESSMENT_2027-01-01.md)).
It is development evidence tooling like `evals/models/` and `evals/rehearsal/`: never imported by
runtime code, never runs in the Live hot path, and never makes a provider call without an explicit
opt-in plus your own authorized keys.

```bash
node evals/pilot/run.mjs                                  # deterministic arms only — INR 0
node evals/pilot/run.mjs --out evals/pilot/out/latest.json
npx vitest run evals/pilot/pilot.test.mjs                 # hygiene + regression floors
```

## What it actually measures (no model needed)

MockMate's answer quality is decided twice: once by the **model**, and once by the **control plane**
that chooses the lane, assembles the context, and gates the output. The control plane is
deterministic JavaScript in `api/_lib`, `backend/src` and `shared/`, so it is measurable offline
with ground-truth labels and seeded violations. The harness imports the production functions — it
never re-implements a prompt:

| Measurement | Production owner |
| --- | --- |
| question detection / type classification | `shared/interviewClassify.js` `classifyTurn` |
| playbook + tier routing | `api/_lib/playbooks.js` `pickPlaybook` |
| context selection and packing | `api/_lib/interview.js` `packCandidateContext` |
| long-session history diet | `api/_lib/interview.js` `buildHintUserContext` |
| output contracts (code / diagram / length) | `backend/src/arch.js` `interviewAnswerPolicy`, `shared/answerQuality.js` |
| structural verification gate | `shared/answerQuality.js` `implementationIssue` |
| screen-evidence attachment decision | `shared/screenContext.js` `evaluateScreenRelevance` |
| skip / logistical filtering | `shared/interviewClassify.js` `isLogisticalCheck` |
| feedback grounding (quote must be verbatim) | `api/_lib/interview.js` `groundedSoloGaps` |
| filler / hedge / jargon detection | `shared/delivery.js` `analyze` |
| assembled prompt bytes per arm | the harness, on identical inputs |

## Arms

| Arm | Status here | Why |
| --- | --- | --- |
| A — current MockMate baseline | **measured** | the production path itself |
| B — competitor principles, independently reproduced | **measured structurally** | `armB.js` re-expresses the public pattern (persona + randomized flavor + accent block + résumé-as-truth + fixed bank injected every turn) from scratch; byte size and feature presence are comparable, answer quality is not |
| C — strong single model for everything | not_run | needs a key; score A vs C on the same fixtures with Gain@BestSingle / CostSave (`arXiv:2601.07206`) |
| D — task-specific routing | **measured as A** | already implemented (`automaticHintProvider`) |
| E — small-model-first cascade | partially implemented | the fast-tier step-down is an exhaustion fallback (`FRUGAL_MAX_TOKENS`), not a quality-gated cascade; a cascade needs a cheap acceptance signal |
| F — retrieval-grounded generation | measured offline | hybrid retrieval + deterministic grounding block + lexical fallback exist (`shared/retrieval.js`, `src/lib/docs.js`); semantic sufficiency needs consented documents |
| G — bounded verification and correction | **gate measured**, retry policy not_run | `implementationIssue` + `groundedSoloGaps` ran against seeded violations; live escalate-on-fail needs a key |
| H — multi-agent | not implemented, by decision | `arXiv:2512.08296`, `arXiv:2606.05670`: negative returns once a single agent is competent, plus error amplification without a central verifier |

## Rules this harness must keep

- **Never invent a number.** Anything requiring a live model is reported as `not_run` with the
  exact command and its precondition. `liveArmsBlocked` in the output states the limitation.
- **Adjudicate label disputes against the code, not preference.** `cases.json` carries `accept`
  lists with the reason (e.g. `coding` and `dsa` share one playbook; `screen_code` on a follow-up
  keeps the visible problem attached). Genuine misses stay visible in the output.
- **Synthetic fixtures only.** No real résumé, transcript, audio, screenshot or credential shape;
  `pilot.test.mjs` fails the build if a key-shaped string appears in `cases.json`.
- **Floors are regression guards, not quality claims.** `pilot.test.mjs` pins the measured
  control-plane results so a routing/packing change that degrades them fails CI.

## Known limitations of this pilot

- The adaptive-question contract (`adm-*` cases) is checked as **shipped source text** inside
  `api/_lib/interview.js`, because `buildPrompt` is module-private and only reaches the wire through
  `interviewerTurn` with a credential. The artifact labels it `prompt_contract_source` so nobody
  mistakes it for an assembled-request measurement.
- The implementation gate is **structural** (does a required code block exist). It cannot prove the
  code runs or the answer is right; `cases.json` contains a complete-but-wrong solution to make that
  limit explicit.
- Token figures are `chars/4` estimates. Providers differ; `docs/MODEL_AND_AUDIO_REVIEW.md` used an
  o200k proxy. Pilot inputs are single-turn, so they understate a real Live turn; the
  `liveSessionInputTokens` block carries the measured live figures and is what the free-tier
  feasibility rows are computed from.
- Gemini free-tier request/token ceilings are only shown per project in AI Studio, so the harness
  refuses to hardcode a number instead of guessing one.
- Voice, latency, TTFT and end-of-turn behaviour are out of scope offline; use
  `docs/EVALS.md` Gate 0, `evals/voice/` and `evals/models/` for those.
