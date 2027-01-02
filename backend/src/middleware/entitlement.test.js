import { readFileSync } from 'node:fs'
import { Router } from 'express'
import { describe, expect, it } from 'vitest'
import { createTestServer } from '../test-utils/createTestServer.js'
import { FEATURES, PLAN_IDS, entitlementsFor } from '../../../shared/commercial/catalog.js'
import {
  ENTITLEMENT_DENIED_CODE, ENTITLEMENT_FLAG, entitlementEnforcementEnabled, requireEntitlement,
} from './entitlement.js'

const userA = 'user-a'

const gatedRouter = (feature, options, { withAuth = true } = {}) => {
  const router = Router()
  router.get('/feature', (req, res, next) => {
    if (withAuth) req.userId = userA
    next()
  }, requireEntitlement(feature, options), (_req, res) => res.json({ ok: true }))
  return router
}

const withGate = (feature, options, opts) => createTestServer('/gated', gatedRouter(feature, options, opts))

describe('entitlement enforcement flag', () => {
  it('is off unless the owner sets it explicitly', () => {
    expect(entitlementEnforcementEnabled({})).toBe(false)
    expect(entitlementEnforcementEnabled({ [ENTITLEMENT_FLAG]: '' })).toBe(false)
    expect(entitlementEnforcementEnabled({ [ENTITLEMENT_FLAG]: '0' })).toBe(false)
    expect(entitlementEnforcementEnabled({ [ENTITLEMENT_FLAG]: 'false' })).toBe(false)
    expect(entitlementEnforcementEnabled({ [ENTITLEMENT_FLAG]: 'enabled' })).toBe(false)
    expect(entitlementEnforcementEnabled({ [ENTITLEMENT_FLAG]: '1' })).toBe(true)
    expect(entitlementEnforcementEnabled({ [ENTITLEMENT_FLAG]: 'true' })).toBe(true)
    expect(entitlementEnforcementEnabled({ [ENTITLEMENT_FLAG]: ' Yes ' })).toBe(true)
  })
})

describe('requireEntitlement', () => {
  it('is a pass-through while enforcement is off, without reading the account', async () => {
    let lookups = 0
    await withGate('phoneCompanion', {
      enabled: () => false,
      resolvePlan: async () => { lookups += 1; return 'free' },
    })(async base => {
      const response = await fetch(`${base}/gated/feature`)
      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({ ok: true })
    })
    expect(lookups).toBe(0)
  })

  it('rejects a plan that does not include the feature, naming the plan only', async () => {
    await withGate('phoneCompanion', { enabled: () => true, resolvePlan: async () => 'free' })(async base => {
      const response = await fetch(`${base}/gated/feature`, { headers: { 'X-Test-User': userA } })
      expect(response.status).toBe(403)
      const body = await response.json()
      expect(body).toEqual({
        error: 'This feature is not included in your current plan.',
        code: ENTITLEMENT_DENIED_CODE,
        feature: 'phoneCompanion',
        plan: 'free',
      })
      // No account identifiers, prompt text or keys leak in the refusal.
      expect(JSON.stringify(body)).not.toContain(userA)
    })
  })

  it('admits the plans the catalog says include the feature', async () => {
    for (const planId of PLAN_IDS) {
      const allowed = entitlementsFor(planId).phoneCompanion === true
      await withGate('phoneCompanion', { enabled: () => true, resolvePlan: async () => planId })(async base => {
        const response = await fetch(`${base}/gated/feature`, { headers: { 'X-Test-User': userA } })
        expect(response.status, `${planId} should ${allowed ? 'pass' : 'be refused'}`).toBe(allowed ? 200 : 403)
      })
    }
  })

  it('admits every feature the catalog marks for the resolved plan and refuses the rest', async () => {
    for (const [feature, definition] of Object.entries(FEATURES)) {
      const allowed = definition.plans.student === true && definition.status !== 'unreleased'
      await withGate(feature, { enabled: () => true, resolvePlan: async () => 'student' })(async base => {
        const response = await fetch(`${base}/gated/feature`, { headers: { 'X-Test-User': userA } })
        expect(response.status, `${feature} on student`).toBe(allowed ? 200 : 403)
      })
    }
  })

  it('answers 401 when the request carries no authenticated account', async () => {
    await withGate('phoneCompanion', { enabled: () => true, resolvePlan: async () => 'pro' }, { withAuth: false })(async base => {
      const response = await fetch(`${base}/gated/feature`)
      expect(response.status).toBe(401)
      expect((await response.json()).code).toBe('AUTH_REQUIRED')
    })
  })

  it('answers 401 when the account behind the token no longer exists', async () => {
    await withGate('phoneCompanion', { enabled: () => true, resolvePlan: async () => null })(async base => {
      const response = await fetch(`${base}/gated/feature`, { headers: { 'X-Test-User': userA } })
      expect(response.status).toBe(401)
    })
  })

  it('answers 503 — never 401 or 403 — when the plan cannot be read', async () => {
    await withGate('phoneCompanion', {
      enabled: () => true,
      resolvePlan: async () => { throw new Error('mongo down') },
    })(async base => {
      const response = await fetch(`${base}/gated/feature`, { headers: { 'X-Test-User': userA } })
      expect(response.status).toBe(503)
      expect((await response.json()).code).toBe('PLAN_UNAVAILABLE')
    })
  })

  it('fails loudly at construction for a feature the catalog does not define', () => {
    // A typo must break the deploy, not silently deny every request to the route.
    expect(() => requireEntitlement('phoneCompanions')).toThrow(/Unknown entitlement feature/)
    expect(() => requireEntitlement('')).toThrow(/Unknown entitlement feature/)
    expect(() => requireEntitlement(undefined)).toThrow(/Unknown entitlement feature/)
  })

  it('accepts every catalog feature name as a gate', () => {
    for (const feature of Object.keys(FEATURES)) {
      expect(() => requireEntitlement(feature, { enabled: () => false })).not.toThrow()
    }
  })
})

describe('gate wiring', () => {
  const companionRoute = readFileSync(new URL('../routes/liveCompanion.js', import.meta.url), 'utf8')

  it('guards the phone-companion pairing route with the catalog feature name', () => {
    // The gate must be attached to a real route, not just exported: an
    // implemented-but-unwired middleware would be dead surface.
    expect(companionRoute).toMatch(/router\.post\('\/pairings', requireAuth, requireEntitlement\('phoneCompanion'\)/)
  })
})
