import { describe, expect, it } from 'vitest'
import {
  catalogDefaultsByProvider,
  normalizeModelIds,
  lifecycleDrift,
  excludedDefaults,
  missingDefaults,
  runAudit,
  parseRangeBase,
  compareVersions,
  sdkDrift,
} from './audit-model-lifecycle.mjs'

describe('normalizeModelIds', () => {
  it('reads the OpenAI shape used by most providers', () => {
    const ids = normalizeModelIds({ data: [{ id: 'gpt-x' }, { id: 'gpt-y' }] })
    expect([...ids].sort()).toEqual(['gpt-x', 'gpt-y'])
  })

  it('reads native Gemini shape and strips the models/ prefix', () => {
    const ids = normalizeModelIds({ models: [{ name: 'models/gemini-z' }, { name: 'models/gemini-a' }] })
    expect([...ids].sort()).toEqual(['gemini-a', 'gemini-z'])
  })

  it('returns an empty set for junk payloads', () => {
    expect(normalizeModelIds(null).size).toBe(0)
    expect(normalizeModelIds({}).size).toBe(0)
    expect(normalizeModelIds({ data: 'nope' }).size).toBe(0)
  })
})

describe('catalogDefaultsByProvider', () => {
  it('groups by provider endpoint and dedupes shared models', () => {
    const by = catalogDefaultsByProvider()
    expect(by.get('openai').defaults.size).toBeGreaterThanOrEqual(3)
    expect(by.get('anthropic').defaults.size).toBeGreaterThanOrEqual(4)
    // aliases sharing a model collapse to one default entry
    for (const group of by.values()) {
      expect([...group.defaults.keys()].length).toBe(new Set(group.defaults.keys()).size)
    }
  })
})

describe('lifecycleDrift', () => {
  const lifecycle = {
    openai: {
      'gone-model': { status: 'deprecated', retirementAt: '2026-01-01' },
      'soon-model': { status: 'deprecated', retirementAt: '2026-01-20', suggestedAlternative: 'new-model' },
      'fine-model': { status: 'deprecated', retirementAt: '2027-06-01' },
      'already-retired': { status: 'retired', retirementAt: '2026-01-01' },
    },
  }

  it('flags past-due deprecated entries as stale, not already-retired ones', () => {
    const { stale } = lifecycleDrift(lifecycle, '2026-01-15')
    expect(stale).toHaveLength(1)
    expect(stale[0]).toContain('gone-model')
  })

  it('flags retirements inside the horizon with their replacement', () => {
    const { upcoming } = lifecycleDrift(lifecycle, '2026-01-15', 30)
    expect(upcoming).toHaveLength(1)
    expect(upcoming[0]).toContain('soon-model')
    expect(upcoming[0]).toContain('new-model')
  })
})

describe('excludedDefaults / missingDefaults', () => {
  it('reports no excluded catalog defaults in the real catalog', () => {
    expect(excludedDefaults()).toEqual([])
  })

  it('detects defaults missing from a provider list', () => {
    const defaults = new Map([['a-model', 'alias_a'], ['b-model', 'alias_b']])
    expect(missingDefaults(defaults, new Set(['a-model', 'c-model']))).toEqual(['b-model'])
    expect(missingDefaults(defaults, new Set(['a-model', 'b-model']))).toEqual([])
  })
})

describe('sdk freshness helpers', () => {
  it('extracts the base version from ranges and pins', () => {
    expect(parseRangeBase('^7.77.0')).toBe('7.77.0')
    expect(parseRangeBase('0.35.0')).toBe('0.35.0')
    expect(parseRangeBase('>=24 <25')).toBeNull()
  })

  it('compares semver triples', () => {
    expect(compareVersions('7.83.0', '7.77.0')).toBe(1)
    expect(compareVersions('7.77.0', '7.83.0')).toBe(-1)
    expect(compareVersions('2.9.26', '2.9.26')).toBe(0)
  })

  it('warns only when latest is ahead of the pinned base', () => {
    const manifest = { dependencies: { openai: '^7.77.0' }, devDependencies: { '@composio/core': '0.35.0' } }
    const warnings = sdkDrift(manifest, { openai: '7.83.0', '@composio/core': '0.35.0' })
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('openai')
    expect(warnings[0]).toContain('7.83.0')
  })
})

describe('runAudit', () => {
  it('skips keyed providers without keys but still checks the internal drift', async () => {
    const { errors, warnings } = await runAudit({ env: {}, fetchImpl: async () => { throw new Error('offline') } })
    // OpenRouter is public: its fetch fails offline -> warning, not error.
    expect(errors).toEqual([])
    expect(warnings.some(w => w.includes('provider check skipped'))).toBe(true)
  })

  it('errors when a catalog default is missing from a fetched provider list', async () => {
    const fetchImpl = async () => ({ ok: true, json: async () => ({ data: [] }) })
    const { errors } = await runAudit({ env: {}, fetchImpl })
    expect(errors.length).toBeGreaterThan(0)
    expect(errors.some(e => e.includes('missing from live model list'))).toBe(true)
  })
})
