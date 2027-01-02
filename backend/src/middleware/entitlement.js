// Server-side plan gates.
//
// `docs/ENTITLEMENTS.md` records which plan flags are actually enforced:
// `server`, `client` (UI visibility only) or `none`. The hosted-collaboration
// rows — connectors, Duo/Room, phone companion — are `client` today, and the doc
// says so rather than selling a UI boolean as a paid boundary. This module is
// the missing server half: a deterministic gate that resolves the account's
// effective plan and rejects a request the plan does not include.
//
// Enforcement is OFF by default. Turning a visible feature into a refused one is
// a product decision with customer impact (a free-tier account that can pair a
// phone today would stop being able to), so it stays behind an explicit owner
// flag: `MOCKMATE_ENFORCE_ENTITLEMENTS=1`. With the flag unset the gate is a
// pass-through and the catalog's `client` marking stays truthful.
//
// Failure modes are deliberate:
//   - datastore failure -> 503, never 401/403 (clients clear credentials on 401,
//     and a plan cannot be proven from a failed read);
//   - unknown account  -> 401 (the session is no longer valid);
//   - not entitled     -> 403 with `code: ENTITLEMENT_REQUIRED`, naming the
//     feature and the resolved plan, and nothing about the account itself;
//   - unknown feature  -> throws while the router is constructed, so a typo
//     fails a deploy loudly instead of silently denying every request.
import { FEATURES, planAllows } from '../../../shared/commercial/catalog.js'
import { effectivePlan } from '../plans.js'
import { store } from '../store.js'

export const ENTITLEMENT_DENIED_CODE = 'ENTITLEMENT_REQUIRED'
export const ENTITLEMENT_FLAG = 'MOCKMATE_ENFORCE_ENTITLEMENTS'

/** Owner flag. Anything other than an explicit truthy value leaves it off. */
export function entitlementEnforcementEnabled(env = process.env) {
  const raw = String(env?.[ENTITLEMENT_FLAG] ?? '').trim().toLowerCase()
  return raw === '1' || raw === 'true' || raw === 'yes'
}

function defaultResolvePlan(userId) {
  // Returns the *effective* plan (expiry applied, legacy aliases normalized), or
  // null when the account no longer exists.
  return store().findUserById(userId).then(user => (user ? effectivePlan(user) : null))
}

/**
 * @param {string} feature  a `FEATURES` key from the commercial catalog
 * @param {{ enabled?: () => boolean, resolvePlan?: (userId: string) => Promise<string|null> }} [options]
 *        Both hooks are overridable for tests; production uses the flag and the
 *        real store.
 */
export function requireEntitlement(feature, options = {}) {
  if (!FEATURES[feature]) {
    throw new Error(`Unknown entitlement feature "${feature}" — add it to shared/commercial/catalog.js FEATURES first.`)
  }
  const enabled = options.enabled || (() => entitlementEnforcementEnabled())
  const resolvePlan = options.resolvePlan || defaultResolvePlan

  return async function entitlementGate(req, res, next) {
    if (!enabled()) {
      // Pass-through. The route stays reachable exactly as it is today.
      req.entitlement = { feature, enforced: false, plan: null }
      return next()
    }
    if (!req.userId) {
      return res.status(401).json({ error: 'Authentication required.', code: 'AUTH_REQUIRED' })
    }

    let plan
    try {
      plan = await resolvePlan(req.userId)
    } catch (error) {
      console.error('[entitlement] plan lookup failed:', error?.message || error)
      return res.status(503).json({ error: 'Could not verify your plan. Please try again.', code: 'PLAN_UNAVAILABLE' })
    }
    if (!plan) {
      return res.status(401).json({ error: 'Your session has expired. Please sign in again.', code: 'AUTH_REQUIRED' })
    }
    if (!planAllows(plan, feature)) {
      return res.status(403).json({
        error: 'This feature is not included in your current plan.',
        code: ENTITLEMENT_DENIED_CODE,
        feature,
        plan,
      })
    }

    req.entitlement = { feature, enforced: true, plan }
    return next()
  }
}

export default requireEntitlement
