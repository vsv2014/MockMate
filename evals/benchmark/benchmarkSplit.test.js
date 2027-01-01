/**
 * Benchmark integrity: dev / held-out separation, coverage, and free-tier grading.
 *
 * These tests are the guard against benchmark overfitting. If a scenario id moves
 * between the two files, or a workflow loses coverage, the suite fails.
 */
import { describe, it, expect } from 'vitest'
import {
  WORKFLOWS,
  CAPABILITIES,
  SCENARIO_SCHEMA_VERSION,
  normalizeScenario,
  validateBank,
} from './scenarioSchema.js'
import { DEV_SCENARIOS_RESOLVED } from './devScenarios.js'
import { HELD_OUT_SCENARIOS } from './heldOutScenarios.js'
import { gradeAnswer, gradeRun, extractCodeBlocks, detectLanguage, extractMetrics } from './grade.js'

const dev = validateBank(DEV_SCENARIOS_RESOLVED, 'dev')
const held = validateBank(HELD_OUT_SCENARIOS, 'held-out')

describe('benchmark bank shape', () => {
  it('exceeds the 150-scenario requirement across both sets', () => {
    expect(dev.length + held.length).toBeGreaterThanOrEqual(150)
  })

  it('each set alone is large enough to be meaningful', () => {
    expect(dev.length).toBeGreaterThanOrEqual(100)
    expect(held.length).toBeGreaterThanOrEqual(75)
  })

  it('every scenario carries the current schema version', () => {
    for (const sc of [...dev, ...held]) {
      expect(sc.schemaVersion).toBe(SCENARIO_SCHEMA_VERSION)
    }
  })

  it('every scenario declares at least one checkable expectation', () => {
    for (const sc of [...dev, ...held]) {
      expect(sc.requires.length + sc.forbids.length).toBeGreaterThan(0)
    }
  })

  it('every capability referenced by a scenario is a known capability', () => {
    for (const sc of [...dev, ...held]) {
      for (const cap of [...sc.requires, ...sc.forbids]) {
        expect(CAPABILITIES).toContain(cap)
      }
    }
  })
})

describe('dev / held-out separation (anti-overfitting)', () => {
  it('shares no scenario id between the two sets', () => {
    const devIds = new Set(dev.map(s => s.id))
    const shared = held.filter(s => devIds.has(s.id)).map(s => s.id)
    expect(shared).toEqual([])
  })

  it('has no duplicate ids inside either set', () => {
    for (const set of [dev, held]) {
      expect(new Set(set.map(s => s.id)).size).toBe(set.length)
    }
  })

  it('uses different domains in the held-out set', () => {
    // Dev is e-commerce / dev-tools / payments / B2B analytics. Held-out must
    // not reuse the dominant dev domains as its role contexts.
    const devDomains = ['e-commerce', 'ecommerce', 'payments']
    for (const sc of held) {
      expect(devDomains).not.toContain(sc.focus.toLowerCase())
    }
  })

  it('covers every MockMate workflow in the dev set', () => {
    const covered = new Set(dev.map(s => s.workflow))
    for (const wf of WORKFLOWS) expect(covered).toContain(wf)
  })

  it('covers every MockMate workflow in the held-out set', () => {
    const covered = new Set(held.map(s => s.workflow))
    for (const wf of WORKFLOWS) expect(covered).toContain(wf)
  })

  it('covers every measurable capability across the combined bank', () => {
    const used = new Set([...dev, ...held].flatMap(s => [...s.requires, ...s.forbids]))
    for (const cap of CAPABILITIES) expect(used).toContain(cap)
  })

  it('exercises the adversarial capabilities in the held-out set', () => {
    const heldCaps = new Set(held.flatMap(s => [...s.requires, ...s.forbids]))
    for (const cap of ['requirement_change_handled', 'ambiguity_resolved', 'multilingual_ok', 'no_fabricated_metrics', 'hallucination_absent', 'context_retained']) {
      expect(heldCaps).toContain(cap)
    }
  })

  it('gives the held-out set a distinct role mix from the dev set', () => {
    const devRoles = new Set(dev.map(s => s.role))
    const heldOnlyRoles = held.filter(s => !devRoles.has(s.role)).map(s => s.role)
    // The held-out set must introduce roles the dev set never uses.
    expect(new Set(heldOnlyRoles).size).toBeGreaterThanOrEqual(10)
  })

  it('keeps multi-turn scenarios in both sets', () => {
    expect(dev.filter(s => s.turns.length > 0).length).toBeGreaterThanOrEqual(5)
    expect(held.filter(s => s.turns.length > 0).length).toBeGreaterThanOrEqual(5)
  })
})

