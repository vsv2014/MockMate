# MockMate AI competitiveness assessment — 2027-01-01

> **Status addendum (2027-01-01, PR #217).** This document is a dated research record and is
> kept as written. Three of its §7 findings have since been implemented and verified, so their
> "open gap" wording above is now historical rather than current:
>
> - **P0-1 / P1 (privacy of the free route) — FIXED.** *(The IDs in this addendum were corrected on
>   2027-01-01: the body labels privacy **P0-1**, stale public claims **P0-2**, the context prefix
>   **P1-1** and logistics coverage **P2-1** — the original addendum cited P1-1/P2-3/P2-4, which are
>   different findings, and P2-4 does not exist. Since the point of the document is claim accuracy,
>   that matters.)* `provider: {data_collection:'deny',
>   zdr:true}` is now merged into every gateway request in `api/_lib/core.js` via
>   `shared/policy/providerPrivacy.js`, exactly as recommended below. Direct providers are
>   deliberately exempt (OpenAI rejects unknown top-level params). Asserted at the wire level in
>   `api/_lib/providerTest.test.js`, not just as a unit.
> - **P0-2 (a) Gemini price doubled on 2027-01-01 — FIXED.** `src/cost.js` now charges
>   $1.50/$7.50, with a dated guard in `src/cost.test.js`.
> - **P0-2 (b) Cerebras "free tiers" copy — FIXED.** `src/ApiKeys.jsx` now states the $5 /
>   30-day / payment-method trial, and the dangling "Gemini privacy note above" reference was
>   replaced with an explicit per-provider data-use disclosure.
> - **P1-1 (cache-stable context prefix) and P2-1 (wrapped meeting mechanics) — still OPEN on `main`**
>   as of `d20b192`. Three open PRs (#214, #220, #221) each implement a different fix for both; see
>   §7.4 for the measured comparison and why this document is not adding a fourth.
>
> Independently re-verified against primary sources before acting (OpenRouter provider-routing
> docs, Google's Gemini deprecation and pricing pages, Cerebras rate-limit docs). Finding 20 in
> §5 and the §7 P1-1/P2-3/P2-4 entries should be read as *"identified here, fixed in #217"*.
> Two claims worth correcting for future readers: the report's implication that native audio is
> unavailable is not right — `gemini-3.8-live` is GA and is Google's named replacement for every
> retired native-audio ID. The reason not to adopt it is grading, not availability; see
> `docs/NATIVE_VOICE_DECISION.md`. Everything else here stands.

Independent research, comparison and benchmarking of MockMate's AI architecture against the
public reference implementation at `github.com/mockmate-app/mockmate` and against published
research. **No production code was changed. Nothing was pushed. No PR was opened.**

- Baseline inspected: `main` at `ff217208220ec8edb2d44847136bdf9b55ea8d38` (`ff21720`, merge of
  PR #212). Working branch: `arena/286a6ee8-mockmate`.
- Evidence run at that head in this environment (Node 22.22.3; the repo requires Node 24, so
  exact-head CI remains authoritative for a release claim):
  `npx vitest run` → **242 files passed / 2 skipped, 2307 tests passed / 25 skipped, 73.68 s**;
  `npm run smoke:api` → **25/25**; `npm run verify:architecture` → **300 modules, 9 canonical
  contracts, 8 owned privileged exceptions**; `npm run verify:execution-ledger` → **18
  requirements, all valid, evidence present**; `npm run verify:public-boundary` → passed.
- Budget: **₹0 / $0. Zero provider calls were made.** Live model arms are declared `not_run` with
  their preconditions; **no benchmark number below is simulated or inferred from a model.**
- **Status update:** the four evidence-gated fixes in §7 Phase 0/1 and P2-1 are all implemented, but
  not all by this branch. **PR #217 landed the privacy and pricing/copy fixes first**
  (`2b8e2a7`, via `shared/policy/providerPrivacy.js`), and this branch yielded to it rather than
  competing with it; **PR #221 carries the two that #217 did not touch** — the cache-stable context
  prefix and the wrapped meeting-mechanics filter. The pilot now reports **0 checks failing on
  main** and **28/28** skip detection. §7.4 records the attribution, including what a duplicated
  fix means for the assessment's own conclusions. The rest of this document is the assessment as
  made against `ff21720` and is deliberately not rewritten to pretend the defects were never there.
- New artifacts (development evidence only, never imported by runtime code):
  `evals/pilot/{cases.json,run.mjs,armB.js,README.md,pilot.test.mjs}`; generated evidence in the
  git-ignored `evals/pilot/out/`. Guard suite passes: 4/4.

## Verdict

**MockMate's AI architecture is already competitive with, and on the dimensions that matter for a
real-time interview copilot is materially ahead of, the reference competitor — and it is aligned
with the 2026 research consensus rather than fighting it.** This is a conclusion from code, not
from our own documentation.

1. The competitor's apparent advantage is **prompt craft and a native-audio demo**, not an
   architecture advantage. It is a hackathon submission: **1 squashed commit, last dated 2026-03-17,
   zero tests, zero CI**. Its "8 agents" are one Google ADK agent (the live interviewer) plus
   seven plain FastAPI-adjacent classes; `from google.adk` appears in **exactly one file**. There is
   no agent orchestration to admire, and the 2026 scaling evidence says adding it would most likely
   hurt us (§4).
2. Its pinned model defaults are **expired or silently re-routed today**:
   `gemini-live-2.5-flash-native-audio` retired on Vertex AI **2026-12-13**; `gemini-2.5-flash`
   auto-routes to `gemini-3.5-flash-lite` since **2026-12-01**; the README advertises "Imagen 4.0"
   while `backend/agents/config.py:42` defaults `imagen-3.0-fast-generate-001`. Our registry encodes
   those same lifecycle facts with dated primary sources
   (`shared/modelRegistry.js:96-355`, `shared/currentModels.js:20-52`) and six dedicated
   lifecycle/routing test files (`api/_lib/modelLifecycle.test.js`,
   `api/_lib/lifecycleRouting.fixture.test.js`, `scripts/audit-model-lifecycle.test.js`,
   `shared/{currentModels,modelLifecyclePolicy,modelRegistry}.test.js`). **We already own the
   failure mode that broke their headline feature.**
3. On the axis that determines whether an answer is trustworthy — grounding, verification, output
   contracts, isolation, and durable accounting — the competitor has nothing comparable, and our
   offline pilot measures the control plane as correct on a held-out set (§5).
4. **There is no justified architecture rewrite, no justified new service, model, agent or
   framework.** The genuine improvements are small, dated, and cheap: one privacy regression, one
   prompt-ordering change that buys free-tier throughput, two stale-public-claim fixes, and a
   handful of coverage holes. All are in §7.

Two honest caveats. First, we have **never measured our answer quality against theirs**; the
harnesses to do it exist (`evals/run.mjs`, `evals/promptfoo`, `evals/models`, Gate 0 in
`docs/EVALS.md`) but every one of them needs authorized keys and a stated budget, which this phase
did not have. Second, our strongest claims (TTFT, end-of-turn→first-audio, Windows capture,
long-session reliability) remain **unverified on real hardware/providers** — that is recorded in
`EXECUTION_CHECKLIST.md` (`MANAGED-LIVE`, `RECORDING`, `RELEASE-*` = Blocked — external) and is not
changed by this report.

---

## 1. Our runtime path, as built (not as documented)

Traced at `ff21720`. "Verified" = code + a test that runs in CI. "Unverified" = implementation
exists but the named acceptance gate has not been passed.

| Stage | Owner | State |
| --- | --- | --- |
| Live audio → text | `src/useSystemAudio.js` / `src/useDeepgram.js` → `src/lib/deepgramTransport.js` → `public/dg-worklet.js` (ScriptProcessor fallback) → `shared/transcriptBuffer.js` | Verified contract; Deepgram itself unverified in-sandbox |
| Question detection | `shared/questionCapture.js` (`question_capture_v2_bounded`): stability + semantic completeness, staged commit 0.7–1.4 s / 4.5 s cap, revision & refinement signals, speaker attribution | Verified (regression suite) |
| Classification / routing | `shared/interviewClassify.js` (`classify_v3_live_followups`) → `api/_lib/playbooks.js` (`playbooks_v2`, 16 cards) | Verified + measured (§5) |
| Lane choice | `api/_lib/interview.js:160` `automaticHintProvider` → `api/_lib/core.js:458/502/512` `pickFast/Strong/BestProvider`; explicit user pick is honoured and never overridden (`interview.js:585-590`) | Verified (fixture `api/_lib/lifecycleRouting.fixture.test.js`) |
| Context selection | `interview.js:192` `packCandidateContext` (CONTEXT_PRECEDENCE at `:181`), `buildHintUserContext` (`:83`, diet 24 k→16 k→10 k at `:90`), `shared/screenContext.js` relevance gate, `src/lib/docs.js` + `shared/retrieval.js` hybrid retrieval with lexical fallback | Verified; semantic sufficiency unverified |
| Generation | `core.js:1711` `streamText`, `:1243` `completeJSON`, `:1456` `visionComplete`; cache-stable system split at `interview.js:601-602`; per-model thinking floor `THINKING_FLOOR` + `completionBudget` | Verified |
| Output gate | `backend/src/arch.js:264` `interviewAnswerPolicy` (IMPLEMENTATION/DIAGRAM CONTRACT, coding budgets 3600/4800/6000) → `shared/answerQuality.js` `implementationIssue`; `stripHintMeta`/`glanceLayers`; empty→`empty_output` error | Verified + measured |
| Resilience | model quarantine (`api/_lib/core.js:185-196` `isQuarantinedModel`/`quarantineModel`), provider-family bans rate 90 s / transient 30 s / quota 5 m / hard 15 m (`:802-805`), proactive quota headroom from rate-limit headers (`:93-139`), measured-TTFT EMA tie-break (`:80-91`), one frugal fast-tier retry (`interview.js:126-143`, never for a pinned model) | Verified |
| Session/answer identity | `shared/generationManager.js`, `shared/interviewState.js`, `src/lib/accountScope.js` | Verified |
| Feedback | `interview.js:844` `evaluateSolo` (+ deterministic `analyze()` delivery), `:818` `compareSoloRetry` (independent re-grade of both attempts), `shared/savedEvaluation.js`, `shared/skillsMatrix.js`, `groundedSoloGaps` (`:801`) | Verified |
| Rehearsal / Kits | `shared/rehearsal/*`, `api/_lib/rehearsal.js` (disclosure policy, `assessorOnly` never scored as candidate-visible), 12-fixture benchmark `evals/rehearsal/benchmark.mjs` | Verified |
| Duo / Room / LiveKit | `src/Room.jsx`, `src/Duo.jsx`, `core.js:1929` `mintToken`, `src/live/liveGate.js` (preflight needs protection-verified + share-verified; Linux needs explicit ack) | Contract-verified; physical meeting clients unverified |
| Managed STT | `backend/src/managedSttGateway.js` (single-use tickets, 300 s leases, PCM16/16 kHz/mono boundary), `backend/src/usageLeaseExecutor.js`, `backend/src/middleware/meter.js`, `backend/src/plans.js` | Verified incl. durable-lease fencing (PR #212) |
| BYOK vs Managed | `src/lib/apiClient.js`, `core.js:977` `managedMode()`, `docs/MANAGED_VS_BYOK.md` (BYOK default; managed prepaid-only; **no pooled free keys**) | Verified as policy + code |
| TTS | browser `speechSynthesis` only (`src/Solo.jsx:27-33`, `src/LiveCompanion.jsx:158`); no server TTS model (registry keeps a defensive deprecated entry, `modelRegistry.js:246`) | Implemented, minimal |
| Mobile/desktop parity | `shared/` contracts + `scripts/verify-architecture-boundaries.mjs`, `mobile/src/domain/*` | Contract-verified; device gates open |

**Architecture ≠ functionality check.** Things that are deliberately *not* wired and are already
registered as such (so this report does not re-count them as drift): Composio compatibility spike
(superseded), `tools/gstack` (dev-only advisory), `tools/intent-revision` (WATCH, synthetic-only),
`suggestedAlternative` (advisory, zero runtime consumers), Activepieces (copy states non-enablement),
local recording (in source, absent from the published installer).

## 2. Competitor, at code level

Read in full from a fresh clone (MIT, `backend/agents/*.py` ≈ 300 KB, `frontend/src`, 1 commit
`75563f1`, 2026-03-17).

**What is genuinely good and worth learning from**

- **Persona depth.** `personas.json` (13 personas × interviewer profiles, personality and
  conversation guidance) plus a 22-accent `ACCENT_GUIDANCE` table (`interview_engine.py:365-680`)
  and per-session randomization from 5 pools × 3 + 6 opening packs (`:69-152`, "243 style
  combinations"). Purposeful variety engineering; our equivalent is `shared/customInstructions.js`
  + Kits, which is user-authored rather than author-authored.
- **Resume-relevance filter.** The instruction never to force an irrelevant résumé item into a
  question, with worked counter-examples (`interview_engine.py:480-500`), and the
  "transcript is king / strong résumé + weak answers = low scores" calibration ladder
  (`feedback_compiler.py:38-110`) are well-written constraints. Our `CONTEXT_PRECEDENCE` and
  `SOURCE_MODE_POLICY` are stricter in effect but less explicit about the *role-relevance* filter.
- **Transcript merge on reconnect.** Longest-common-prefix merge so a reconnecting client cannot
  truncate history (`interview_engine.py:855-900`), plus a bounded 24-turn replay with an explicit
  "do not re-greet / do not repeat the question" resume block (`:1180-1250`). Worth stealing the
  *idea* of an explicit resume instruction; our `shared/interviewState.js` already fences
  generations.
- **Native-audio UX.** One round trip, natural intonation, server-side VAD with tuned
  `silence_duration_ms=1600`, `prefix_padding_ms=450` (`:1300-1310`), `session_resumption`, and
  `context_window_compression` at 100 k/80 k to survive long sessions (`:1315-1325`). This is the
  single item where they have engineering we do not — and it is the one item where their own
  defaults are now retired (§3 of the SKIP/EXPERIMENT notes, and §7 P3-E).
- **Product-shape ideas:** mock hiring decision letter, shareable performance card, next-interview
  recommender with an anti-repeat rule (`next_interview_recommender.py:75-136`). Those are
  *product* decisions with real retention value, not AI-architecture wins.

**Where the advantage is marketing rather than engineering**

| Claim | Code reality |
| --- | --- |
| "8 specialized agents" + "Google ADK orchestration" | ADK imports in **one** file (`interview_engine.py:33-40`); the other 7 are classes called directly from FastAPI routes; no inter-agent messaging |
| Rigorous evaluation | **No tests, no CI, no eval harness anywhere in the repo.** Scoring is one LLM call returning JSON (`feedback_compiler.py:302-440`); `json.loads` with no schema validation, no reference answers, no blind/pairwise protocol, no second judge |
| Cloud architecture advantage | Firestore + Cloud SQL + Pub/Sub + GCS + Vertex for a single-agent interview; `save_live_blob=True` persists raw audio to artifacts; CORS is `allow_origins=["*"]` **with** `allow_credentials=True` (`main.py:66-80`) |
| Authorization | `user_id` arrives as a **query/form parameter**; no `Depends`, no bearer verification in `main.py`; the WS handler only checks ownership *if* the client supplies `user_id` (`interview_engine.py:1147-1157`). Any reachable caller can read or write any session, transcript, résumé or feedback. This is precisely the open-relay pattern our `docs/MANAGED_VS_BYOK.md` §Security (arXiv:2606.12212) tells us to avoid, and the pattern our `backend/src/middleware/{auth,meter}.js` + `src/lib/accountScope.js` exist to prevent |
| Reliability | tenacity retries on 429/503 (5 attempts) — but no fallback model, no provider cooldown, no rate-limit header tracking, no cost accounting, no budget control, no structured-output repair path |
| Multimodal | per-frame webcam posture scoring with an LLM (`posture_analyzer.py:95-130`, ≥30 s spacing, `max_output_tokens=512`): uncalibrated subjective scores fed straight into the hiring decision, billed per frame, no golden set, no inter-rater check |
| Currentness | docstrings say "Gemini 2.0 Flash" / "Gemini 1.5 Flash", config says `gemini-2.5-flash` (auto-rerouted since 2026-12-01), README says "Imagen 4.0" vs `imagen-3.0-fast-generate-001`; the Live model retired on Vertex 2026-12-13 |

## 3. Research, and what is new relative to our register

`docs/RESEARCH_RELIABILITY_2026-12-02.md` already classifies FrugalGPT (EXPERIMENT), RouteLLM
(EXPERIMENT), AgentSysBench (ADOPT), AgentDojo (ADOPT), Speculative Actions (ADOPT),
Speculate-with-Memory (EXPERIMENT), SpecBox (REJECT), FD-VAD/AdaSpec/Smart-Turn/LiveKit turn
detector (EXPERIMENT/DEFER), SMMBench (DEFER); `EXECUTION_CHECKLIST.md` RADAR records PR #199 as
WATCH/dev-only. Not repeated here. The register's **gaps** are the papers below, plus the
verification that today's free-tier facts still hold.

| Work | Mechanism and reported evidence | Reproducibility / license | Applicability to MockMate | Decision |
| --- | --- | --- | --- | --- |
| **LLMRouterBench** (arXiv:2601.07206, Jan 2026) | 400 k+ instances, 21 datasets, 33 models, 10 routers; metrics `Gain@Random`, `Gain@BestSingle`, `Gap@Oracle`, `PerfGain`, `CostSave`. Top routers: **+4 % accuracy or −31.7 % cost** vs Best Single; **commercial routers including OpenRouter's own fail to reliably beat a static Best Single**; residual Oracle gap is dominated by *recall* failures; larger ensembles show diminishing returns vs careful curation | Code+data released, `github.com/ynulihao/LLMRouterBench` (Findings@ACL'26); no weights to import | Directly tests the premise behind adopting a learned router. Our lanes + measured-TTFT + header-aware selection *are* the "careful curation" side of the trade-off | **SKIP the learned router. ADOPT the metric vocabulary** — add `Gain@BestSingle`, `CostSave`, `Gap@Oracle` to `evals/models/benchmark.mjs` so any future router claim is falsifiable |
| **Towards a Science of Scaling Agent Systems** (arXiv:2512.08296v3, Google; 260 configs, 5 architectures, 3 model families) | Predictive fit only **R²=0.373** (0.413 task-grounded). Capability saturation: once single-agent accuracy >~45 %, extra agents give **negative** returns (β=−0.236, p=0.004). Tool-heavy tasks pay a coordination tax (β=−0.096). Independent agents amplify errors **17.2×**; centralized 4.4×. Overall MAS mean effect **−0.3 %** (95 % CI −58.7 %…+77.2 %) across six benchmarks; +80.8 % on decomposable financial reasoning, −70 % on sequential planning | Paper + published analysis; not a runtime dependency | An interview turn is a sequential, tool-light, single-objective task where our baseline is already strong → exactly the regime the study says not to multi-agent | **SKIP multi-agent for Live/Solo answers.** Revisit only for a parallel, decomposable job (deep JD/company research) behind an explicit "slow" button |
| **Do More Agents Help?** (arXiv:2606.05670) | Six MAS configs vs one single-agent reference across ten benchmarks, same model/tools/step limits: only EvoAgent beats it (79.70 vs 76.65); LLM-Debate +9.67 on HumanEval but −1.96 pooled at **1.39×** tokens; ChatEval +22.25 on IFEval but trails pooled at **4.34×** tokens | Framework paper | Same conclusion; also warns that per-task wins are not pooled wins — relevant if anyone proposes "add a debate step for coding" | **SKIP**; cite when refusing |
| **Self-Correction as Feedback Control** (arXiv:2604.22273) | Two-state Markov model; iterate only when `ECR/EIR > Acc/(1−Acc)`; sharp near-zero EIR boundary (≤0.5 %). Most models **degrade** under self-refine (GPT-5 −1.8 pp); only o3-mini +3.4 pp, Opus 4.6 +0.6 pp. A **verify-first** prompt cut EIR 2 %→0 % and turned −6.2 pp into +0.2 pp (McNemar p<10⁻⁴) on a weak model, and did **nothing** on already-sub-threshold models | Single-author preprint, modest scale, no artifact cited | Our retry paths are *not* blind self-refine: `implementationIssue` fails the turn (external signal) and `compareSoloRetry` re-grades both attempts independently (external verifier). The missing piece is a cheap "is this already right?" gate before spending a second call | **EXPERIMENT (bounded):** add a verify-first directive on the frugal retry only; measure EIR/ECR proxies on the pilot corpus before generalizing |
| **Decomposing LLM Self-Correction** (arXiv:2601.00828) | Intrinsic correction 16.7–29 %; **model-generated error hints made correction worse for every model tested** (GPT-3.5 26.8 %→15.5 %); iterative re-solving helped weak models 3×, strong models not at all | Preprint | Argues against "feed the model its own critique" prompts; supports our pattern of *deterministic* contracts + *independent* grader | **ADOPT the principle (already implemented); no code change** |
| **When Do Explicit Verifier Verdicts Help** (arXiv:2612.19424, Dec 2026) | Same evidence, different presentation: explicit verdicts/margins cut false accepts **10.7 pp** and terminal failure 3.7 pp in math; no benefit where the agent already had a good decision rule | Dec 2026 preprint, DOI pending | Our `_routing`, Operations traces and ABL digests already expose verifier state to humans; this argues for surfacing *why a retry fired* in the UI, not for a new verifier | **EXPERIMENT (cheap UI/telemetry only)** |
| FrugalGPT / RouteLLM / RAGAS / LiveCodeBench / IFEval / FActScore / MT-Bench / Chatbot Arena (arXiv:2305.05176, 2406.18665, 2309.15217, 2403.07974, 2311.07911, 2305.14251, 2306.05685) | Author-reported; already in the register where applicable | Public code, Apache/MIT | Re-checked, not repeated: our lane routing is the no-training FrugalGPT analogue (`docs/MANAGED_VS_BYOK.md`); `groundedSoloGaps` is the FActScore-style atomic-support idea implemented deterministically (verbatim-quote check); `evals/run.mjs` uses **one fixed judge** with `rubric.md` and MT-Bench-style scoring | **IMPROVE EXISTING (measurement):** MT-Bench's own lesson is judge bias — add position-swapped pairwise comparison and a second judge sample to `evals/run.mjs`/`evals/promptfoo`, keep deterministic checks primary |
| LiveCodeBench / IFEval specifically | Contamination-resistant code dating; instruction-following with programmatic checkers | Public datasets, code available | Our coding answers are the highest-value surface and the pilot's weakest gate (structural only) | **EXPERIMENT:** reuse `evals/models` fixtures + a sandboxed execution step behind the existing `shared/codeRunnerPolicy.js` allowlist. No new service |
| **SMMBench / long-session memory** (already DEFER in register) + Gemini Live context-window-compression pattern | — | — | Our history diet + `generationManager` fencing already bound long sessions; compression is a provider feature, not a need | **DEFER** (unchanged) |
| Real-time turn detection (FD-VAD, Smart Turn v3 BSD-2, LiveKit turn-detector custom terms) | already EXPERIMENT/DEFER in register | — | Voice corpus rule already written in `evals/voice/README.md` (≥30 labelled questions across 4 recordings, ≤+50 ms p95) | **UNCHANGED — external acceptance required** (consented audio) |

## 4. Free-tier, BYOK and Managed: verified 2027-01-01

Official sources read today. Consumer free tiers are used only through the **user's own key**;
nothing here is pooled (§ `EXECUTION_CHECKLIST.md` LIFECYCLE, `docs/MANAGED_VS_BYOK.md`).

| Provider / route in our registry | Verified state 2027-01-01 | Consequence |
| --- | --- | --- |
| `gemini_flash_lite` → `gemini-3.5-flash-lite` | Free tier exists; paid $0.30 / $2.50 per M; **free-tier content is used to improve Google products**; cache read $0.03 | Correct default for cheap fast lane. Privacy note already ships in onboarding (`src/ApiKeys.jsx` "Gemini privacy note"); keep it |
| `gemini` → `gemini-3.6-flash`, `gemini_3_flash` → `gemini-3.8-flash` | Free tier exists; **prices doubled on 2027-01-01** to $1.50 / $7.50 per M (intro $0.75/$3.75 expired), cache read $0.15, cache storage $1/M/h | Our own `docs/MODEL_AND_AUDIO_REVIEW.md` predicted this exact date, but **`src/cost.js:20` still holds the $0.75/$3.75 row** → the session gauge understates Gemini by 2× from today (§7 P2-3) |
| Gemini 2.5 family | Deprecated 2026-11-02; **2.5 access limited to accounts that previously used it**; `gemini-2.5-flash` auto-routes to 3.5-flash-lite at the new model's rates since 2026-12-01 | Already encoded as `status:'unavailable', scope:'tier'` with dated sources (`shared/modelRegistry.js:129-146`) — the classification the competitor's `config.py:39` lacks |
| Groq → `openai/gpt-oss-120b` | **Free plan: 10 RPM, 100 RPD, 8 000 TPM, 200 000 TPD**; cached tokens do **not** count toward limits; limits are per **organization** | The binding constraint for a Live session is **TPM, not RPM**: at the documented mid-session input of ≈4 300 tokens only ≈1 answer/minute fits. This is why our history diet, budget-saver step-down and header-aware routing exist — and why §7 P2-2 (cache-prefix ordering) is the biggest zero-cost throughput win available |
| Cerebras → `gpt-oss-120b` | **No standing free tier**: $5 credit, requires a payment method, expires in 30 days, documented "not intended for production"; Free Trial 5 RPM / 30 K uncached TPM | `src/ApiKeys.jsx:598` advertises "Gemini / Cerebras free tiers" → inaccurate public copy (§7 P2-4) |
| OpenRouter `openrouter::openrouter/free` (`shared/modelRegistry.js:1`) | Free-models router exists, filters by required features, falls back **only to other free models**; **20 RPM, 50 RPD** below $10 lifetime credits → 1 000 RPD above; failed attempts count toward the daily cap; negative balance ⇒ 402 even on `:free`; **default `data_collection:"allow"`** | Two findings: (a) a 90-minute/60-question session needs **60 RPD > 50 RPD** — the free route cannot finish a long Solo session by itself (our fallback ordering already absorbs this; record it in the docs); (b) **we never pin `provider.data_collection:"deny"` / `zdr`**, so a résumé-transmitting free request may land on a provider that stores and trains. This is the one P1 gap in the whole assessment (§7 P1-1) |
| Anthropic (native adapter `api/_lib/anthropicAdapter.js`) | Live never routes to models that cannot disable up-front thinking (`claudeLowLatencyThinking`, `modelRegistry.js:515-525`); Sonnet 5.5 uses `between_tools`; 400 → retry once without thinking | Correct and evidence-backed; keep |
| Deepgram (STT) | `nova-3` primary / `nova-2` degraded; **Flux v1.5 is not a drop-in** (`/v2/listen` only, turn events replace endpointing, no smart_format/diarization, mono only) | Decision recorded with date in `shared/modelRegistry.js:571-591`; a transport change is required before adoption → **EXPERIMENT, external acceptance** |
| Local / open-weight | Not implemented. `gpt-oss-120b`/Qwen3.8-27B are Apache-2.0 open-weight and reachable only *through* hosted providers today | Keep as a third, clearly labelled lane (BYOK / Managed / local). No evidence yet that local inference meets the Live latency bar on a laptop; do not add it on preference alone |

**Policy checks that passed:** no provider key in renderer/installer/source (invariant 1 +
`verify:public-boundary`); managed mode never selects a free consumer key
(`core.js:977`, `backend/src/plans.js`, `middleware/meter.js`); no silent free→paid switch
(`configuredModel` returns `openrouter/free` rather than a paid default when a retired `:free`
choice is excluded, `shared/modelRegistry.js:425-431`; six lifecycle/routing test files assert it, and
`api/_lib/interview.js` never substitutes a paid model into a `:free` fallback list).

## 5. Pilot benchmark — measured results (offline, zero cost)

`node evals/pilot/run.mjs` **as run against `ff21720`** (the assessed head), 32 held-out synthetic cases across coding, debugging,
algorithms, system design, behavioural, résumé grounding, Hinglish, screenshots, adaptive-question
policy, transcript/feedback quality, skip filtering, injection shape and a 40-turn long session. The
harness imports the production functions; it does not re-implement a single prompt.

| Measurement | Result | Reading |
| --- | --- | --- |
| Question-type accuracy (adjudicated synonyms) | **25/25 (1.000)** | Detection/classification is not a weak surface |
| Playbook routing / tier routing | **13/14 · 14/14** | The single miss is `hr-01` → `general`, which is *role-family gating by design* (`pickPlaybookKey` reserves `hr_situational` for HR profiles); tier — the thing that actually sets budget and lane — is 14/14 |
| Code-contract detection (`requiresImplementation`) | **13/13** | Includes "no code", "explain only", "console.log it", Hindi-flavoured code asks and follow-up transforms |
| Screen-evidence relevance gate | **3/3** | Attaches to a deictic code question and a coding follow-up, refuses to attach a stale SQL screen to "Tell me about yourself" |
| Skip / logistical filter | **26/28** | Two real misses (`isLogisticalCheck` is fully anchored, so "Can you hear me **okay**?" and "**Sorry**, my mic was muted, one second." slip through). Model-side `[SKIP]` contract is the second line of defence, so impact is a wasted card, not a wrong answer |
| Structural verification gate | recall **1.00**, precision **1.00** (1 TP / 0 FN / 0 FP / 6 TN) | Small seeded set; **explicitly structural** — a complete-but-wrong implementation is *not* caught (fixture `algo-01-c` exists to make that limitation visible rather than hidden) |
| Feedback grounding validator | **2 accepted / 3 rejected, all accepted quotes verbatim** | `groundedSoloGaps` dropped the out-of-range gap, the interviewer-worded gap and the duplicate index — a deterministic FActScore-style atomic-support check |
| Delivery analysis | fillers 4/2, hedges 3/2, jargon 1/1; **0 missed detections** across the seeded term lists | Deterministic scoring signal that no judge model can hallucinate |
| Unsupported first-person claim probe | flagged `graphql/rust/costs` and `kubernetes`; clean on the grounded answer | Probe only, honestly labelled; the real guard remains `SOURCE_MODE_POLICY` + `groundedSoloGaps` |
| Context placement failures | **0** | Candidate text reached only the user block; no question text leaked into a system block |
| Assembled input, Arm A | mean **1 213** est. tokens (p50 1 206 / p95 1 413) for single-turn fixtures | Understates a real turn; see next row |
| Arm A vs Arm B (competitor pattern), same profile + question | **4 853 vs 3 442 chars** (Arm B = mean of 8 session-flavour draws per case, because that pattern randomizes its prompt) | Our control plane costs ≈1.4 k more chars (≈350 est tokens, ≈4 % of a Groq-free 8 000 TPM minute) to buy classification, per-turn contracts, source-mode policy, screen gating and retrieval precedence. A real but small trade-off — the routing/gate rows above are what it buys |
| Adaptive interviewer prompt contract (`GROUNDING (mandatory`, one-question-at-a-time, follow-up reaction rule, filler ban) | **0 missing clauses** | Verified as **shipped source text** in `api/_lib/interview.js:260-305`, because `buildPrompt` is module-private and only reaches the wire through `interviewerTurn` with a credential. Labelled `prompt_contract_source` in the artifact — it is not an assembled-request measurement |
| Live-session input (documented measurements) | 1 280–1 550 system; ≈2 100 first turn; ≈4 300 mid; ≈5 600 coding follow-up | Groq-free feasible rate: **3 → 1 → 1 answers/minute** as history grows |
| 60-question session vs OpenRouter free | 60 RPD needed vs **50 RPD** cap | The free route cannot carry a long session alone; our provider ordering absorbs it — say so in the docs |

At `ff21720` the harness reported **3 checks failing on main** (`openrouter-free-route-data-policy` P1, `cerebras-free-claim` P2,
`gemini-price-step` P2) and skip detection **26/28**. All four are closed by the commits recorded in
§7.4; the re-run at `b9ecfe3` reports **0 failing checks** and **28/28**. The rows above are kept as
the baseline they were measured against.

**Not measured, and why:** arms C, E, G-retry, F-semantics, TTFT, end-of-turn→first-audio, judge
agreement and cost reconciliation all need either provider credentials or consented audio under a
stated budget. `run.mjs` prints `provider calls: 0` and the JSON carries `liveArmsBlocked` with the
exact commands. Reporting model-quality numbers here would have meant inventing them.

## 6. Capability matrix

Classifications: **BETTER** ours is better — preserve · **DONE** already implemented ·
**EQUIV** equivalent, no change justified · **IMPROVE** improve existing implementation ·
**EXPERIMENT** · **NEW** new implementation justified · **EXTERNAL** external acceptance required ·
**SKIP**.

| # | Capability | Our implementation (exact refs) | Competitor / industry | Research evidence | Test evidence | Advantage / disadvantage | Actual gap | Class |
|---|---|---|---|---|---|---|---|---|
| 1 | Orchestration model | Deterministic per-turn pipeline, no agent graph: `api/_lib/interview.js:553-693`, `:694-800`, `shared/generationManager.js` | 1 ADK agent + 7 direct classes; `tools=[google_search]` **inside the live turn** (`interview_engine.py:1272`) | 2512.08296 (negative returns past ~45 % single-agent; −39…−70 % sequential; 17.2× vs 4.4× error amplification); 2606.05670 (4.34× tokens for a pooled loss) | §5 25/25, 14/14 tiers; 2307 tests | **Ours is better**: predictable latency, no inter-agent handoff loss; their in-loop search adds unbounded turn latency | None | **BETTER / SKIP** their pattern |
| 2 | Model registry + lifecycle | 7-state lifecycle with dated official sources, tier-scoped unavailability, expiry-aware discovery, advisory-only `suggestedAlternative`: `shared/modelRegistry.js:96-388`, `shared/currentModels.js:20-52`, `scripts/audit-model-lifecycle.mjs` | Four hardcoded env defaults, one retired (`config.py:37-42`) | Provider deprecation pages verified 2027-01-01 | `api/_lib/{modelLifecycle,lifecycleRouting}.test.js`, `shared/{currentModels,modelRegistry,modelLifecyclePolicy}.test.js` | **Ours is better** by a wide margin | None | **BETTER** |
| 3 | Routing / lanes / fallback | `automaticHintProvider` + `pickFast/Strong/BestProvider` (`core.js:458-520`), measured-TTFT EMA (`:80-96`), verified-route TTL, quarantine (`:190`), header-driven pre-avoidance (`:99-139`), frugal retry (`interview.js:126-143`), explicit pick honoured (`interview.js:585`) | Single fixed model per agent; tenacity retries only | LLMRouterBench: learned/commercial routers often lose to static Best Single; curation > ensemble size | `api/_lib/providerHealth.test.js`, `providerErrors.test.js`, `streamReliability.test.js` | **Ours is better** (no evidence a learned router beats this on interviews) | No falsifiable router metric yet | **BETTER + IMPROVE** (add Gain@BestSingle/CostSave/Gap@Oracle to `evals/models`) |
| 4 | Free-tier strategy | Groq/Cerebras/OpenRouter/Gemini free defaults, `openrouter/free` route, budget-saver step-down, history diet | Uses paid Vertex for everything (no free path) | Free-tier caps verified §4 | `EXECUTION_CHECKLIST.md` LIFECYCLE; §5 economics | **Ours is stronger on cost**, and honest about it | Free route cannot finish a 60-question session (50 RPD); Groq TPM binds Live to ~1/min | **IMPROVE** (docs + §7 P2-2) |
| 5 | BYOK vs Managed separation | BYOK default; managed prepaid, metered, allowlisted; no pooled keys: `docs/MANAGED_VS_BYOK.md`, `core.js:977`, `backend/src/{plans,middleware/meter,usageLeaseExecutor}.js` | Single hosted path, server-side Vertex, no metering, `user_id` from client | arXiv:2606.12212 open-relay findings | `backend/src/routes/transcribe*.test.js`, `usageLeases.test.js`, `meter.test.js` | **Ours is better** | None | **BETTER** |
| 6 | Prompt construction | Split stable/volatile system blocks (`interview.js:601-602`), 16 versioned playbook cards (`api/_lib/playbooks.js`), CONTEXT_PRECEDENCE, SOURCE_MODE_POLICY, per-turn requirement blocks | One very long per-session prompt (accent + flavor + bank + phases) rebuilt each connect | Prompt/context engineering; Groq: cached tokens exempt from rate limits | `api/_lib/interview.hintOutput.test.js`, `shared/customInstructions.test.js`; §5 A-vs-B bytes | **Ours is better** in structure; theirs is richer in *persona flavour* | Retrieved docs are placed **before** the résumé/JD prefix (`interview.js:217-226`) → cache invalidation when retrieval changes | **IMPROVE** (§7 P2-2) |
| 7 | Persona / style customization | User-authored `shared/customInstructions.js` (12 k store / 5.2 k pack, section routing), Kits, `shared/interviewConfig.js` | 13 author personas, 22 accents, randomized session flavor | — | `shared/customInstructions.test.js` | Different product shape; ours is user-owned, theirs is author-owned | No author-grade persona library for Duo/Room | **EQUIV** (product decision, not an AI gap) |
| 8 | Adaptive questions & follow-ups | `interviewerTurn` (`interview.js:306`), follow-up classification with parent topic/type, `followupDepth` light/deep, relentless drill, one regeneration of filler/repeat | Phase script + bank `follow_ups` "rephrased naturally", flavor-driven hypotheticals | 2512.08296 (sequential tasks: single agent wins) | `shared/interviewClassify.test.js`, `classificationAuthority.test.js`, §5 | **EQUIV**, ours is measurable | Their "one unexpected hypothetical / 30-second version" probes are nice *content* ideas for playbooks | **IMPROVE (content only)** |
| 9 | Résumé grounding | `packCandidateContext` modes per class, `SOURCE_MODE_POLICY`, `groundedSoloGaps` verbatim check | "Résumé is the ONLY source of truth" + role-relevance filter, enforced by prompt text alone | FActScore-style atomic support | `shared/resumeFacts.test.js`, §5 (2/3 rejected, all verbatim) | **Ours is better** (validator, not just a request) | No explicit *role-relevance* filter sentence | **IMPROVE** (§7 P3-1) |
| 10 | Coding answers | DSA playbook v3, IMPLEMENTATION CONTRACT, language contract, `codeRunnerPolicy` | `algorithm_guru` persona asks for approach/complexity; no gate | LiveCodeBench; self-correction needs external feedback (2601.00828) | `shared/answerQuality.test.js`, `api/_lib/languageContract.test.js`, §5 13/13 | **Ours is better** structurally | Gate is structural; cannot prove code runs | **EXPERIMENT** (§7 P3-2) |
| 11 | System design | `system_design` playbook v2 + DIAGRAM CONTRACT + mermaid constraints; `shared/rehearsal/*` LLD rehearsal with disclosure policy and changed-requirement drill | `system_designer` persona prompt | — | `tests/rehearsal.test.js`, `docs/ARCH_INTERVIEW_QUALITY.md` | **Ours is better** (rehearsal + rubric anchoring) | Visual/whiteboard capture only via screenshot | **BETTER** |
| 12 | Behavioral | `behavioral` STAR playbook, resume-full context need, HR/sales/PM/design/ops cards | 13 personas incl. investment_banker/consultant with STAR demands | — | §5 tier 14/14 | **EQUIV** | HR-shaped probes for an engineering profile route to `general` | **IMPROVE** (§7 P3-3) |
| 13 | Screenshot / multimodal | Explicit capture → bounded queue → `visionComplete` + text-repair → `screenContext` normalized records → **relevance gate** → optional attach; no OCR-first stage | Per-frame webcam posture LLM scoring + aggregation into the hiring decision; no relevance gate, no golden set | Grounded evaluation; uncalibrated LLM scores are unstable | `shared/screenContext.test.js`, `api/_lib/visionPolicy.test.js`, §5 3/3 | **Ours is better** (gating + privacy bound: fresh ≤3 min, capped sizes) | Posture/presence is a *product* feature they have and we don't | **EQUIV for AI**; product idea only |
| 14 | Real-time voice | Deepgram Nova-3 streaming + worklet + endpointing 300 ms + capture controller + speculative early answer; LiveKit for Duo/Room; `speechSynthesis` for output | Gemini Live **native audio**, bidirectional 16 k→24 k PCM, server VAD tuning, proactive audio, affective dialog, session resumption, context compression | FD-VAD / Smart Turn / LiveKit endpointer (register: EXPERIMENT); 2512.08296 n/a | `evals/voice/*` contract exists but **no corpus**; `src/live/hintTransport.test.js`; no live audio measured | **Theirs is the only genuine AI-architecture advantage**, and it is currently pinned to a model retired on Vertex 2026-12-13 | We have never measured end-of-turn→first-audio against a native-audio baseline | **EXPERIMENT + EXTERNAL** (§7 P3-E) |
| 15 | Feedback / scoring | `evaluateSolo` + `REPORT_JSON_FIELDS` verdicts + deterministic `analyze()` + grounded gaps + `compareSoloRetry` independent re-grade + saved-evaluation drift checks + skills matrix progress | Single LLM call → 0-100 dimensions + decision letter; `_safe_score` clamp; hardcoded role thresholds | MT-Bench (judge bias); 2601.00828 (self-feedback hurts) | `shared/savedEvaluation.test.js`, `api/_lib/soloRetry.test.js`, `shared/delivery.test.js`, §5 | **Ours is better** (deterministic + independent-verifier signals) | Judge protocol not position-swapped, no second judge | **IMPROVE** (§7 P2-5) |
| 16 | Structured outputs / validation | `extractJSON`, per-shape validators, `stripHintMeta`, empty/whitespace rejection, `reportSchema`, repair prompts | `response_mime_type=application/json` then `json.loads`; raises "invalid JSON, try again" | — | `api/_lib/emptyHint.test.js`, `interview.hintWhitespace.test.js`, `streamTermination.test.js` | **Ours is better** | — | **BETTER** |
| 17 | Cost / latency / accounting | `traceContext`, stage timings, p50/p95/p99 in `scripts/session-report.mjs`, durable leases + atomic reservations, `src/cost.js` gauge | No metering, no budget, no accounting | AgentSysBench (component attribution) | `backend/src/meteringDurable.test.js`, `usageLeases.test.js`, `sttStreams*.test.js` | **Ours is better** | `src/cost.js` Gemini row stale by 2× from today | **IMPROVE** (§7 P2-3) |
| 18 | Evaluation harnesses | 6 harnesses: `evals/run.mjs`, `evals/models`, `evals/promptfoo` (real `streamHint`), `evals/rehearsal`, `evals/voice`, `evals/operationsReplay` + new `evals/pilot` | **None** | RAGAS/Inspect/Promptfoo conventions | 4/4 pilot guards; 2307 tests | **Ours is better** by an order of magnitude | No committed answer-quality baseline; live arms unrun | **IMPROVE** (§7 P2-5) |
| 19 | RAG / memory / isolation | `shared/retrieval.js` chunking + hybrid + diversity rerank + `groundingBlock` with untrusted-data wrapping; lexical fallback; account/Kit scoping; embedding-space guard | Server-side résumé storage; no retrieval; no isolation | SMMBench (register: DEFER); 2612.26750 silent-failure evidence | `shared/retrieval.test.js`, `src/lib/docs.test.js`, `docs.accountIsolation.test.js`, `embeddingCancellation.test.js` | **Ours is better** | Semantic sufficiency unmeasured | **BETTER + EXTERNAL** |
| 20 | Privacy of free routes | No ZDR/`data_collection` pinning on OpenRouter; Gemini free-tier training note ships in onboarding | Prompts/resumes/audio stored in Firestore/GCS on paid Vertex (no training use, but retained) | OpenRouter docs: default `data_collection:"allow"`; unknown policies assumed retaining | `arms.privacyChecks` in `evals/pilot/out/latest.json` (3 failing) | **Theirs is arguably safer on retention, ours is safer on key custody** | Yes — one request-body parameter | **IMPROVE** (§7 P1-1) |
| 21 | Multilingual / Hinglish | 12 interview languages incl. **Hinglish on main since PR #211 (merged 2027-01-01, after this assessment's baseline head `ff21720`)**: `src/lib/languages.js` maps it to Deepgram `language=multi` + `en-IN` TTS, `src/lib/hinglish.test.js`; `language` plumbed to prompts and STT | 22 *accent* styles; transcription language env pin `en-US`; a whole commit devoted to ignoring foreign-script ASR artifacts in feedback | — | `api/_lib/languageContract.test.js` | Mixed: ours is language-selection breadth, theirs is accent performance; **they explicitly penalize nothing for ASR artifacts — we must not copy that** Hinglish is code-complete on main; its **live-audio acceptance is still open** (PR #211 records Metro/native/API-smoke not run) | **EXTERNAL** (§7 P3-4) |

## 7. Ranked improvement plan

Ranked by expected answer-quality gain, then reliability, latency, cost, effort, risk, commercial
value. **Nothing here is a rewrite, a new service, a new model vendor, a new framework or an extra
agent.** Every item is an extension of an existing owner.

### Phase 0 — correctness of claims and privacy posture (same week, ₹0, no keys needed)

**P0-1 / P1 · OpenRouter free route: pin the data policy.** `IMPROVE EXISTING` — **implemented in #217 (`2b8e2a7`)**, see §7.4
- File: `api/_lib/core.js` — where the OpenAI-compatible client is built for `baseOf(id) ===
  'https://openrouter.ai/api/v1'` (`resolveProvider:679-683`, request construction in
  `completeJSON:1243` / `streamText:1711`), plus `createTextCompletion:1201`.
- Change: add `provider: { data_collection: 'deny' }` (and `zdr: true` where the account supports
  it, per OpenRouter's per-request semantics) for **every** MockMate OpenRouter request, not only
  the free route; keep `require_parameters: true` off unless a probe shows a route ignoring a
  parameter we depend on. Fail closed: if the filter yields no endpoint, surface the existing
  `no_provider`/`all_providers_cooling` error rather than silently dropping the filter.
- Acceptance: a red-first unit test asserting the outgoing body carries the filter for
  `openrouter::openrouter/free` and a pinned `openrouter::…` model, and that no fallback path drops
  it; `node evals/pilot/run.mjs` flips `openrouter-free-route-data-policy` to `passed`; a
  `EXECUTION_CHECKLIST.md` row (`PRIV-FREE`, Verified with commit + test name); one line in
  `docs/MANAGED_VS_BYOK.md` and the OpenRouter help entry in `src/ApiKeys.jsx:597`.
- Cost: $0. Effort: ~2 h + review. Risk: fewer eligible free endpoints → more fallbacks; mitigate by
  measuring `free_model_daily_requests` remaining via `GET /api/v1/key` in the Ready Room probe.
- Dependency: none. (An account-wide privacy-setting alternative exists but is per-account and
  unverifiable from the client, so the request parameter is the enforceable one.)

**P0-2 · Fix two stale public claims.** `IMPROVE EXISTING` — **implemented in #217 (`2b8e2a7`)**, see §7.4
- Files: `src/cost.js:20` (Gemini 3.6/3.8 Flash → `$1.50/$7.50`, keep the intro row commented with
  its expiry), `src/ApiKeys.jsx:598` (Cerebras is a $5/30-day trial, not a standing free tier).
- Acceptance: pilot check `gemini-price-step` and `cerebras-free-claim` both pass; a unit assertion
  that every `PRICING` row carries a `verifiedAt`-style comment; `npm run verify:public-boundary`
  and the landing/README release-consistency check if copy changes.
- Cost: $0. Effort: ~40 min. Risk: none (gauge is explicitly "not an invoice").

### Phase 1 — free-tier throughput and latency, no new spend

**P1-1 · Order the packed context so the stable prefix stays cached.** `IMPROVE EXISTING` — **implemented in #221**, see §7.4
- File: `api/_lib/interview.js:217-226` — in the `hasRag && extra` branch, retrieved documents are
  pushed **before** the résumé fact card and JD block. Retrieval results change per turn, so every
  change invalidates the résumé/JD prefix for OpenAI-style prefix caching and Anthropic breakpoints,
  and burns Groq's TPM-exemption for cached tokens (§4).
- Change: emit `CONTEXT_PRECEDENCE → identity → RESUME → JD → RETRIEVED DOCS → screen` in both
  branches; keep labels byte-identical. This is a re-ordering only — no new context, no size change.
- Acceptance: extend `api/_lib/interview.test.js`/`packCandidateContext` cases to assert (a) the
  first N characters are byte-identical across two turns whose retrieval results differ, given an
  unchanged profile; (b) nothing dropped or duplicated; (c) `npm run verify:duplication` stays at 0
  new pairs; (d) record in `evals/pilot/out/*.json` that Arm-A bytes are unchanged within ±1 %
  (this is a cache-hit change, not a token-reduction claim — do not report it as a cost saving
  without a provider measurement).
- Cost: $0. Effort: ~1 h. Risk: an answer that relied on "docs first" emphasis — mitigate by keeping
  the CONTEXT_PRECEDENCE sentence that already orders 1)…5) and by the Gate 0 replay.
- Dependency: none. Follow-up measurement (needs keys, ≤$0.30): replay 60 questions on Groq free and
  report answers/minute before vs after.

### Phase 2 — close the measured control-plane holes

**P2-1 · `isLogisticalCheck` coverage.** `IMPROVE EXISTING` — **implemented in #221**, see §7.4 — anchored patterns miss trailing
politeness and prefixed apologies. Relax the trailing anchor to allow a short tail
(`\s*[?.!]?\s*(?:okay|ok|alright|right|there|now)?`) and allow a leading
`(?:sorry|oops|um|uh)[,\s]+`; keep the "Okay, can you write the code?" case actionable (that
regression is already a named test comment). Files: `shared/interviewClassify.js:13-20`.
Acceptance: the two pilot cases become 28/28; add the fixtures to
`shared/interviewClassify.test.js`; demonstrate red→green. Cost $0, ~1 h.

**P2-2 · Judge protocol hardening.** `IMPROVE EXISTING` — MT-Bench's own finding is single-judge
bias. In `evals/run.mjs` and `evals/promptfoo/assertions.mjs`: position-swapped pairwise comparison
(A-vs-B and B-vs-A, disagreement counted separately), a second judge model on a sampled subset, and
deterministic checks kept primary (code executes, required sections present, banned words absent).
Acceptance: `JUDGE` block records `judge`, `position_swapped: true`, and a disagreement rate;
`evals/README.md` documents that a judge score is not evidence of correctness. Cost: opt-in, only
when keys are supplied; ~$0.20 for the 16-question set. Effort: ~3 h.

**P2-3 · Router metrics.** `IMPROVE EXISTING` — add `Gain@BestSingle`, `CostSave`, `Gap@Oracle`
rows to `evals/models/benchmark.mjs` summaries so any future routing change is falsifiable
(llmrouterbench methodology). Cost $0 offline; live run needs the same `--live` gates already in
that harness. Effort: ~2 h.

### 7.4 Remediation status, and the duplication the remediation exposed

Six findings from this report were acted on within about ninety minutes of it being written, by four
different branches, and three of them were acted on twice. Recorded here because it is the most useful
process evidence in the whole assessment.

| Finding | Landed / open | Who |
| --- | --- | --- |
| **P0-1** OpenRouter data policy | **merged** in #217 (`2b8e2a7`): `shared/policy/providerPrivacy.js` merges `{data_collection:'deny', zdr:true}` for gateway families in `completeJSON` + `streamText`, with wire-level assertions in `api/_lib/providerTest.test.js`. #221 had implemented the same fix independently (`openRouterDataPolicy`, five request sites) and **dropped it on merge** so there is one owner | #217 |
| **P0-2** Gemini rate + Cerebras copy | **merged** in #217; #221's equivalent (`ab695be`) was dropped for the same reason, including its copy assertion, which pinned one branch's wording rather than a property | #217 |
| **P1-1** cache-stable context prefix | **open, implemented three times**: #221 `701b41e`, #220, #214 — all reorder `packCandidateContext` the same way. #221 measured byte-neutrality (Arm A 4,853 chars identical before/after), so it is a cache-hit change and **not** a cost saving | unresolved |
| **P2-1** wrapped meeting mechanics | **open, implemented three times**, with *different* coverage — measured below | unresolved |
| **P2-3** router metrics | implemented offline on this branch (`evals/router/`), see below | this PR |
| *(not in this report)* Windows `windows-tests` break | caused by #218's skill pipeline; fixed in #214, #220 and #223 | unresolved |

**Measured comparison for P2-1.** One case set (`evals/mechanics/phrasings.js`: 15 wrapped-mechanics
positives + 12 substantive look-alikes), zero provider calls, run against each implementation:

| checkout | mechanics caught | real questions over-skipped |
| --- | --- | --- |
| `main` `d20b192` — `classify_v4_concept_taxonomy` | **4 / 15 (27 %)** | 0 / 12 |
| #220 — `classify_v5_concept_boundaries` | 7 / 15 (47 %) | 0 / 12 |
| #214 — `classify_v5_concept_taxonomy_scenario` | 9 / 15 (60 %) | 0 / 12 |
| #221 — `classify_v5_wrapped_logistics` | 13 / 15 (87 %) | 0 / 12 |

Every version is conservative where it matters most — nothing substantive gets skipped — so the choice
between them is about how much paid waste survives, not about risk to the interview. The residual phrasings
("Thanks, one moment please.", "We're on a delay.", "You're on mute", "Sorry, I'm cutting out.",
"Okay, one second.") are printed by `node evals/mechanics/recall.mjs` and constitute the handoff to
whoever ends up owning `isLogisticalCheck`. `evals/mechanics/logisticsFloor.test.js` was verified green
against all four versions on purpose: a CI gate that pre-judges which rewrite wins is not a gate, it is a
position.

**The Windows failure from the last round, now diagnosed.** `windows-tests` failed on #221 at `npm test`;
the Actions log host was unreachable from the sandbox, so all I could say was that it looked
environmental. The check annotations gave the exact assertion: `scripts/skill-package.test.js:321` →
`expected ['Invalid frontmatter line.'] to deeply equal []`, thrown at `scripts/skill-package.mjs:60`
(also `scripts/generate-skill-discovery.test.js:81`). Reproduced in under a minute on Linux: git hands
Windows checkouts **CRLF**, `indexOf('\n---')` leaves a trailing `\r` on the *last* frontmatter line, and
JS `.` and `$` cannot match past `\r` — so the final metadata key fails to parse only on Windows even
though the function already splits internally on `/\r?\n/`. Converting `skills/**` to CRLF in a scratch
copy makes all nine skills fail; the LF checkout is clean. Two of the three fixing PRs also add the
`.gitattributes` this repo has never had, which matters beyond parsing: `skills/registry.json` pins
`artifactSha256` digests computed from **raw file bytes**
(`scripts/generate-skill-discovery.test.js:51-52` compares a committed `sourceDigest` and
`artifactSha256` with hashes of freshly read bytes), so a CRLF checkout changes a build artifact's hash.
**Predicted, then confirmed on exact-head CI:** `windows-tests` failed on this branch's head with the
same two annotations plus the third one this analysis expects —
`generate-skill-discovery.test.js:52 :: expected 'sha256:072a6c79…' to be 'sha256:876237f5…'`. That is
why all three fixing PRs (#214, #220, #223) independently land the same `.gitattributes` (`* text=auto
eol=lf`), which the repo has never had: a parser-only fix leaves the digest assertions red. This branch
adds no fourth fix — the lesson went into `docs/EVALS.md` as a harness registry whose first rule is *run
what exists before writing another one*.

**P2-3, offline half done.** `evals/router/metrics.js` now defines `Gain@BestSingle`, `Gap@Oracle` and
`CostSave` with a seeded paired bootstrap CI, and `npm run evals:router` renders them from a pilot
artifact. Against `d20b192`'s artifact the honest output is: **CostSave (A vs B) −41.0 %
[CI −45.0 % … −37.4 %]** — Arm A assembles 1,410 more prompt chars per case than the leaner reference
structure (28 paired cases, 2 dropped as unpaired) — and **Gain@BestSingle: insufficient_data**, because
no arm was scored with a judge. `assertNoFabricatedNumbers()` throws on a non-finite value or a
currency-shaped field, so a structure measurement cannot leak into a price claim. That is the whole
point of the metric: published routers, including commercial ones, fail to beat a static best single
(arXiv:2601.07206), so the default hypothesis about our routing is that it loses, and it should have to
say so with an interval attached.

**What this changes about the conclusions.** Nothing in §1–§6: the runtime trace, the competitor review,
the research synthesis and the matrix all stand, and the pilot numbers reproduce at `d20b192` (26/28 skip
detection, 14/14 tier routing, 13/13 code contract, 1,213 mean est input tokens, 0 provider calls). What
it changes is the process finding. Three defects re-appeared as three separate fixes each, while the
harnesses that would have caught them months earlier — `evals/models`, `evals/promptfoo`,
`scripts/audit-model-lifecycle.mjs`, Gate 0 in `docs/EVALS.md` — remain unrun on any schedule. The next
phase should spend its effort on cadence and on the live/physical gates, not on more audits of the same
code.

### Phase 3 — experiments that need explicit authorization first

**P3-1 · Role-relevance sentence in the grounding blocks.** Add one clause to `CONTEXT_PRECEDENCE`
(`interview.js:181`) and the `experience`/`project_walkthrough` cards: never anchor on a résumé item
with no meaningful connection to the target role, and never ask "how would you use [irrelevant tool]
in [role]". Cost $0; effort ~1 h; acceptance: prompt-contract test + 10 blind A/B answers once keys
are authorized.

**P3-2 · Executable-code check.** `EXPERIMENT REQUIRED` — reuse the existing
`shared/codeRunnerPolicy.js` allowlist and `hasOnlineCompilerHarness` (`interview.js:898`) to run
extracted fenced code against the two canned examples the DSA playbook already demands, in the
existing bounded sandbox path, Live-side only for Solo/rehearsal (never blocking a live hint).
Acceptance: measured pass/fail on ≥20 held-out coding answers, latency and false-failure rate
recorded, and an explicit decision on whether the structural gate becomes an execution gate.
Do not wire it into Live until the false-failure rate is known.

**P3-3 · Behavioural fallback for cross-domain probes.** `IMPROVE EXISTING (low)` — let
`pickPlaybookKey` map HR-shaped questions to `behavioral` for non-HR role families instead of
`general`. Acceptance: pilot playbook score 14/14 with no tier regression; add the case to
`shared/interviewClassify.test.js`.

**P3-E · Native-audio vs our STT→hint→TTS lane.** `EXPERIMENT REQUIRED, EXTERNAL ACCEPTANCE
REQUIRED`. This is the only place where the competitor's approach is architecturally ahead, so it
deserves measurement, not imitation. Protocol, all inside existing owners:
1. Corpus gate already written: `evals/voice/README.md` — ≥30 human-labelled questions across 4
   recordings, four scenarios, candidate must reduce total user-visible errors with **no** false-commit
   increase and pooled p95 within +50 ms.
2. Baseline the current lane with `docs/EVALS.md` Gate 0 + `scripts/session-report.mjs`
   (p50/p95/p99, preparation / retrieval / trigger-to-first-content / capture-to-first-content).
3. Only then compare a native-audio candidate (`gemini-3.8-live` or `gemini-4-live`; the competitor's
   `gemini-live-2.5-flash-native-audio` retired on Vertex 2026-12-13) on end-of-turn→first-audio,
   interruption handling, per-minute cost, and — decisive — whether we can keep the **answer/coach
   split, source-mode policy, screen evidence and per-provider fallback** inside a single native-audio
   turn. Structured output is *not supported* on Live models, and our Live path must never call
   connectors (invariant 2).
4. Budget: 4 sessions ≈ $2–6 of Live + audio minutes, ₹0 until explicitly authorized; consented or
   synthetic audio only; no customer recordings to any provider outside an authorized environment.
   Decision rule and non-transferability claims recorded in the same file as the numbers.

**P3-4 · Hinglish / code-switching.** `EXTERNAL ACCEPTANCE REQUIRED` — **status changed after the
baseline head:** PR #211 (Deepgram `language=multi`, `en-IN` TTS, Roman-script prompt contract,
mobile map, per-role progress) **merged to `main` on 2027-01-01**, so the code path and its unit
coverage (`src/lib/hinglish.test.js`) are now in the shipped source. What is still missing is exactly
what that PR declared unrun: real audio with a live key, the Devanagari-in-transcript check, and the
Metro/native/API-smoke gates. The measurement requirement stands; only the "not on main" framing was
superseded.

## 8. Explicitly rejected, with reasons

| Proposal someone will make | Evidence for refusing |
| --- | --- |
| Adopt Google ADK / LangGraph / an agent framework | One agent today; 2512.08296 + 2606.05670: negative returns on sequential, tool-light tasks; a framework adds a dependency, not capability |
| Add a learned router (RouteLLM-style) | LLMRouterBench: many routers, including commercial ones, fail to beat static Best Single; a router needs preference data we do not have |
| Add "specialist agents" per question type | `api/_lib/playbooks.js` already gives per-type behaviour **without** extra inference; tier routing sets the budget |
| Copy the competitor's per-frame posture scoring | Uncalibrated LLM scores feeding a hiring decision; cost scales with frames; no golden set; our privacy invariant 1 and the recording consent gates make webcam persistence far harder to justify |
| Copy performance cards / avatar generation (Imagen) | Pure marketing cost per session with no answer-quality gain; `docs/COMPETITIVE_BENCHMARK.md` already lists our differentiated claims |
| Put `google_search` inside the Live turn | We already bound it (1.2 s stream / 2.5 s blocking budget, `SEARCH_BUDGET_MS`); an in-model tool call makes turn latency unpredictable and risks invariant 2 |
| Add a TTS provider / voice agent service | `speechSynthesis` is free and local; native audio is a *measured* decision (P3-E), not a purchase |
| Migrate to Vertex/Cloud Run + Firestore + Cloud SQL | No evidence; would strand `shared/` parity, the durable lease work in PR #212, and desktop local-first privacy |
| Route through Vercel AI Gateway / LiteLLM | We already own the routing properties we need (lanes, EMA latency, cooldowns, quarantine, lifecycle, ZDR question); a gateway re-introduces the pooled-credential and open-relay risks in §2 |
| Switch default lane to a paid reasoning model "for quality" | Violates `AGENTS.md` invariant 7 and the no-silent-free→paid rule; needs §7 P3 numbers first |

## 9. What remains unverified (do not let this report imply otherwise)

No live provider, hosted-Mongo, physical Windows/macOS, mobile-device, signed-installer, consented
audio or real-user-content check was performed here. The pilot's own limitation list is in
`evals/pilot/README.md`. `docs/COMPETITIVE_BENCHMARK.md` still records **no executed head-to-head**
with commercial products; §5 is an internal control-plane pilot, not a competitive answer-quality
result. Any statement that MockMate "beats" the competitor on answer quality is **not supported by
this document** and must not be published.

## 10. Prioritized prompt for the next phase

*Superseded form:* this section originally listed `PRIV-FREE`, `PRICE-STALE`, `CACHE-PREFIX` and
`SKIP-COVERAGE` as the next four commits. Three of them have since shipped — `PRIV-FREE`,
`PRICE-STALE` in #217 and `CACHE-PREFIX`, `SKIP-COVERAGE` in #221 — so leaving them here would have
invited a fourth duplicate implementation. Re-issued against what is actually still open.

> Work on the current `main`. Read `AGENTS.md`, `EXECUTION_CHECKLIST.md`,
> `docs/AI_COMPETITIVE_ASSESSMENT_2027-01-01.md` (including §7.4 on who landed what),
> `evals/pilot/README.md`, `evals/benchmark/` (the 256-scenario split from #217),
> `docs/NATIVE_VOICE_DECISION.md` and `docs/MANAGED_VS_BYOK.md` first. **Zero spend and zero
> provider calls until a budget is explicitly authorized; no new dependency, no new service, no new
> model, no new agent, no rewrite.** Order of work:
>
> **1. Run what already exists before writing anything new.** The measured lesson from this cycle is
>    that the defects were visible to two independent audits in one day while `evals/models`,
>    `evals/benchmark`, `evals/promptfoo`, `scripts/audit-model-lifecycle.mjs` and Gate 0 in
>    `docs/EVALS.md` sat unrun. Start by producing an evidence artifact from the harnesses that
>    exist, in CI or on a schedule, and record the result in `EXECUTION_CHECKLIST.md`.
> **2. Close the two residual privacy notes from §7.4 (cheap, no keys needed for the first):**
>    probe `GET /api/v1/endpoints/zdr` (or the model catalog's endpoint metadata) once with an
>    authorized key to establish whether enough *free* OpenRouter endpoints honour `zdr:true`; if
>    not, decide explicitly between keeping `zdr` (privacy first, more fallbacks/typed errors) and
>    `data_collection:'deny'` alone, and record the decision in `shared/policy/providerPrivacy.js`
>    with the source date. Separately, decide whether a user-configured `LLM_BASE_URL` /
>    `VISION_BASE_URL` pointing at the gateway should carry the preference (transport detection) or
>    must not (family detection, current behaviour); either answer is fine, the ambiguity is not.
>    Never convert either change into a free→paid switch.
> **3. Measurement hardening, offline-first:** add `Gain@BestSingle`, `CostSave` and `Gap@Oracle` to
>    `evals/models/benchmark.mjs` so any routing change becomes falsifiable (llmrouterbench
>    methodology, arXiv:2601.07206); add position-swapped pairwise judging plus a second judge sample
>    to `evals/run.mjs` / `evals/promptfoo` while keeping deterministic checks primary
>    (MT-Bench's own finding is single-judge bias); extend `evals/pilot` coverage for the two
>    adjudicated-but-thin gates (screen gate 3 cases, structural verifier 1 positive).
> **4. Experiments that need authorization stated in the PR before the first call:**
>    executable-code verification on the coding lane behind `shared/codeRunnerPolicy.js` and the
>    existing bounded sandbox (measure the false-failure rate before wiring it into Live); a
>    verify-first directive on the frugal retry only, with EIR/ECR proxies (arXiv:2604.22273 — do
>    **not** add model-generated error hints, arXiv:2601.00828 shows they hurt every model tested);
>    the one role-relevance clause into `CONTEXT_PRECEDENCE` and the `experience` /
>    `project_walkthrough` cards; arms C–G live scoring against `evals/pilot/cases.json` and the
>    #217 benchmark split on identical token budgets.
> **5. External acceptance, unchanged and still the real ceiling on any quality claim:** Gate 0 voice
>    corpus (≥30 human-labelled questions across 4 recordings, four scenarios, no false-commit
>    increase, pooled p95 within +50 ms), PR #211's Hinglish audio path (now code-complete on main,
>    never heard), real-Mongo lease behaviour, native Windows/macOS capture, signed installer, mobile
>    device gates. Native audio stays a *measured* decision under `docs/NATIVE_VOICE_DECISION.md`, not
>    an availability question — `gemini-3.8-live` is GA; the blocker is grading.
>
> Then: update `EXECUTION_CHECKLIST.md` in the same commits (one Verified row per change with commit
> + named test; move the pilot harness into "Implemented but not used" as dev-only evidence
> tooling), and run `npm test`, `npm run verify:execution-ledger`, `npm run verify:architecture`,
> `npm run verify:duplication -- --base origin/main`, `npm run smoke:api`, `npm run build`,
> `npm run doctor`. Do not run `evals/pilot/run.mjs --live` or any `--live` benchmark without
> explicit key-budget authorization. Open the PR as draft until exact-head CI, the OpenRouter
> no-qualifying-endpoint behaviour, and the Gate 0 replay consequences are recorded; do not merge,
> tag, publish or deploy from this work.

> **Status of this prompt against the merged base (`d20b192`, later the same day).** `PRIV-FREE` and
> `PRICE-STALE` shipped — in **#217**, not in the branch that wrote this prompt; that branch's parallel
> implementations (`0daf1fc`, `ab695be`) were dropped on merge so `shared/policy/providerPrivacy.js` and
> `src/cost.js` have one owner each (see §7.4). `CACHE-PREFIX` and `SKIP-COVERAGE` remain open on `main`
> and are **now proposed three times over** (#214, #220, #221), which is why the current next step is not
> "implement them again": pick one classifier implementation using §7.4's measured table, keep one, and
> merge the rest as tests only. `evals/router/` + `evals/mechanics/` on this branch are the offline
> tooling §7 P2-3 asked for, and the harness registry in `docs/EVALS.md` replaces the "run the harnesses
> you already have" advice that nobody was following. Still gated on explicit authorization, unchanged:
> live arm scoring with a fixed judge and position-swapping, the Gate 0 voice replay, native-audio
> comparison, executable-code verification behind `shared/codeRunnerPolicy.js`, the role-relevance clause,
> and every physical/desktop/hosted gate.
