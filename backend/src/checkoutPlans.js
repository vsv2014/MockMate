import {
  BASE_CURRENCY, CURRENCIES, INTERVALS, PLAN_IDS, CatalogError,
  normalizePlanId, normalizeCurrency, normalizeInterval, priceFor,
} from '../../shared/commercial/catalog.js'

/**
 * Server-owned checkout price resolution.
 *
 * The client may name *what* it wants (plan, currency, interval). It may never
 * name *how much*: the amount comes from shared/commercial/catalog.js, and the
 * provider price ID comes from server environment configuration. An unconfigured
 * price is a hard 503 rather than a fallback to some other plan's price, because
 * silently charging the wrong amount is worse than a failed checkout.
 */

export const PROVIDERS = Object.freeze(['stripe', 'razorpay'])

const PROVIDER_ENV = {
  stripe: { prefix: 'STRIPE_PRICE_ID', legacy: 'STRIPE_PRICE_ID', legacyPlan: 'pro' },
  razorpay: { prefix: 'RAZORPAY_PLAN_ID', legacy: 'RAZORPAY_SUBSCRIPTION_PLAN_ID', legacyPlan: 'pro' },
}

export class CheckoutError extends Error {
  constructor(message, { status = 400, code = 'CHECKOUT_INVALID', detail = null } = {}) {
    super(message)
    this.name = 'CheckoutError'
    this.status = status
    this.code = code
    // Operator-facing hint (e.g. which env key to set). Never contains a secret
    // value: only the variable *name* is ever copied here.
    this.detail = detail
  }
}

function providerConfig(provider) {
  const key = String(provider || '').trim().toLowerCase()
  if (!PROVIDERS.includes(key)) throw new CheckoutError(`Unsupported payment provider: ${provider}`, { code: 'PROVIDER_UNSUPPORTED' })
  return { provider: key, ...PROVIDER_ENV[key] }
}

const upper = value => String(value || '').trim().toUpperCase()

/** Ordered env keys for one exact plan/currency/interval combination. */
export function priceEnvKeys({ provider, planId, currency, interval }) {
  const config = providerConfig(provider)
  const plan = upper(planId); const code = upper(currency); const period = upper(interval)
  return [
    `${config.prefix}_${plan}_${code}_${period}`,
    ...(period === 'MONTH' ? [`${config.prefix}_${plan}_${code}`] : []),
    ...(period === 'MONTH' && code === BASE_CURRENCY ? [`${config.prefix}_${plan}`] : []),
  ]
}

function configuredValue(env, keys) {
  for (const key of keys) {
    const value = String(env?.[key] || '').trim()
    if (value) return { key, value }
  }
  return null
}

/**
 * Resolve a checkout request into a provider price ID plus the catalog amount.
 * Throws CheckoutError with an HTTP-usable status for every rejection path.
 */
export function resolveCheckout({ provider, planId, currency = BASE_CURRENCY, interval = 'month', env = process.env } = {}) {
  const config = providerConfig(provider)
  let plan; let code; let period; let price
  try {
    plan = normalizePlanId(planId)
    if (!plan) throw new CatalogError('Unknown plan', 'PLAN_UNKNOWN')
    code = normalizeCurrency(currency)
    period = normalizeInterval(interval)
    price = priceFor({ planId: plan, currency: code, interval: period })
  } catch (error) {
    throw new CheckoutError(error.message, { status: 400, code: error.code || 'PLAN_UNKNOWN' })
  }
  if (plan === 'free' || !price.purchasable) {
    throw new CheckoutError('That plan is not purchasable.', { status: 400, code: 'PLAN_NOT_PURCHASABLE' })
  }
  const keys = priceEnvKeys({ provider: config.provider, planId: plan, currency: code, interval: period })
  // Legacy single-plan configuration only ever described pro/month in the base
  // currency; it must not silently satisfy a student or annual request.
  if (config.legacy && plan === config.legacyPlan && code === BASE_CURRENCY && period === 'month') keys.push(config.legacy)
  const found = configuredValue(env, keys)
  if (!found) {
    throw new CheckoutError('This plan is not enabled for checkout yet.', {
      status: 503,
      code: 'PRICE_NOT_CONFIGURED',
      // Diagnostics deliberately expose the env key name, never a secret value.
      detail: `Set ${keys[0]} to enable ${plan}/${code}/${period}.`,
    })
  }
  const match = planForProviderPriceId(config.provider, found.value, env)
  if (!match || match.planId !== plan || match.currency !== code || match.interval !== period) {
    throw new CheckoutError('This provider price is not uniquely configured for the requested plan.', {
      status: 503, code: 'PRICE_CONFIGURATION_AMBIGUOUS',
    })
  }
  return Object.freeze({
    provider: config.provider, planId: plan, currency: code, interval: period,
    amountMinor: price.amountMinor, monthlyEquivalentMinor: price.monthlyEquivalentMinor,
    priceId: found.value, envKey: found.key,
  })
}

/**
 * Reverse lookup used by payment webhooks: a trusted provider event names a
 * price/plan ID, and the account is granted exactly that plan — never a
 * hardcoded "pro". Returns null when the ID is not one of ours.
 */
export function planForProviderPriceId(provider, priceId, env = process.env) {
  const config = providerConfig(provider)
  const wanted = String(priceId || '').trim()
  if (!wanted) return null
  let match = null
  for (const planId of PLAN_IDS.filter(id => id !== 'free')) {
    for (const currency of Object.keys(CURRENCIES)) {
      for (const interval of INTERVALS) {
        const keys = priceEnvKeys({ provider: config.provider, planId, currency, interval })
        if (planId === config.legacyPlan && currency === BASE_CURRENCY && interval === 'month' && config.legacy) keys.push(config.legacy)
        for (const key of keys) {
          if (String(env?.[key] || '').trim() === wanted) {
            if (match && (match.planId !== planId || match.currency !== currency || match.interval !== interval)) return null
            match ||= Object.freeze({ planId, currency, interval, envKey: key })
          }
        }
      }
    }
  }
  return match
}

/** Names of every price ID currently configured, for readiness diagnostics. */
export function configuredPrices(provider, env = process.env) {
  const config = providerConfig(provider)
  const entries = []
  for (const planId of PLAN_IDS.filter(id => id !== 'free')) {
    for (const currency of Object.keys(CURRENCIES)) {
      for (const interval of INTERVALS) {
        const keys = priceEnvKeys({ provider: config.provider, planId, currency, interval })
        try {
          const resolved = resolveCheckout({ provider: config.provider, planId, currency, interval, env })
          entries.push({ planId, currency, interval, envKey: resolved.envKey, source: keys[0] === resolved.envKey ? 'explicit' : 'fallback' })
        } catch (error) {
          if (!(error instanceof CheckoutError)) throw error
        }
      }
    }
  }
  return entries
}