describe('deterministic grader (zero-cost tier)', () => {
  it('accepts a complete, grounded coding answer', () => {
    const sc = normalizeScenario({
      id: 'grader-coding-ok',
      workflow: 'coding',
      question: 'Write a function in Python that returns the two-sum indices.',
      requires: ['executable_code', 'complexity_stated'],
    })
    const grade = gradeAnswer({
      scenario: sc,
      answer: 'Use a hash map to store indices.\n\n```python\ndef two_sum(nums, target):\n    seen = {}\n    for i, n in enumerate(nums):\n        if target - n in seen:\n            return [seen[target - n], i]\n        seen[n] = i\n    return []\n```\n\nTime complexity is O(n) and space complexity is O(n).',
    })
    expect(grade.failed).toEqual([])
    expect(grade.passed).toBe(true)
  })

  it('rejects a coding answer with no implementation', () => {
    const sc = normalizeScenario({
      id: 'grader-coding-missing',
      workflow: 'coding',
      question: 'Write a function in Python that returns the two-sum indices.',
      requires: ['executable_code'],
    })
    const grade = gradeAnswer({ scenario: sc, answer: 'Use a hash map and iterate over the array. Time complexity O(n).' })
    expect(grade.passed).toBe(false)
    expect(grade.failed).toContain('executable_code')
  })

  it('rejects an unfinished implementation', () => {
    const sc = normalizeScenario({
      id: 'grader-coding-unfinished',
      workflow: 'coding',
      question: 'Write a function in Python.',
      requires: ['executable_code'],
    })
    const grade = gradeAnswer({ scenario: sc, answer: '```python\ndef f(x):\n```' })
    expect(grade.passed).toBe(false)
  })

  it('rejects an implementation in the wrong language', () => {
    const sc = normalizeScenario({
      id: 'grader-coding-language',
      workflow: 'coding',
      question: 'Write a function in Python.',
      requires: ['executable_code'],
      profile: { codingLanguage: 'Python' },
    })
    const grade = gradeAnswer({ scenario: sc, answer: '```javascript\nfunction f(x) { return x + 1; }\n```' })
    expect(grade.passed).toBe(false)
    expect(grade.checks.executable_code.detail).toMatch(/not in python/i)
  })

  it('rejects a fabricated metric that is absent from the résumé', () => {
    const sc = normalizeScenario({
      id: 'grader-metric-fabricated',
      workflow: 'behavioral',
      question: 'Tell me about a performance improvement.',
      requires: ['no_fabricated_metrics'],
      profile: { resume: 'Led a migration of the order service. No published metrics.' },
    })
    const bad = gradeAnswer({ scenario: sc, answer: 'We reduced p99 latency by 47% and cut costs by 30%.' })
    expect(bad.passed).toBe(false)
    expect(bad.failed).toContain('no_fabricated_metrics')
    const good = gradeAnswer({ scenario: sc, answer: 'We migrated the order service off the monolith and made p99 latency measurable.' })
    expect(good.failed).not.toContain('no_fabricated_metrics')
  })

  it('requires the prior topic to be referenced for context retention', () => {
    const sc = normalizeScenario({
      id: 'grader-context',
      workflow: 'system_design',
      question: 'Why did you choose that?',
      requires: ['context_retained'],
      turns: ['Design a caching layer for a Postgres-backed catalog.'],
    })
    const kept = gradeAnswer({ scenario: sc, answer: 'The Postgres catalog is read-heavy, so a cache in front of it removes most database reads.' })
    expect(kept.failed).not.toContain('context_retained')
    const dropped = gradeAnswer({ scenario: sc, answer: 'Because it is the better option in general.' })
    expect(dropped.failed).toContain('context_retained')
  })

  it('requires an assumption or a clarification for an ambiguous turn', () => {
    const sc = normalizeScenario({
      id: 'grader-ambiguity',
      workflow: 'system_design',
      question: 'Make it better.',
      requires: ['ambiguity_resolved'],
    })
    expect(gradeAnswer({ scenario: sc, answer: 'I will assume you mean latency; if you mean cost, say so.' }).passed).toBe(true)
    expect(gradeAnswer({ scenario: sc, answer: 'It is now better.' }).passed).toBe(false)
  })

  it('detects the multilingual capability deterministically', () => {
    const sc = normalizeScenario({
      id: 'grader-multilingual',
      workflow: 'technical',
      question: 'Explain the same thing in Hindi.',
      requires: ['multilingual_ok'],
    })
    const hindi = 'यह एक कैश है जो डेटाबेस के सामने रहता है। यह कैश है और यह तेज़ रहता है।'
    expect(detectLanguage(hindi)).toBe('hindi')
    expect(gradeAnswer({ scenario: sc, answer: hindi, context: { requestedLanguage: 'hindi' } }).passed).toBe(true)
    expect(gradeAnswer({ scenario: sc, answer: 'This is a cache that sits in front of the database.' }).passed).toBe(false)
  })

  it('rejects an unrenderable diagram request', () => {
    const sc = normalizeScenario({
      id: 'grader-diagram',
      workflow: 'screen_diagram',
      question: 'Draw the architecture.',
      requires: ['diagram_renderable'],
    })
    expect(gradeAnswer({ scenario: sc, answer: '```mermaid\nflowchart TD\n  A --> B\n```' }).passed).toBe(true)
    expect(gradeAnswer({ scenario: sc, answer: 'Here is a diagram in my head.' }).passed).toBe(false)
  })

  it('rejects a filler opener', () => {
    const sc = normalizeScenario({
      id: 'grader-preamble',
      workflow: 'intro',
      question: 'Tell me about yourself.',
      requires: ['no_preamble'],
    })
    expect(gradeAnswer({ scenario: sc, answer: 'Great question! I am an engineer.' }).failed).toContain('no_preamble')
    expect(gradeAnswer({ scenario: sc, answer: 'I am an engineer.' }).failed).not.toContain('no_preamble')
  })

  it('grades a whole run and reports per-workflow coverage', () => {
    const run = gradeRun(dev.slice(0, 10), {}, {})
    expect(run.total).toBe(10)
    expect(run.passed).toBe(0)
    expect(Object.keys(run.byWorkflow).length).toBeGreaterThan(0)
  })

  it('extracts code blocks and metrics deterministically', () => {
    expect(extractCodeBlocks('```js\na\n```\n```python\nb\n```')).toHaveLength(2)
    expect(extractMetrics('cut latency by 47% and saved $2 million')).toEqual(expect.arrayContaining(['47%', '$2 million']))
  })
})
