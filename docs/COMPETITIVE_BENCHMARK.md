# Competitive benchmark

**Status (2027-01-01):** the deterministic benchmark exists and runs in CI with
no provider key. **No MockMate-vs-competitor comparison has been executed** —
that still requires live competitor accounts and is externally blocked. What
follows separates three different things that were previously conflated:

| Tier | What it measures | Cost | Runs in CI |
|---|---|---|---|
| **Deterministic fixture tier** | Does MockMate's own answer pipeline satisfy the capability contract for each scenario? | zero | yes |
| **Real-model tier (BYOK)** | Does the *current production model* satisfy the contract? Uses a provider key the developer already pays for. | within the developer's own free tier / quota | no (opt-in) |
| **Head-to-head tier** | Is MockMate better than a named competitor product? | requires competitor accounts + authorised spend | **no — externally blocked** |

Nothing in tier 1 or 2 is a competitive claim. Only tier 3 is, and it has not
been run.

---

## 1. The deterministic benchmark (tier 1)

### What it is

A bank of **259 independently designed scenarios** across **16 MockMate
workflows**, scored by a deterministic grader (`evals/benchmark/grade.js`) that
checks *capabilities*, not prose. No LLM judge, no network, no key.

```
evals/benchmark/
  scenarioSchema.js    schema, workflow axes, capability vocabulary
  devScenarios.js      155 development fixtures  (tuned against)
  heldOutScenarios.js  104 held-out scenarios     (never tuned against)
  grade.js             deterministic capability grader
  run.mjs              runner (dry-run default; live requires two gates)
  benchmarkSplit.test.js  anti-overfitting + coverage + grader tests
  runner.test.js         spend-gate tests
```

### Anti-overfitting design

The failure mode for a self-authored benchmark is that you tune the system
until it scores well on the questions you wrote. Five properties prevent that
here, and each one is enforced by a test that fails the build:

1. **Separate files, disjoint ids.** Dev and held-out live in different modules;
   the split test fails if any id appears in both.
2. **Different domains.** The dev set uses e-commerce, developer tools, payments
   and B2B analytics. The held-out set uses healthcare, aviation, industrial
   IoT, energy, legal, education, logistics, insurance and non-profit contexts.
3. **Different roles.** The held-out set introduces roles the dev set never
   uses (clinical systems engineer, aviation software engineer, grid operations
   analyst, municipal finance officer, …). The split test requires ≥10 such roles.
4. **Different failure modes.** The held-out set is weighted toward the failure
   modes that separate a grounded system from a fluent one: ungroundable claims,
   regulatory constraints, under-specified refinements, contradictory instructions,
   requirement removal, and language switching.
5. **Machine-checkable expectations only.** Every scenario declares capabilities
   from a closed vocabulary (`scenarioSchema.js`). Prose rubrics are rejected by
   the schema, so a scenario cannot be graded by vibes.

### Capabilities measured

`executable_code`, `complexity_stated`, `requirements_addressed`,
`tradeoffs_named`, `resume_grounded`, `no_fabricated_metrics`,
`context_retained`, `requirement_change_handled`, `ambiguity_resolved`,
`multilingual_ok`, `hallucination_absent`, `concise`, `diagram_renderable`,
`no_preamble`.

**The language contract for `multilingual_ok`.** A scenario that tests language
declares `requestedLanguage` (for example `hinglish`, `hindi`, `spanish`), and
the grader requires an exact match against `detectLanguage()`. Two rules matter
and both are regression-tested:

- Without a declared language the check can only ask "is this not English?", and
  *any* language satisfies that — a Spanish answer would pass a Hinglish
  request. Declaring the language is what makes the check meaningful.
- **Hinglish is its own register.** MockMate ships it, it is written in Latin
  script, and it is neither English nor Devanagari Hindi. The detector
  identifies it by romanised-Hindi function words (`hai`, `kyunki`, `chahiye`,
  …), so an English answer and a Devanagari answer both fail a Hinglish
  request. A previous `startsWith('hi')` rule conflated the two.

Marker words must be *distinctive*. Bare `o` and `a` were once listed for
Portuguese, which read ordinary English ("a plan and a budget and a team") as
Portuguese; because an undeclared-language check treats "not English" as
success, that was a silent **false pass**. `benchmarkSplit.test.js` now pins
plain English to `en` and re-checks every Latin-script language.

### What tier 1 does **not** prove

It cannot prove algorithmic correctness, factual accuracy of novel claims, or
answer quality. `shared/answerQuality.js` is a structural check, and the grader
is a structural check. Both are necessary and neither is sufficient. Claims
about "correctness" in this repository must name which tier produced them.

### Running it

```sh
npm run eval:benchmark                 # dry run: plan, no provider calls
npx vitest run evals/benchmark/        # the enforced contract (CI)
```

---

## 2. The real-model tier (tier 2, BYOK)

