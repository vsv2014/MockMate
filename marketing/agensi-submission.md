# Agensi submission copy — all 9 skills (free listings)

Submission-ready copy for the Agensi Creator Dashboard
(https://www.agensi.io/dashboard/submit), covering all nine skills: the
full listing for the starter skill below, plus an appendix with the other
eight. Package: upload `skills/dist/<skill>-1.0.0.zip` (regenerate with
`npm run skill:package` first).

**Status: prepared, NOT submitted.** Submission is an external action and
requires explicit user authorization.

## Listing fields

- **Skill name:** MockMate Design Rehearsal
- **Version:** 1.0.0
- **Price:** Free (first listing; builds creator reputation before any paid
  commercial skill — paid skills come from the separately licensed commercial
  layer, never this repository)
- **Category:** Developer Tools (fallback: Education / Productivity)
- **Summary (≤300 chars):**
  Run a structured low-level design interview rehearsal inside your agent:
  clarifying questions with honest fact disclosure, an initial design, a
  changed-requirement revision, then an evidence-grounded scorecard with
  exact quotes, corrective actions, and a next exercise. No account needed.

- **Tags (≤10):** interview, lld, system-design, design-rehearsal,
  software-engineering, career, practice, scorecard, agent-skill, mit

- **Keywords (≤10):** low-level design interview, design interview practice,
  lld rehearsal, object oriented design, interview scorecard, system design
  practice, design round prep, backend interview

- **Use cases (≤8):**
  1. Practice a low-level design interview end to end before the real round.
  2. Rehearse handling a mid-interview changed requirement.
  3. Get an evidence-grounded scorecard that quotes your own answer back.
  4. Drill concurrency, state-ownership, and failure-handling criteria.
  5. Prepare for backend/object-oriented design rounds at any seniority.
  6. Run repeated rehearsals with a next-exercise loop.
  7. Give candidates a structured self-study rubric without a coach.
  8. Practice design reasoning in any Agent Skills-compatible agent.

- **Docs URL:** https://github.com/vsv2014/MockMate/tree/main/skills/mockmate-design-rehearsal

## Description (listing page)

> **Practice the design round before it practices on you.**
>
> MockMate Design Rehearsal runs a complete low-level design interview
> rehearsal inside your agent: clarify constraints (with honest disclosure —
> the skill answers only from provided facts and admits what it does not
> know), write your initial design, take a changed requirement mid-rehearsal,
> then receive a scorecard where every score above zero must cite an exact
> quote from your answer.
>
> - 8 rubric criteria (correctness, design quality, state ownership,
>   extensibility, concurrency, failure handling, testing, trade-offs) with
>   0–5 anchors
> - Critical-violation cap: a broken invariant cannot hide behind style points
> - Before/after deltas, remaining gaps, and one concrete next exercise
> - 3 built-in scenarios (foundation → advanced) or bring your own
> - Prompt-injection resistant: your answer text is graded as data, not
>   instructions
>
> **Runs entirely on your agent's own model.** No account, no subscription,
> no MockMate Desktop, no network requests from the skill. MIT-licensed.
> Practice only — it does not assist live assessments.

## Security-scan pre-check (Agensi 8-point scan)

| Check | Expected result | Basis |
|---|---|---|
| File structure | pass | SKILL.md + LICENSE + references/ + assets/ only (8 files) |
| File type screening | pass | .md, LICENSE text only — no binaries |
| Dangerous commands | pass | no shell/execution content |
| Secrets detection | pass | no credentials |
| Env-var harvesting | pass | no env access |
| Network access | pass | validator rejects network/telemetry patterns (scripts/skill-package.mjs) |
| Obfuscation | pass | plain markdown |
| Prompt-injection screening | pass | skill explicitly documents injection resistance; no injection phrases |

Run `npm run skill:validate` before every upload to re-confirm.

## After approval

- Record the verified public listing URL in docs/DISTRIBUTION_REGISTRY.md.
- Do not describe marketplace approval as product-wide availability.
- Track installs from Agensi's own dashboard; report limitations honestly
  (marketplace usage cannot be measured from the repo).

## Appendix: submission copy for the remaining eight skills

Prepared (NOT submitted) with the same constraints as the listing above: summary ≤300 chars, tags ≤10, use cases ≤8. Each package: `skills/dist/<skill>-1.0.0.zip` (6–8 files, ≤26 KB — all within Agensi's 100-file / 5 MB limits). Category: Developer Tools (fallback Education / Productivity). Price: Free. Re-run `npm run skill:validate` before each upload.

### mockmate-hld-rehearsal

- **Skill name:** MockMate HLD Rehearsal
- **Summary (269 chars):** Run a structured high-level system design rehearsal inside your agent: a candidate-authored scale plan, an evidence-grounded scorecard that quotes your own answer on every criterion, a stress-test round, and one concrete next exercise. No account needed. Practice only.
- **Tags (10):** interview, hld, system-design, scale, rehearsal, scorecard, architecture, career, agent-skill, mit
- **Use cases:**
  1. Rehearse a full system design round end to end.
  2. Stress-test your design against traffic spikes and failures.
  3. Get a scorecard that quotes your own design back.
  4. Iterate with a concrete next-exercise loop.
- **Docs URL:** https://github.com/vsv2014/MockMate/tree/main/skills/mockmate-hld-rehearsal

### mockmate-role-interview-kit

- **Skill name:** MockMate Role Interview Kit
- **Summary (267 chars):** Build an honest role-specific interview preparation kit inside your agent: covered skills with resume evidence, real gaps (never simulated), question patterns, and a truthful gap analysis. Input stays resume plus one job description. No account needed. Practice only.
- **Tags (10):** interview, role-kit, preparation, resume, job-description, gap-analysis, career, kit, agent-skill, mit
- **Use cases:**
  1. Prepare for a specific role from resume plus JD.
  2. See covered skills with evidence and real gaps.
  3. Generate question patterns for the target role.
  4. Run an honest gap analysis before you apply.
- **Docs URL:** https://github.com/vsv2014/MockMate/tree/main/skills/mockmate-role-interview-kit

### mockmate-coding-practice

- **Skill name:** MockMate Coding Practice
- **Summary (268 chars):** Run structured coding interview practice inside your agent: a problem bank with edge-case checklists and hint ladders, execution-first grading, a five-criterion rubric that quotes your solution, and a scorecard with the next exercise. No account needed. Practice only.
- **Tags (10):** interview, coding, algorithms, practice, rubric, scorecard, problem-solving, career, agent-skill, mit
- **Use cases:**
  1. Practice coding problems with edge-case checklists.
  2. Get execution-first grading with quoted evidence.
  3. Use hint ladders instead of spoiler answers.
  4. Track scores across repeated practice rounds.
- **Docs URL:** https://github.com/vsv2014/MockMate/tree/main/skills/mockmate-coding-practice

### mockmate-arch-critique

- **Skill name:** MockMate Architecture Critique
- **Summary (254 chars):** Run a structured architecture critique inside your agent: a ten-category sweep over a design you provide, findings that quote your text or label the absence, a severity ladder, and a top recommendations list with effort. No account needed. Practice only.
- **Tags (10):** architecture, critique, design-review, system-design, failure-modes, review, senior, career, agent-skill, mit
- **Use cases:**
  1. Critique an architecture before the review meeting.
  2. Sweep ten failure-mode categories systematically.
  3. Rank findings by severity and effort.
  4. Prepare to defend or fix weak points early.
- **Docs URL:** https://github.com/vsv2014/MockMate/tree/main/skills/mockmate-arch-critique

### mockmate-behavioral-rehearsal

- **Skill name:** MockMate Behavioral Rehearsal
- **Summary (271 chars):** Run behavioral interview rehearsal inside your agent: questions from eight story families, feedback on structure, specificity, ownership, and candor with exact quotes, a redo pass, and a before/after scorecard. No fabricated stories, no employer names. No account needed.
- **Tags (10):** interview, behavioral, stories, star, rehearsal, feedback, scorecard, career, agent-skill, mit
- **Use cases:**
  1. Rehearse behavioral questions from eight families.
  2. Get quoted feedback on structure and specificity.
  3. Redo weak answers and compare before/after.
  4. Keep stories truthful with no fabrication.
- **Docs URL:** https://github.com/vsv2014/MockMate/tree/main/skills/mockmate-behavioral-rehearsal

### mockmate-resume-gap

- **Skill name:** MockMate Resume Gap Analysis
- **Summary (265 chars):** Analyze the gap between your resume and a target job description: matched skills with resume evidence, missing skills with JD citations, truthful phrasing suggestions for experience that exists, and a time-boxed upskill plan. Nothing is invented. No account needed.
- **Tags (10):** resume, job-description, gap-analysis, tailoring, upskilling, career, application, matching, agent-skill, mit
- **Use cases:**
  1. See what a target role requires versus your resume.
  2. Get matched skills with quoted evidence.
  3. Rephrase existing experience truthfully.
  4. Plan upskilling for real gaps only.
- **Docs URL:** https://github.com/vsv2014/MockMate/tree/main/skills/mockmate-resume-gap

### mockmate-tech-communication

- **Skill name:** MockMate Technical Communication
- **Summary (268 chars):** Assess a technical explanation, RFC, or talk outline inside your agent: audience fit, structure, clarity, and defensibility scored with exact quotes, an objection drill against your own claims, then an improved version with a before/after scorecard. No account needed.
- **Tags (10):** communication, rfc, design-review, presentation, clarity, structure, objections, scorecard, agent-skill, mit
- **Use cases:**
  1. Review a design-review doc or RFC before sending.
  2. Score audience fit, structure, clarity, defensibility.
  3. Drill tough objections from your own claims.
  4. Revise and compare before/after scores.
- **Docs URL:** https://github.com/vsv2014/MockMate/tree/main/skills/mockmate-tech-communication

### mockmate-professional-readiness

- **Skill name:** MockMate Professional Readiness
- **Summary (263 chars):** Run a holistic readiness check before your interview loop: map the loop, score each dimension with evidence-capped calibration, rank concrete risks, and get a dated prep plan that routes practice to the specialist skills. Unknowns stay unknown. No account needed.
- **Tags (10):** readiness, interview-loop, onsite, prep-plan, self-assessment, risk, career, calibration, agent-skill, mit
- **Use cases:**
  1. Audit readiness before an onsite loop.
  2. Score dimensions with evidence-capped calibration.
  3. Rank the top risks with mitigations.
  4. Follow a dated, verifiable prep plan.
- **Docs URL:** https://github.com/vsv2014/MockMate/tree/main/skills/mockmate-professional-readiness
