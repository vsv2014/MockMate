# Question patterns by theme (with anchors)

Generate questions from these patterns, instantiated with the user's actual
theme + level. Anchors are what a strong answer must contain — drawn from
JD/resume facts and general practice, **never invented user history**.

## Theme families (map JD bullets into these)

| Family | Typical JD signals | Example instantiations |
|---|---|---|
| Core craft | "X years of <tech>", required skills | design, debug, implement questions on the named tech |
| System/Architecture | "distributed", "scale", "design" | design a feature of the product's domain; failure modes |
| Delivery & collaboration | "cross-functional", "own end-to-end" | prioritization under ambiguity; conflict over scope |
| Domain/Product | industry, customer-facing claims | trade-offs specific to the JD's domain constraints |
| Operations & quality | "reliable", "on-call", "testing" | incident narrative; testing strategy; observability |
| Leadership (senior+) | "lead", "mentor", "set direction" | mentoring story; technical direction with reversals |

## Question archetypes × difficulty

1. **How-what (junior):** "How would you <JD task>?" — anchor: correct
   mechanism, one edge case, verification step.
2. **Trade-off (mid):** "What would you choose between <A/B> for <JD
   context>, and why?" — anchor: criteria tied to JD constraints, a stated
   loser, a revisit condition.
3. **Failure narrative (all levels):** "Tell me about <failure class>."
   — anchor: real user experience (resume-mapped), their specific action,
   measurable result, what changed after. If no resume evidence, tag the
   question `practice-before-use` and say so.
4. **Ambiguity drill (senior+):** underspecified prompt from the JD's
   domain — anchor: clarifying questions asked, assumptions stated,
   sequencing of first steps.
5. **Critique (senior+):** "Here's a design/plan (from JD context) —
   what's wrong?" — anchor: failure-mode sweep, prioritized findings,
   one structural fix.

## Grounding rules per question

- Include `(JD: "<quote>")` or `(role norm)` after each question.
- For `covered` themes, optionally reference the resume item as the likely
  story source: `(resume: "<quote>")` — only if the quote exists.
- Never fabricate metrics, employers, or projects not in the resume.
- Cap the bank: 3–5 questions per theme (kit stays usable); mark priority
  order inside each theme.

## Anti-patterns (reject during self-review)

- Generic questions with no JD anchor ("Tell me about yourself" alone)
- Questions requiring experience the resume doesn't show, presented as
  answerable now (tag `practice-before-use` instead)
- All questions at one difficulty level
- Anchors that prescribe a single "correct" personal story
