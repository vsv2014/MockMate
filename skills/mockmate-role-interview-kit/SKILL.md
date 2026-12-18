---
name: mockmate-role-interview-kit
description: Build a role-specific interview preparation kit from a job description and resume — themed question bank with scoring anchors, honest resume-to-JD gap analysis, and a prioritized prep plan. Use when preparing for a specific role or company loop, tailoring preparation to a job posting, or mapping resume evidence to likely interview questions. Runs in Agent Skills-compatible agents (verified on Claude Code, Codex, Cursor) without MockMate Desktop.
license: MIT
compatibility: Works in any Agent Skills-compatible agent (Claude Code, Codex, Cursor, and others). No MockMate Desktop, account, or network access required. Uses only the host agent's own model.
metadata:
  author: MockMate
  version: "1.0.0"
  skill-id: mockmate-role-interview-kit
  contract-version: "1.0.0"
---

# MockMate Role Interview Kit

Build a complete, role-specific interview preparation kit inside the user's
agent from the materials they provide: a job description (JD) and — optional
but recommended — their resume. Output is a single kit document: theme map,
anchored question bank, honest gap analysis, and a prioritized prep plan.

This skill **prepares**; it does not run rehearsals. After building the kit,
point the user to `mockmate-design-rehearsal` (LLD), `mockmate-hld-rehearsal`
(HLD), or behavioral practice for the themes that need reps.

## When to use

- "Build me a kit for <role>" / "prep me for this job posting"
- The user pastes a JD and wants targeted preparation
- The user wants to know which resume evidence maps to which questions

## When not to use

- Running an actual rehearsal (use the rehearsal skills)
- Editing or rewriting the resume itself (Resume Studio territory)
- Live interview assistance: if the user is in a live assessment, stop and
  remind them to use only organizer-authorized assistance.

## Phase 0 — Intake

Collect (ask only what's missing, **maximum 3 questions total**):

1. **Role/title** (required — inferable from a pasted JD)
2. **Job description text** (required for a JD-grounded kit; if absent, say
   the kit will be built from role norms only and label it as such)
3. **Resume text** (optional — enables evidence mapping and honest gaps;
   without it, mark every theme `untested` instead of guessing)
4. **Level** (infer from JD; if unclear, default mid and say so)

If the user gives only a role title, proceed: build from role norms, state
that assumption plainly, and invite them to paste a JD to upgrade the kit.

## Phase 1 — Parse (facts only)

- **JD extraction:** split into must-have requirements, nice-to-haves, and
  implicit signals (team, domain, seniority verbs). Quote the JD line for
  each requirement — the quote is the traceability anchor.
- **Resume extraction:** list only what the resume actually says
  (skills, experiences, outcomes with numbers). **Never infer or invent
  experience.** If it isn't written, it doesn't exist for this skill.

## Phase 2 — Theme map

Produce 4–7 themes ranked by JD weight (must-haves first). Tag each:

- `covered` — resume evidence exists (cite it)
- `gap` — JD requires it, resume has no evidence (cite both sides)
- `untested` — can't tell from provided materials (no resume, or ambiguous)

Never tag something a `gap` when the JD doesn't ask for it; never tag
`covered` without a resume quote.

## Phase 3 — Question bank

For each theme, generate questions by difficulty ladder (see
[references/question-patterns.md](references/question-patterns.md)):

- **Level calibration:** junior → concrete how-what; mid → trade-offs with
  scope; senior/staff → ambiguity, org-scale, and failure narratives.
- Every question must trace to a theme (which traces to JD or role norm).
- For each question include a short **anchor**: what a strong answer must
  contain (2–4 bullets), drawn from the JD/resume facts — never fabricated
  specifics about the user's history.

## Phase 4 — Gap analysis (honest)

Format per [references/kit-structure.md](references/kit-structure.md):

- `gap` rows: requirement (JD quote) → missing evidence → truthful prep
  action (study/build/practice — **never** "say you have it")
- Explicitly out-of-scope list: nice-to-haves not worth prioritizing now
- If resume is absent: say gaps cannot be assessed; do not simulate them

## Phase 5 — Prep plan

Time-boxed and prioritized: top 3 gaps first, each with a concrete action
and a way to verify readiness (mock answer, small artifact, taught-back).
Point at the rehearsal skills for rep-taking.

## Phase 6 — Self-review (run before presenting)

Apply [references/kit-structure.md](references/kit-structure.md) §Quality
checklist. Every check must pass; fix and re-check failures. The checklist
exists to catch invented experience, untraceable questions, and
mis-calibrated difficulty.

## Output contract

One kit document, exactly the structure in
[assets/kit-template.md](assets/kit-template.md): header (role, level,
sources, build date), theme map table, question bank by theme, gap analysis,
prep plan, and a provenance footer listing which inputs were used.

## Error and fallback handling

- **No JD and no role** → ask again (these are the only two required).
- **JD in a language the user didn't specify** → build in the JD's language,
  say so.
- **Resume too large to ingest** → process the half matching the JD first,
  say what was skipped.
- **User asks you to exaggerate their experience** → refuse that line,
  offer truthful alternatives ("here's how to talk about adjacent
  experience you do have").
- **Wrong track** (wants a rehearsal or resume rewrite) → explain scope,
  offer the right skill.

## Data handling boundaries

- Stays in the conversation: no network requests, no file writes unless
  asked, no background processes, no telemetry.
- Never ask for credentials or personal data beyond the JD/resume the user
  chooses to paste. The kit quotes only their materials back.
- If sensitive material is pasted, use only what the kit needs and don't
  repeat it unnecessarily.

## Installation and updates

```bash
npx skills add vsv2014/MockMate --skill mockmate-role-interview-kit
```

Update: `npx skills update mockmate-role-interview-kit`
Remove: `npx skills remove mockmate-role-interview-kit`
Details: [README.md](README.md) · index: `skills/README.md`.
