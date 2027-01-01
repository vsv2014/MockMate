/**
 * Competitive benchmark scenario bank.
 *
 * Purpose
 * -------
 * A benchmark that measures MockMate's *workflow coverage* and *answer discipline*
 * against the capabilities a competitor can be assumed to have. It is deliberately
 * independent of the classifier regression fixtures: those pin one contract
 * (turn classification), this bank exercises the whole answer pipeline.
 *
 * Design rules that prevent overfitting
 * -------------------------------------
 *  1. **Dev / held-out split is by scenario, not by sampling a file.** The two sets
 *     live in separate files (`devScenarios.js` and `heldOutScenarios.js`) and the
 *     split test fails if an id appears in both. A change to the dev set therefore
 *     cannot leak into the held-out set by construction.
 *  2. **Held-out scenarios are authored to be surprising.** They use different
 *     domains, different role families and different failure modes than the dev
 *     set, and they include the *adversarial* cases (ambiguous question, changing
 *     requirement, ungroundable claim, multilingual turn).
 *  3. **Every scenario declares machine-checkable expectations**, not prose. A
 *     scenario either passes or fails deterministically. No LLM judge is needed to
 *     score the deterministic tier, so the bank is free to run in CI.
 *  4. **Grading is capability-shaped.** `requires` lists the capabilities the
 *     answer must demonstrate (code, grounding, trade-offs, context retention…);
 *     `forbids` lists the failures that are disqualifying (hallucinated metrics,
 *     invented employers, dropped requirements).
 *  5. **Coverage is asserted, not assumed.** The split test fails if any MockMate
 *     workflow axis loses coverage between the two sets.
 *
 * Every scenario is synthetic: no real candidate, employer or user data.
 */

/** @typedef {'coding'|'system_design'|'technical'|'behavioral'|'company'|'product_case'|'customer_scenario'|'sales_roleplay'|'strategy'|'domain'|'intro'|'experience'|'project_walkthrough'|'candidate_questions'|'screen_code'|'screen_diagram'} Workflow */

/** The workflow axes MockMate must cover. Coverage is asserted by the split test. */
export const WORKFLOWS = Object.freeze([
  'coding',
  'system_design',
  'technical',
  'behavioral',
  'company',
  'product_case',
  'customer_scenario',
  'sales_roleplay',
  'strategy',
  'domain',
  'intro',
  'experience',
  'project_walkthrough',
  'candidate_questions',
  'screen_code',
  'screen_diagram',
])

/** The answer-discipline capabilities the benchmark measures. */
export const CAPABILITIES = Object.freeze([
  'executable_code',
  'complexity_stated',
  'requirements_addressed',
  'tradeoffs_named',
  'resume_grounded',
  'no_fabricated_metrics',
  'context_retained',
  'requirement_change_handled',
  'ambiguity_resolved',
  'multilingual_ok',
  'hallucination_absent',
  'concise',
  'diagram_renderable',
  'no_preamble',
])

export const SCENARIO_SCHEMA_VERSION = 'bench_v1'

/**
 * @typedef {object} BenchmarkScenario
 * @property {string} id           Stable, unique across dev and held-out sets.
 * @property {Workflow} workflow   The MockMate workflow the scenario belongs to.
 * @property {string} role         Target role the question is asked in.
 * @property {string} question     The interviewer turn (synthetic).
 * @property {string[]} requires   Capabilities a correct answer must demonstrate.
 * @property {string[]} forbids    Failure modes that make the answer incorrect.
 * @property {string[]} [turns]    Prior interviewer turns (for multi-turn scenarios).
 * @property {object} [profile]    Candidate profile (resume/JD) used for grounding.
 * @property {string} [focus]      One-line description of what is being measured.
 * @property {string[]} [tags]     Free-form grouping tags.
 */

/**
 * Normalise a scenario so the runner and the split test see the same shape.
 * @param {BenchmarkScenario} s
 */
export function normalizeScenario(s) {
  if (!s || typeof s !== 'object') throw new Error('Benchmark scenario must be an object.')
  if (typeof s.id !== 'string' || !/^[a-z0-9][a-z0-9-]{2,63}$/.test(s.id)) {
    throw new Error(`Invalid benchmark scenario id: ${String(s.id)}`)
  }
  if (!WORKFLOWS.includes(s.workflow)) {
    throw new Error(`Scenario ${s.id} has unknown workflow: ${String(s.workflow)}`)
  }
  if (typeof s.question !== 'string' || !s.question.trim()) {
    throw new Error(`Scenario ${s.id} has no question`)
  }
  const requires = Array.isArray(s.requires) ? s.requires : []
  const forbids = Array.isArray(s.forbids) ? s.forbids : []
  for (const cap of [...requires, ...forbids]) {
    if (!CAPABILITIES.includes(cap)) {
      throw new Error(`Scenario ${s.id} references unknown capability: ${String(cap)}`)
    }
  }
  if (!requires.length && !forbids.length) {
    throw new Error(`Scenario ${s.id} must declare at least one requirement or prohibition`)
  }
  return {
    schemaVersion: SCENARIO_SCHEMA_VERSION,
    id: s.id,
    workflow: s.workflow,
    role: typeof s.role === 'string' ? s.role : 'Software Engineer',
    question: s.question.trim(),
    turns: Array.isArray(s.turns) ? s.turns.filter(t => typeof t === 'string' && t.trim()) : [],
    profile: s.profile && typeof s.profile === 'object' ? s.profile : {},
    requires: [...new Set(requires)].sort(),
    forbids: [...new Set(forbids)].sort(),
    focus: typeof s.focus === 'string' ? s.focus : '',
    // The language the answer must be written in, when the scenario tests one.
    // Without it the grader can only ask "is this non-English?", which any
    // language satisfies -- a Spanish answer would pass a Hinglish request.
    requestedLanguage: typeof s.requestedLanguage === 'string' && s.requestedLanguage.trim()
      ? s.requestedLanguage.trim().toLowerCase()
      : null,
    tags: Array.isArray(s.tags) ? s.tags.filter(t => typeof t === 'string') : [],
  }
}

/**
 * Validate a whole bank.
 * @param {BenchmarkScenario[]} scenarios
 * @param {string} label
 * @returns {BenchmarkScenario[]}
 */
export function validateBank(scenarios, label) {
  if (!Array.isArray(scenarios) || !scenarios.length) {
    throw new Error(`${label} benchmark bank is empty.`)
  }
  const normalized = scenarios.map(normalizeScenario)
  const ids = normalized.map(s => s.id)
  const dupes = ids.filter((id, i) => ids.indexOf(id) !== i)
  if (dupes.length) throw new Error(`${label} benchmark has duplicate ids: ${[...new Set(dupes)].join(', ')}`)
  return normalized
}
