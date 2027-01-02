import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { PLANS, normalizePlanId } from '../shared/commercial/catalog.js'

// The usage bars in Account.jsx fall back to a ceiling before the session
// payload lands. That ceiling used to be hand-typed and drifted to 100,000 calls
// / 30,000 minutes — 50x the allowance the server actually meters against
// (audit F-02). These tests keep the fallback pinned to the single source of
// truth instead of a copy of it.
const SOURCE = readFileSync(new URL('./Account.jsx', import.meta.url), 'utf8')

describe('Account usage fallback', () => {
  it('derives its ceilings from the commercial catalog, not typed numbers', () => {
    expect(SOURCE).toMatch(/FALLBACK = Object\.freeze\(Object\.fromEntries\(Object\.entries\(PLANS\)/)
    expect(SOURCE).not.toMatch(/llmCalls:\s*100_?000/)
    expect(SOURCE).not.toMatch(/sttSeconds:\s*30_?000\s*\*\s*60/)
  })

  it('resolves every plan id the server can return to the enforced allowance', () => {
    const fallback = Object.fromEntries(Object.entries(PLANS)
      .map(([id, plan]) => [id, { llmCalls: plan.allowances.llmCalls, sttSeconds: plan.allowances.sttSeconds }]))
    const resolve = raw => fallback[normalizePlanId(raw)] || fallback.free
    expect(resolve('pro')).toEqual({ llmCalls: 2000, sttSeconds: 54000 })
    // `max` is a legacy alias: it must land on the bounded Pro tier, not unlimited.
    expect(resolve('max')).toEqual({ llmCalls: 2000, sttSeconds: 54000 })
    expect(resolve('student')).toEqual({ llmCalls: 700, sttSeconds: 18000 })
    // BYOK carries zero managed units by design: the bar must not imply a quota.
    expect(resolve('byok')).toEqual({ llmCalls: 0, sttSeconds: 0 })
    expect(resolve(undefined)).toEqual({ llmCalls: 40, sttSeconds: 1800 })
    expect(resolve('bogus-plan')).toEqual({ llmCalls: 40, sttSeconds: 1800 })
  })

  it('keeps the public surfaces stating the same Pro ceiling as the catalog', () => {
    const pricing = readFileSync(new URL('../public/pricing.html', import.meta.url), 'utf8')
    expect(pricing).toMatch(/2,000 AI units and 900 minutes/)
    expect(pricing).toMatch(/₹2,000/)
    expect(pricing).not.toMatch(/100,000/)
  })
})