Same scenarios, same grader, but answers come from a real model through a
provider key **the developer already has and already pays for**. The runner
refuses to send anything unless both gates are set, and it enforces a hard
request cap:

```sh
MOCKMATE_RUN_BENCHMARK_LIVE=1 \
MOCKMATE_BENCHMARK_MAX_REQUESTS=10 \
node evals/benchmark/run.mjs --live --provider groq --set held-out
```

Free-tier providers worth trying first:

| Provider | Note |
|---|---|
| Groq | Free developer tier, generous per-minute limit. |
| Google AI Studio (Gemini) | Free tier; key from aistudio.google.com. |
| OpenRouter | Free models with `:free` model suffixes. |
| Cerebras | Free developer tier for open models. |

The gates are tested, not merely documented: `evals/benchmark/runner.test.js`
asserts that a live run without `MOCKMATE_RUN_BENCHMARK_LIVE=1`, without
`MOCKMATE_BENCHMARK_MAX_REQUESTS`, or without `--provider` exits non-zero and
sends nothing.

**Not run in this repository yet.** A live run needs a provider key that this
environment does not have. That is an external blocker, listed below.

---

## 3. The head-to-head tier (tier 3) — externally blocked

This is the only tier that would support a competitive claim, and it has
**not** been executed.

### Competitor set and the evidence behind it

Every price below is a **snapshot with a date and a source**. Prices change;
re-verify quarterly and update the date when you do.

| Product | What it does | Pricing evidence | Source & date |
|---|---|---|---|
| **Solidroad** (YC) | AI video interview practice; sells to hiring side | No published list price. Third-party Vendr data reported a median annual contract ~$23,175 (low ~$14,715). **Treat as third-party, not vendor-stated.** | interviewflowai.com/compare/solidroad — snapshot 2026-12-18 |
| **Hyperbound** (YC) | AI **sales** roleplay and call scoring — not SWE interviews | Free tier (45 roleplays); paid is quote-based. One third-party review quoted ≈$70/user/month at 50 seats. | hyperbound.ai/pricing; outdoo.ai review — snapshot 2026-12-18 |
| **InterviewFlowAI** | AI role plays / video interviews | $1.99 per scored AI role play, no seats | interviewflowai.com — snapshot 2026-12-18 |
| **Cluely-style real-time assistants** | Real-time meeting/interview assistance marketed around low detectability | n/a | Different risk posture — MockMate does **not** market undetectability, and Live is gated on organiser authorisation. This contrast must stay visible in every public material. |
| **General-purpose AI agents** (Claude Code, Codex, ChatGPT + ad-hoc prompts) | Unstructured practice, no rubric, no changed-requirement drill, no evidence-grounded scoring | Subscription the user already pays for | Baseline to beat on *structure*, not on capability. MockMate's starter skill runs **inside** these agents, so we complement where we cannot beat. |
| **Mock interview marketplaces** (interviewing.io, Pramp, peers) | Human mock interviews | Free peer / paid pro | Human warmth and referrals we lack; we win on availability and cost. Say so honestly. |
| **System-design learning platforms** (ByteByteGo, DesignGurus-style) | Video courses + written solutions | Subscription | Content, not rehearsal. Our differentiator is active rehearsal with scoring, not consumption. |

### Known weaknesses (state these before a competitor does)

- No signed installers, no macOS/Linux build → trust gap versus polished SaaS.
- Zero users, reviews or social proof → cold start.
- Solo founder, no live payments → delivery-capacity risk.
- Human mock services give warmth and referrals we do not have.
- We have not run a head-to-head benchmark, so we have no measured quality
  delta against any named competitor.

### Plan (blocked)

1. Take 10 identical answers from the deterministic fixtures (no user data).
2. Score with (a) the MockMate pipeline, (b) an unmodified general agent with a
   generic "grade this" prompt, (c) one competitor product on a paid trial.
3. Measure inter-rater agreement, grounding (quote validity %), latency, and
   cost per score using an explicit pricing file — never assume "free".
4. Record results here with dates, exact commands and the raw artefacts.

---

## 4. Sources

- YC dates/deal: ycombinator.com/apply, ycombinator.com/blog — Dec 2026.
- Pricing snapshots: as cited per row, checked 2026-12-18. Re-verify quarterly.
- GitHub stars/forks: 0 as of 2026-12-18 — recheck before quoting.

## 5. External blockers

| Blocker | What it stops | What unblocks it |
|---|---|---|
| Competitor accounts (Solidroad / Hyperbound / InterviewFlowAI trials) | Tier 3 head-to-head | Founder obtains trial accounts; no spend beyond free tiers without explicit approval. |
| A provider key for tier 2 | Real-model scorecard | Any free-tier key from the table above, or the founder's own BYOK key. Tier 1 needs none. |
| A human reviewer | Calibrating the deterministic grader against human judgement | Founder scores ~30 sampled tier-1 answers; disagreement list becomes the grader's next fix. |
