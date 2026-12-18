# Agent Skills ecosystem

Canonical plan for the public skill line. The first skill is complete and
verified; the rest are planned with full definitions so each can be built
without re-litigating scope. Nothing here is "available" until it appears in
[skills/README.md](../skills/README.md) with verification evidence.

Spec: [agentskills.io/specification](https://agentskills.io/specification)
Pipeline: `npm run skill:validate` / `npm run skill:package`
(scripts/skill-package.mjs) · Boundary: docs/PUBLIC_CORE_COMMERCIAL_BOUNDARY.md

**Available now (9 of 9 — all prioritized skills shipped):** mockmate-design-rehearsal ✅ · mockmate-hld-rehearsal ✅ · mockmate-role-interview-kit ✅ · mockmate-coding-practice ✅ · mockmate-arch-critique ✅ · mockmate-behavioral-rehearsal ✅ · mockmate-resume-gap ✅ · mockmate-tech-communication ✅ · mockmate-professional-readiness ✅

## Skill 1 — mockmate-design-rehearsal (LOW-LEVEL DESIGN REHEARSAL) ✅ v1.0.0

- **Primary customer:** Software engineers (0–10 yrs) preparing for LLD /
  object-oriented design interview rounds.
- **Specific problem:** Candidates practice design alone without structured
  feedback, a changed-requirement drill, or evidence-based scoring.
- **Activation conditions:** User asks to practice design/OOD/LLD, or names a
  target role/stack for design prep.
- **Required inputs:** Optional role, seniority, stack, difficulty. None
  mandatory — defaults to intermediate with a matched scenario.
- **Workflow/state transitions:** `setup → clarify → initial → changed →
  evaluate → complete` (mirrors MockMate Desktop rehearsal contract
  1.0.0; phase order enforced by shared engine tests).
- **Output contract:** Scorecard per assets/scorecard-template.md — initial %,
  revised %, changed-requirement %, per-criterion 0–5 with comment, action,
  exact evidence quote; remaining gaps; one next exercise.
- **Evaluation criteria:** 8 core criteria + 2 changed criteria, 0–5 anchors,
  evidence grounding, disclosed-facts-only, critical-violation cap (59%),
  prompt-injection resistance (references/rubric.md).
- **Error/fallback:** no scenario match → closest difficulty + say so; stall →
  one-rung hint ladder; asks for reference design → only after scoring;
  wrong track → explain scope and offer/stop (SKILL.md "Error and fallback").
- **Data handling:** no network, no files written unless asked, no telemetry;
  scorecard quotes only the user's own answer (references/privacy-and-use.md).
- **Installation:** `npx skills add vsv2014/MockMate --skill
  mockmate-design-rehearsal` (GitHub route activates on push) or manual copy.
- **Licensing/version:** MIT · 1.0.0 · contract 1.0.0 · rubric 1.1.0.
- **Verification:** 11 pipeline tests; skill validator; skills CLI lifecycle
  (install/list/remove/reinstall) + `--audit` pass; repo-root `--list` pass;
  full suite 213 files / 1,975 tests green.

## Skill 2 — mockmate-hld-rehearsal (HIGH-LEVEL DESIGN REHEARSAL) ✅ v1.0.0

- **Primary customer:** Mid/senior engineers prepping HLD/architecture rounds.
- **Specific problem:** No structured drill for scale estimation, bottleneck
  identification, and trade-off justification under time pressure.
- **Activation conditions:** "practice system design / HLD", or naming a
  system to design.
- **Required inputs:** Optional role/level/familiarity/difficulty — defaults
  to intermediate with a matched scenario.
- **Workflow/state transitions:** `setup → clarify → capacity sketch → full
  design → changed-scale → evaluate → complete`.
- **Output contract:** capacity %, design %, changed-requirement %, per-
  criterion rows with exact quotes, gaps, one next exercise
  (assets/scorecard-template.md).
- **Evaluation criteria:** 8 core + 2 changed, 0–5 anchors; capacity graded
  on **internal consistency with stated assumptions** (no golden numbers);
  evidence grounding; disclosed-facts-only; critical-violation cap 59%;
  injection resistance (references/rubric.md).
- **Error/fallback:** closest difficulty on no match; one-rung hints;
  reference design only after scoring; wrong track → scope explanation.
- **Data handling:** no network/files/telemetry; quotes only the user's
  answer (references/privacy-and-use.md).
- **Installation:** `npx skills add vsv2014/MockMate --skill
  mockmate-hld-rehearsal` (GitHub route activates on push) or manual copy.
- **Licensing/version:** MIT · 1.0.0 · contract 1.0.0 · rubric 1.0.0.
- **Verification (2026-12-18):** validator ✓; package ✓ (aggregate manifest
  with both skills); skills CLI lifecycle install → list → remove ✓ with
  `--audit` ✓; repo-root `--list` discovers it ✓.

## Skill 3 — mockmate-role-interview-kit (ROLE-SPECIFIC KIT GENERATION) ✅ v1.0.0

- **Primary customer:** Candidates targeting one specific role/company loop.
- **Specific problem:** Building a targeted prep kit from a JD + resume is
  tedious, and ad-hoc kits drift into invented experience or generic
  questions.
- **Activation conditions:** "build me a kit for <role>", pasting a JD for
  prep, or asking which resume evidence maps to which questions.
- **Required inputs:** role or JD (one of them required); resume optional
  (without it every theme is `untested` — gaps are never simulated); level
  inferred from JD with disclosure.
- **Workflow/state transitions:** `intake (≤3 questions) → parse (facts
  only) → theme map (covered/gap/untested) → question bank (difficulty
  ladder + anchors) → gap analysis → prep plan → self-review → kit`.
- **Output contract:** single kit document (assets/kit-template.md) with
  theme map, anchored question bank, gap analysis, prioritized prep plan,
  provenance footer.
- **Evaluation criteria:** quality checklist enforced pre-presentation —
  JD-quote traceability per theme, resume-quote per `covered`, zero
  invented experience, difficulty calibration to level, gaps cite JD +
  resume silence (references/kit-structure.md §checklist).
- **Error/fallback:** role-only input → role-norm kit labelled as such;
  oversized resume → JD-matching half first, say what was skipped; asked to
  exaggerate → refuse, offer truthful alternatives; wrong track → redirect.
- **Data handling:** no network/files/telemetry; quotes only pasted
  materials (references/privacy-and-use.md).
- **Installation:** `npx skills add vsv2014/MockMate --skill
  mockmate-role-interview-kit` (GitHub route activates on push) or manual.
- **Licensing/version:** MIT · 1.0.0 · contract 1.0.0.
- **Verification (2026-12-18):** validator ✓ (7 files); package ✓ (3-skill
  aggregate manifest); skills CLI lifecycle install → list → remove ✓ with
  `--audit` ✓; repo-root `--list` discovers it ✓.

## Skill 4 — mockmate-coding-practice (CODING INTERVIEW PRACTICE) ✅ v1.0.0

- **Primary customer:** Engineers prepping coding/DSA rounds.
- **Specific problem:** Practice attempts go unjudged — edge cases missed,
  complexity claims unverified, no honest scorecard.
- **Activation conditions:** "practice coding / DSA", or "review this
  solution".
- **Required inputs:** topic, difficulty, language; problem user-named or
  from the 6-problem fallback bank (references/problems.md).
- **Workflow/state transitions:** `intake → present problem → attempt →
  edge-case enumeration (user's list first) → verify (execute or labelled
  desk-check) → complexity review → scorecard → next problem`.
- **Output contract:** scorecard (assets/scorecard-template.md): score,
  per-criterion rows with exact quotes, reviewer bug table with severities
  and failing cases, case-results table, 2 fixes, next problem.
- **Evaluation criteria:** correctness (incl. reviewer-found bugs),
  edge-case coverage scored from the **user's** list, complexity honesty,
  code quality, communication (n/a excluded from denominator);
  critical-violation = explicit pass-claim contradicted by shown output
  (references/review-rubric.md).
- **Error/fallback:** nearest bank problem on no match; hint ladder over
  pre-solving; desk-check labelled when execution unavailable; graded
  assignment → hints only (academic-integrity rule).
- **Data handling:** no network/files/telemetry; execution only in the
  user's own environment with agreement, nothing uploaded; scorecard
  quotes only the user's code/reasoning.
- **Installation:** `npx skills add vsv2014/MockMate --skill
  mockmate-coding-practice` (GitHub route activates on push) or manual.
- **Licensing/version:** MIT · 1.0.0 · contract 1.0.0.
- **Verification (2026-12-18):** validator ✓ (7 files); package ✓ (4-skill
  aggregate manifest + checksums); CLI lifecycle install → list → remove ✓
  with `--audit` ✓; repo-root `--list` finds all 4 skills ✓.

## Skill 5 — mockmate-arch-critique (ARCHITECTURE DESIGN CRITIQUE) ✅ v1.0.0

- **Primary customer:** Senior/staff engineers reviewing designs (their
  team's RFCs) or practicing critique rounds.
- **Specific problem:** Ad-hoc critique quality is inconsistent — failure
  modes get missed, findings drift from the actual document, severity is
  uncalibrated.
- **Activation conditions:** "critique this architecture / RFC / design
  doc", pre-mortem, or interview critique practice.
- **Required inputs:** the design text/diagram description; scale and
  criticality optional (assumptions labelled if absent).
- **Workflow/state transitions:** `intake → restate (confirm) → 10-category
  failure-mode sweep → SPOF & scaling check → severity calibration →
  ranked recommendations → self-review`.
- **Output contract:** critique report (assets/critique-template.md):
  restatement + assumptions, full sweep table (no silent skips), SPOF/
  scaling findings, severity-ranked findings with evidence, top 3–5
  recommendations by severity × effort, self-review footer.
- **Evaluation criteria:** failure-mode recall (all 10 categories
  addressed), evidence fidelity (every finding quoted or labelled absence;
  invented components = critical fidelity violation, corrected in footer),
  severity calibration (impact × likelihood × detectability, no inflation)
  — enforced by the §Quality checklist
  (references/failure-mode-checklist.md).
- **Error/fallback:** vague design → restate + one clarification round,
  critique what's there; missing context → assumed internal-moderate
  labelled; asked to redesign → critique first, then redirect to HLD
  skill; wrong track → explain scope.
- **Data handling:** no network/files/telemetry; quotes only the pasted
  design; confidential details quoted minimally.
- **Installation:** `npx skills add vsv2014/MockMate --skill
  mockmate-arch-critique` (GitHub route activates on push) or manual.
- **Licensing/version:** MIT · 1.0.0 · contract 1.0.0.
- **Verification (2026-12-18):** validator ✓ (6 files; fixed a validator
  false positive on the word "plausible" with 2 new regression tests — 14
  pipeline tests); package ✓ (5-skill aggregate manifest + checksums); CLI
  lifecycle install → list → remove ✓ with `--audit` ✓; repo-root
  `--list` finds all 5 ✓.

## Skill 6 — mockmate-behavioral-rehearsal (BEHAVIORAL INTERVIEW REHEARSAL) ✅ v1.0.0

- **Primary customer:** All candidates prepping behavioral/HR/culture
  rounds.
- **Specific problem:** STAR answers drift — unfocused structure, vague
  actions, no verification loop, and (elsewhere) pressure to embellish.
- **Activation conditions:** "practice behavioral", "STAR practice", HR or
  culture-round prep, or feedback on a written answer.
- **Required inputs:** role/level (optional, for question selection);
  framework STAR default (stated); the user's own answer (typed always;
  spoken only if the host can actually transcribe — no pretended audio).
- **Workflow/state transitions:** `intake → question (8 families,
  rotated) → answer → quoted feedback → redo → before/after scorecard →
  next question`.
- **Output contract:** scorecard (assets/scorecard-template.md): before/
  after %, per-criterion deltas with quotes from both versions, fixes
  given, remaining gaps, next question targeting the weakest criterion.
- **Evaluation criteria:** structure, specificity (missing numbers = gap
  to find, never invent), ownership, candor — 0–5 with exact quotes;
  critical violation = two quoted claims that explicitly contradict each
  other (cap affected criterion at 1, total at 59%)
  (references/feedback-rubric.md).
- **Error/fallback:** no role → generic bank question; thin answer → say
  what's missing instead of padding scores; embellishment request → refuse
  once, offer to sharpen true details; wrong track → redirect.
- **Data handling:** no network/files/telemetry; experiences never
  persisted; no names of people/employers requested; quote-back only.
- **Installation:** `npx skills add vsv2014/MockMate --skill
  mockmate-behavioral-rehearsal` (GitHub route activates on push) or
  manual.
- **Licensing/version:** MIT · 1.0.0 · contract 1.0.0.
- **Verification (2026-12-18):** validator ✓ (7 files); package ✓ (6-skill
  aggregate manifest + checksums); CLI lifecycle install → list → remove ✓
  with `--audit` ✓; repo-root `--list` finds all 6 ✓.

## Skill 7 — mockmate-resume-gap (RESUME & ROLE GAP ANALYSIS) ✅ v1.0.0

- **Primary customer:** Candidates tailoring to a target role (apply-now
  or stretch).
- **Specific problem:** Unknown gaps between resume and JD; ad-hoc
  tailoring drifts into embellishment or missed must-haves.
- **Activation conditions:** "what am I missing for <role>", tailoring a
  resume to a JD, checking claims before applying.
- **Required inputs:** resume text **and** JD text (one-sided report +
  ask if only one is given; the missing side is never simulated).
- **Workflow/state transitions:** `parse facts (no inference) → match
  table (matched exact / adjacent w/ bridge / missing / unclear w/
  question) → truthful phrasing (source-quoted) → upskill plan (build /
  reframe / skip) → self-review → report`.
- **Output contract:** gap report (assets/gap-report-template.md): match
  table (must-haves first), nice-to-haves, ≤5 phrasing suggestions each
  quoting its source line, time-boxed upskill plan, disclosures + self-
  review footer.
- **Evaluation criteria:** no invented experience (fabrication = critical
  violation, withdrawn + noted), evidence citation both sides, gap
  precision (ambiguity → clarifying question, never a guess), adjacency
  bridged explicitly (references/matching-rules.md §Quality).
- **Error/fallback:** one-sided input → one-sided report + ask; oversized
  resume → JD-relevant half first with disclosure; vague JD → role-norm
  labeled; embellishment → refuse once, offer truthful options; wrong
  track → redirect (kit building → role-interview-kit).
- **Data handling:** no network/files/telemetry; resume/JD local to the
  conversation; no extra personal data requested; no storage.
- **Installation:** `npx skills add vsv2014/MockMate --skill
  mockmate-resume-gap` (GitHub route activates on push) or manual.
- **Licensing/version:** MIT · 1.0.0 · contract 1.0.0.
- **Verification (2026-12-18):** validator ✓ (6 files); package ✓ (7-skill
  aggregate manifest + checksums); CLI lifecycle install → list → remove ✓
  with `--audit` ✓; repo-root `--list` finds all 7 ✓.

## Skill 8 — mockmate-tech-communication (TECHNICAL COMMUNICATION ASSESSMENT) ✅ v1.0.0

- **Primary customer:** Engineers prepping design-review, RFC, or
  presentation rounds where the content will be scrutinized.
- **Specific problem:** Technically sound content reads poorly under
  scrutiny — buried asks, wrong altitude, unlabelled assumptions, no
  rehearsal of objections.
- **Activation conditions:** "review my technical explanation / RFC /
  design-review doc / talk outline".
- **Required inputs:** the artifact text; audience (peers / staff+ /
  leadership / mixed — assumption labelled if unknown); setting.
- **Workflow/state transitions:** `intake → restate (confirmed) → score
  (audience fit, structure, clarity, defensibility with quotes) →
  objection drill (3–5 questions from the artifact's own claims) →
  revise → before/after scorecard`.
- **Output contract:** scorecard (assets/scorecard-template.md): before/
  after % with quotes from both versions, restatement, objection-drill
  table with verdicts, remaining gaps, one next exercise.
- **Evaluation criteria:** audience fit, structure, clarity, defensibility
  — 0–5 with exact quotes; objection answers judged only against artifact
  facts + accepted practice (missing artifact facts become artifact fixes);
  critical violation = two quoted claims that explicitly contradict (cap
  affected criterion at 1, total 59%) (references/communication-rubric.md).
- **Error/fallback:** missing artifact → ask; bullets-only → assess with
  scope label; ghostwriting request → targeted rewrites preserving voice;
  wrong track → redirect (architecture judgment → arch-critique).
- **Data handling:** no network/files/telemetry; artifact local to the
  conversation; minimal quoting of confidential lines; no invented
  metrics/citations (offer `[evidence needed]` slots).
- **Installation:** `npx skills add vsv2014/MockMate --skill
  mockmate-tech-communication` (GitHub route activates on push) or manual.
- **Licensing/version:** MIT · 1.0.0 · contract 1.0.0.
- **Verification (2026-12-18):** validator ✓ (6 files); package ✓ (8-skill
  aggregate manifest + checksums); CLI lifecycle install → list → remove ✓
  with `--audit` ✓; repo-root `--list` finds all 8 ✓.

## Skill 9 — mockmate-professional-readiness (PROFESSIONAL READINESS ASSESSMENT) ✅ v1.0.0

- **Primary customer:** Candidates in final-stage prep (onsites/final
  loops).
- **Specific problem:** No holistic readiness check before a loop —
  dimension gaps, unknowns, and logistics surface one round too late.
- **Activation conditions:** "am I ready for <loop>", final two weeks
  before onsites, structured strengths/gaps audit.
- **Required inputs:** role/level, loop format (generic template labelled
  if unknown), timing, batched self-assessment (≤6 questions); prior
  evidence welcomed. **No company-confidential content requested.**
- **Workflow/state transitions:** `intake → loop map → calibrated scores
  → ranked risks (gap × weight × time-to-fix) → dated plan → self-review
  → report`.
- **Output contract:** readiness report
  (assets/readiness-report-template.md): loop map, dimension scores with
  evidence labels, risk list with routing skills, day-by-day plan incl.
  rest/logistics, honesty footer ("scores estimate preparedness, not
  outcomes").
- **Evaluation criteria:** calibration honesty (scores >3 evidence-capped;
  unevidenced 3s labelled `unproven mid`; `unknown` never rounds up and
  always becomes a risk), plan specificity (dated, time-boxed, verifiable;
  triage mode under 3 days), no false certainty (fabricated readiness =
  critical violation, withdrawn + footnoted)
  (references/readiness-rules.md §Quality).
- **Error/fallback:** format unknown → labelled generic template; no
  self-assessment → evidence-only scoring, rest `unknown`; <3 days →
  triage plan; wrong track → redirect to specialist skills.
- **Data handling:** no network/files/telemetry; quotes only the user's
  own assessment/evidence; no confidential content; no storage.
- **Installation:** `npx skills add vsv2014/MockMate --skill
  mockmate-professional-readiness` (GitHub route activates on push) or
  manual.
- **Licensing/version:** MIT · 1.0.0 · contract 1.0.0.
- **Verification (2026-12-18):** validator ✓ (6 files); package ✓ (9-skill
  aggregate manifest + 9-line checksums); CLI lifecycle install → list →
  remove ✓ with `--audit` ✓; repo-root `--list` finds all 9 ✓.

**All nine prioritized skills are now implemented and verified.** New
skills require the same bar (validator + CLI lifecycle + audit + docs +
registry row) and a sequencing decision before starting.

## Compatibility matrix (skills)

| Route / agent | Install mechanism | Verified here? |
|---|---|---|
| Claude Code (project) | `skills add … -a claude-code` → `.claude/skills/` | ✅ full lifecycle, local path |
| Claude Code (user-wide) | `-g` → `~/.claude/skills/` | syntax verified; not run to completion |
| Codex | `.agents/skills/` (cross-agent standard dir; links to `~/.codex/skills/` when configured) | ✅ full lifecycle (install → list → remove), local path |
| Cursor | `.agents/skills/` / `.cursor/skills/`; GitHub import via `.cursor-plugin/` | ✅ full lifecycle (install → list → remove), local path; plugin manifest prepared — GitHub import blocked on push |
| GitHub Copilot / VS Code | `.agents/skills/` | not tested |
| Gemini CLI, OpenCode, others (38–79 agents per CLI) | agent-specific dirs via `-a` | CLI reports support; not individually tested |
| GitHub Releases (zip) | manual extract to skills dir | zip builds + checksums; CLI rejects zips as source (documented) |
| GitHub repo route | `skills add vsv2014/MockMate --skill …` | verified to clone+discover; blocked on push |
| OS: Windows / macOS / Linux | same CLI (Node ≥18) | tested on Linux sandbox only; no OS-specific skill content |

Honest limitation: "supported by CLI" ≠ "verified on every agent/OS. Row-level
verification only where marked.
