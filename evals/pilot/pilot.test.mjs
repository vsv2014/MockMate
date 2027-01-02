import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'

const HERE = dirname(fileURLToPath(import.meta.url))
const cases = JSON.parse(readFileSync(resolve(HERE, 'cases.json'), 'utf8'))

// The pilot is dev evidence tooling (like evals/models and evals/rehearsal): it must stay
// offline, deterministic, and free of personal data. These guards fail loudly if it drifts.
describe('AI pilot benchmark hygiene', () => {
  it('ships labelled cases with an expectation and no duplicate ids', () => {
    expect(cases.schemaVersion).toBe(1)
    expect(cases.cases.length).toBeGreaterThanOrEqual(150)
    // Anti-overfitting split: both halves must stay substantial (ids without an
    // explicit split count as heldout, matching run.mjs).
    const splits = cases.cases.map(c => c.split || 'heldout')
    expect(splits.filter(s => s === 'dev').length).toBeGreaterThanOrEqual(50)
    expect(splits.filter(s => s === 'heldout').length).toBeGreaterThanOrEqual(50)
    const ids = cases.cases.map(c => c.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const c of cases.cases) {
      expect(c.expect, `${c.id} needs an expect block`).toBeTruthy()
      expect(Object.keys(c.expect).length, `${c.id} expect block is empty`).toBeGreaterThan(0)
      expect(typeof c.domain).toBe('string')
    }
  })

  it('keeps every fixture synthetic — no real candidate, employer or credential shape', () => {
    const raw = readFileSync(resolve(HERE, 'cases.json'), 'utf8')
    // Provider key shapes must never appear in a fixture file.
    expect(raw).not.toMatch(/sk-[A-Za-z0-9_-]{16,}|sk-ant-[A-Za-z0-9-]{16,}|^(?:gsk|csk)-/mi)
    expect(raw).not.toMatch(/api[_-]?key\s*[:=]\s*["'][A-Za-z0-9_-]{12,}/i)
    expect(cases.profile.resume).toContain('Riya Menon')
    expect(cases.provenance).toMatch(/synthetic/i)
  })

  it('runs offline with zero provider calls and a stable summary', () => {
    const stdout = execFileSync(process.execPath, [resolve(HERE, 'run.mjs'), '--out', resolve(HERE, 'out', 'test-run.json')], {
      encoding: 'utf8',
      env: { ...process.env, OPENAI_API_KEY: '', ANTHROPIC_API_KEY: '', GEMINI_API_KEY: '', GROQ_API_KEY: '', CEREBRAS_API_KEY: '', OPENROUTER_API_KEY: '', DEEPGRAM_API_KEY: '' },
    })
    expect(stdout).toContain('provider calls: 0')
    const out = JSON.parse(readFileSync(resolve(HERE, 'out', 'test-run.json'), 'utf8'))
    expect(out.mode).toBe('offline-deterministic')
    expect(out.budget).toMatch(/0/)
    // The control plane MockMate ships today is correct on the held-out set: routing, tiering,
    // code contracts and the screen-relevance gate must not regress below these floors.
    // Pins are exact by design (160-case benchmark, 2027-01-01 expansion). The single
    // routing miss is multi-05, a documented Roman-Hindi follow-up coverage gap
    // (cases.json coverageGaps); everything else must stay perfect.
    expect(out.summary.questionTypeAccuracy).toBe(1)
    expect(out.summary.playbookRouting).toBe('119/120')
    expect(out.summary.tierRouting).toBe('119/120')
    expect(out.summary.skipDetection).toBe('148/148')
    expect(out.summary.screenRelevanceGate).toBe('13/13')
    expect(out.summary.codeContractDetection).toBe('112/112')
    // Held-out split is the regression guard against dev-fixture overfitting.
    expect(out.summary.splits.heldout.questionTypeAccuracy).toBe(1)
    expect(out.summary.splits.heldout.playbookRouting).toBe('58/59')
    expect(out.summary.splits.heldout.skipDetection).toBe('75/75')
    expect(out.summary.splits.heldout.codeContractDetection).toBe('55/55')
    expect(out.summary.splits.heldout.screenRelevanceGate).toBe('5/5')
    expect(out.summary.splits.dev.questionTypeAccuracy).toBe(1)
    expect(out.deterministic.roleChecks).toHaveLength(1)
    expect(out.deterministic.roleChecks[0]).toMatchObject({
      id: 'hr-01/hr-profile',
      expectedQuestionType: 'situational',
      actualQuestionType: 'situational',
      expectedPlaybook: 'hr_situational',
      actualPlaybook: 'hr_situational',
      passed: true,
    })
    expect(out.summary.contextPlacementFailures).toEqual([])
    expect(out.summary.implementationGate.recall).toBe(1)
    // Grounded-gap validator must accept exactly the two verbatim quotes and reject the rest.
    const fb = out.summary.groundingRejection.find(g => g.id === 'fb-01')
    expect(fb).toMatchObject({ accepted: 2, rejected: 3, allAcceptedVerbatim: true })
    // Arms that need a model are declared, never simulated.
    expect(out.arms.C_strong_single_model.status).toBe('not_run')
    expect(out.arms.H_multi_agent.status).toBe('not_implemented_by_decision')
    expect(out.liveArmsBlocked.requiredToComplete.length).toBeGreaterThan(0)
  })

  it('records the free-tier and pricing facts the harness asserts against official sources', () => {
    // Reads the artifact the previous test just produced, so CI never depends on a committed run.
    const out = JSON.parse(readFileSync(resolve(HERE, 'out', 'test-run.json'), 'utf8'))
    for (const check of out.arms.privacyChecks) {
      expect(['P1', 'P2', 'policy']).toContain(check.severity)
      expect(check.evidence, `${check.id} needs a code reference`).toMatch(/\.(js|jsx|md|json)/)
      // Anything that can fail a user (a claim, a price, a data policy) needs a primary source.
      if (check.severity !== 'policy') expect(check.source, `${check.id} needs a primary source`).toMatch(/^https?:\/\//)
    }
    const ids = out.arms.privacyChecks.map(c => c.id)
    expect(ids).toContain('openrouter-free-route-data-policy')
    expect(ids).toContain('no-pooled-free-keys')
  })
})
