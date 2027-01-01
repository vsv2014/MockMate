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
    expect(cases.cases.length).toBeGreaterThanOrEqual(24)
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
    expect(out.summary.tierRouting).toBe(`${out.deterministic.routing.length}/${out.deterministic.routing.length}`)
    expect(out.summary.screenRelevanceGate).toBe('3/3')
    expect(out.summary.codeContractDetection).toBe('13/13')
    // Meeting-mechanics coverage was 26/28 at ff21720; the anchored-but-wrapped fix
    // (shared/interviewClassify.js classify_v5_wrapped_logistics) closed both misses. A regression
    // here means a real question is being dropped, or a paid call is being wasted on "can you hear me".
    const [skipOk, skipTotal] = out.summary.skipDetection.split('/').map(Number)
    expect(skipTotal).toBeGreaterThan(0)
    expect(skipOk, `skip/logistical detection regressed: ${out.summary.skipDetection}`).toBe(skipTotal)
    expect(out.summary.promptContractFailures).toEqual([])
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
