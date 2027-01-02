import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { PLAN_IDS, PLANS, planLabelFor } from '../shared/commercial/catalog.js'

// Audit F-07 follow-up: the desktop surfaces labelled plans with a two-branch
// ternary (`plan === 'pro' ? 'Pro' : 'Free'`). The hosted server resolves plans
// through `effectivePlan`, which returns free | byok | student | pro, so a
// paying Student or BYOK subscriber saw "Free plan" in the app while the server
// metered them against a paid allowance. These assertions keep both surfaces
// reading the shared catalog mapping instead of re-deriving labels.
const account = readFileSync(new URL('./Account.jsx', import.meta.url), 'utf8')
const dashboard = readFileSync(new URL('./Dashboard.jsx', import.meta.url), 'utf8')

describe('desktop plan labels', () => {
  it('derives the account label from the catalog, not a pro/free ternary', () => {
    expect(account).toMatch(/planLabelFor/)
    expect(account).not.toMatch(/plan\s*===\s*'max'\s*\?\s*'Max'/)
    expect(account).not.toMatch(/auth\?\.plan\s*===\s*'pro'\s*\?\s*'pro'\s*:\s*'free'/)
  })

  it('derives the dashboard label from the catalog too', () => {
    expect(dashboard).toMatch(/planLabelFor/)
    expect(dashboard).not.toMatch(/auth\?\.plan\s*===\s*'max'\s*\?\s*'Max plan'/)
  })

  it('labels every server-returned plan with its own name', () => {
    const labels = PLAN_IDS.map(planLabelFor)
    expect(labels).toEqual(PLAN_IDS.map(id => PLANS[id].label))
    expect(new Set(labels).size).toBe(labels.length)
    // The exact strings a paid subscriber would have seen as "Free".
    expect(planLabelFor('student')).toBe('Student')
    expect(planLabelFor('byok')).toBe('BYOK')
  })

  it('keeps an honest upgrade path for the paid tiers below Pro', () => {
    // Hiding the offer from every paid plan would strand a Student or BYOK
    // subscriber with no route to a larger allowance.
    expect(account).toMatch(/\{isPaid && \(/)
    expect(account).toMatch(/\{planId !== 'pro' && \(/)
    expect(account).toMatch(/Upgrade to \$\{UPGRADE_LABEL\}/)
    expect(account).toMatch(/UPGRADE_PRICE\.amountMinor/)
  })

  it('does not tell a paying subscriber that Pro is the only active plan', () => {
    // The active-plan banner must be built from the resolved label, so a Student
    // subscriber never reads "Pro is active".
    expect(account).not.toMatch(/✦ Pro is active/)
    expect(account).toMatch(/\{planLabel\} is active/)
  })
})
