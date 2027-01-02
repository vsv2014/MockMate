/**
 * MockMate commercial catalog — the single source of truth for what is sold,
 * at what price, with which allowances and entitlements.
 *
 * Design constraints (see docs/COMMERCIAL_PRICING.md, docs/ENTITLEMENTS.md):
 * - Prices are monthly proposals, not approved offers. Nothing here activates a
 *   charge; checkout stays inert until the server has a configured price ID.
 * - INR is the canonical market. Other currencies carry explicit amounts rather
 *   than a runtime FX conversion, so a published price cannot drift silently.
 * - Allowances are bounded units, never "unlimited". They are derived from the
 *   reference cost model below and re-checked by scripts/unit-economics.mjs.
 * - The nine public MIT skills stay free and ungated; this catalog must never
 *   be able to describe them as a paid entitlement.
 * - This module has no HTTP, storage, provider, or process.env access so the
 *   renderer, backend, and offline scripts can share it verbatim.
 */

export const CATALOG_VERSION = '2027-01-02.1'

export const BASE_CURRENCY = 'INR'

/** Minor-unit scale is fixed at 2 for every supported currency (paise/cents). */
export const CURRENCIES = Object.freeze({
  INR: Object.freeze({ code: 'INR', symbol: '₹', minorScale: 2, locale: 'en-IN', region: 'IN', status: 'proposed-launch' }),
  USD: Object.freeze({ code: 'USD', symbol: '$', minorScale: 2, locale: 'en-US', region: 'US', status: 'planned' }),
  EUR: Object.freeze({ code: 'EUR', symbol: '€', minorScale: 2, locale: 'de-DE', region: 'EU', status: 'planned' }),
})

export const INTERVALS = Object.freeze(['month', 'year'])

/** Months of a 12-month prepay that are not billed (annual scaffolding only). */
export const ANNUAL_FREE_MONTHS = 2

export const PLAN_IDS = Object.freeze(['free', 'byok', 'student', 'pro'])

/** Stored/legacy plan strings that must keep resolving after the catalog split. */
export const LEGACY_PLAN_ALIASES = Object.freeze({ max: 'pro', basic: 'byok' })

/**
 * Reference provider costs in INR minor units per billable unit. These are
 * *reference* prices for allowance derivation and are replaced by measured
 * provider invoices before any real spending decision; they are deliberately
 * conservative (rounded up) rather than optimistic.
 */
export const REFERENCE_COSTS = Object.freeze({
  managedLlmUnitMinor: 9,          // ₹0.09 per metering unit (multi-stage reservations count more)
  managedSttMinuteMinor: 34,       // ₹0.34 per managed streaming minute
  managedTtsMinuteMinor: 12,       // ₹0.12 per managed TTS minute (not included at launch: 0 minutes)
  storageGbMonthMinor: 1200,       // ₹12 per GB-month
  hostingPerActiveUserMinor: 900,  // ₹9 amortised Railway/Mongo allowance per active user
  supportPerUserMinor: 2000,       // ₹20 human support overhead per paying user
  paymentFeePercent: 2.0,          // domestic card/UPI headline rate
  paymentFeeGstPercent: 18,        // GST charged on the payment fee itself
  internationalFeePercent: 3.0,
})

/**
 * Entitlement matrix. `enforced` records how a gate is actually applied today —
 * claiming server enforcement that does not exist would be a false statement:
 *   server  — metering, auth, or route-level checks reject the request
 *   client  — UI visibility only; treat as advisory, not a security boundary
 *   none    — catalog/documentation intent only, nothing wired yet
 */
export const FEATURES = Object.freeze({
  solo: { label: 'Solo practice with graded feedback', status: 'released', enforced: 'server', plans: { free: true, byok: true, student: true, pro: true } },
  archRehearsal: { label: 'HLD/LLD design rehearsal and ARCH evidence', status: 'released', enforced: 'server', plans: { free: true, byok: true, student: true, pro: true } },
  interviewKits: { label: 'Interview kits from résumé and job description', status: 'released', enforced: 'server', plans: { free: true, byok: true, student: true, pro: true } },
  resumeStudio: { label: 'Resume Studio and career materials', status: 'released', enforced: 'server', plans: { free: true, byok: true, student: true, pro: true } },
  jobs: { label: 'Job discovery, saved jobs and referrals', status: 'released', enforced: 'server', plans: { free: true, byok: true, student: true, pro: true } },
  sessionHistory: { label: 'Session history, review, export and deletion', status: 'released', enforced: 'server', plans: { free: true, byok: true, student: true, pro: true } },
  exports: { label: 'Report and transcript export', status: 'released', enforced: 'client', plans: { free: true, byok: true, student: true, pro: true } },
  referrals: { label: 'Referral codes and credit ledger', status: 'released', enforced: 'server', plans: { free: true, byok: true, student: true, pro: true } },
  managedAi: { label: 'MockMate-managed AI and voice (bounded monthly allowance)', status: 'released', enforced: 'server', plans: { free: true, byok: false, student: true, pro: true } },
  byok: { label: 'Bring your own provider keys (local, unmetered)', status: 'released', enforced: 'server', plans: { free: true, byok: true, student: true, pro: true } },
  liveAssist: { label: 'Live assistance where explicitly permitted and disclosed', status: 'released', enforced: 'client', plans: { free: true, byok: true, student: true, pro: true } },
  duoRoom: { label: 'Duo/Room practice with a second participant', status: 'released', enforced: 'client', plans: { free: false, byok: true, student: true, pro: true } },
  connectors: { label: 'Desktop document connectors with source approval', status: 'released', enforced: 'client', plans: { free: false, byok: true, student: true, pro: true } },
  mobile: { label: 'Android/iOS practice and history', status: 'released', enforced: 'client', plans: { free: true, byok: true, student: true, pro: true } },
  phoneCompanion: { label: 'Phone companion to a desktop Live session', status: 'released', enforced: 'client', plans: { free: false, byok: false, student: true, pro: true } },
  advancedWorkflows: { label: 'Advanced professional workflows', status: 'experimental', enforced: 'client', plans: { free: false, byok: false, student: false, pro: true } },
  prioritySupport: { label: 'Priority human support', status: 'experimental', enforced: 'none', plans: { free: false, byok: false, student: false, pro: true } },
  institutionalDashboards: { label: 'Cohort dashboards and institutional reporting', status: 'released', enforced: 'none', plans: { free: false, byok: false, student: false, pro: false } },
  recording: { label: 'Session recording and replay', status: 'unreleased', enforced: 'none', plans: { free: false, byok: false, student: false, pro: false } },
})

/**
 * Plan definitions. `allowances` mirrors the metering contract in
 * backend/src/plans.js: llmCalls and sttSeconds are per calendar month.
 */
export const PLANS = Object.freeze({
  free: Object.freeze({
    id: 'free',
    label: 'Free',
    status: 'released',
    purchasable: false,
    managed: false,
    summary: 'Local BYOK practice, kits, history and referrals with a small managed trial allowance.',
    prices: { INR: Object.freeze({ month: 0, year: 0 }), USD: Object.freeze({ month: 0, year: 0 }), EUR: Object.freeze({ month: 0, year: 0 }) },
    allowances: Object.freeze({ llmCalls: 40, sttSeconds: 1800, maxInputChars: 80000 }),
    limits: Object.freeze({ ttsMinutes: 0, storageGb: 0.2 }),
    trial: Object.freeze({ days: 7, llmCalls: 40, sttSeconds: 1800, requiresCard: false }),
  }),
  byok: Object.freeze({
    id: 'byok',
    label: 'BYOK',
    status: 'proposed-launch',
    purchasable: true,
    managed: false,
    summary: 'Paid platform access with your own supported API keys. No managed AI or voice charges from MockMate.',
    prices: {
      INR: Object.freeze({ month: 20000, year: 200000 }),
      USD: Object.freeze({ month: 400, year: 4000 }),
      EUR: Object.freeze({ month: 400, year: 4000 }),
    },
    // BYOK users pay their provider directly, so managed consumption is zero by
    // design (docs/PUBLIC_CORE_COMMERCIAL_BOUNDARY.md). Input size is bounded by
    // the provider context window, not by a managed allowance.
    allowances: Object.freeze({ llmCalls: 0, sttSeconds: 0, maxInputChars: 200000 }),
    limits: Object.freeze({ ttsMinutes: 0, storageGb: 1 }),
    trial: Object.freeze({ days: 7, llmCalls: 0, sttSeconds: 0, requiresCard: false }),
  }),
  student: Object.freeze({
    id: 'student',
    label: 'Student',
    status: 'proposed-launch',
    purchasable: true,
    managed: true,
    summary: 'Managed AI and voice with a bounded monthly allowance for active interview preparation.',
    prices: {
      INR: Object.freeze({ month: 100000, year: 1000000 }),
      USD: Object.freeze({ month: 1200, year: 12000 }),
      EUR: Object.freeze({ month: 1100, year: 11000 }),
    },
    allowances: Object.freeze({ llmCalls: 700, sttSeconds: 18000, maxInputChars: 200000 }),
    limits: Object.freeze({ ttsMinutes: 0, storageGb: 2 }),
    trial: Object.freeze({ days: 7, llmCalls: 60, sttSeconds: 1800, requiresCard: false }),
  }),
  pro: Object.freeze({
    id: 'pro',
    label: 'Pro',
    status: 'proposed-launch',
    purchasable: true,
    managed: true,
    summary: 'Higher managed allowances plus advanced professional workflows.',
    prices: {
      INR: Object.freeze({ month: 200000, year: 2000000 }),
      USD: Object.freeze({ month: 2200, year: 22000 }),
      EUR: Object.freeze({ month: 2000, year: 20000 }),
    },
    allowances: Object.freeze({ llmCalls: 2000, sttSeconds: 54000, maxInputChars: 320000 }),
    limits: Object.freeze({ ttsMinutes: 0, storageGb: 5 }),
    trial: Object.freeze({ days: 7, llmCalls: 120, sttSeconds: 3600, requiresCard: false }),
  }),
})

/** Institutional seats are quoted, never auto-charged. */
export const INSTITUTIONAL = Object.freeze({
  id: 'institutional',
  label: 'Institutional',
  quoteOnly: true,
  minimumSeats: 10,
  status: 'proposed-launch',
  summary: 'Cohort onboarding, tenant isolation, reporting and erasure handled under a signed pilot agreement.',
})

/**
 * Public MIT skills are permanent free assets. Recorded here so no entitlement
 * change can quietly start charging for them.
 */
export const PUBLIC_FREE_ASSETS = Object.freeze({
  mitSkills: Object.freeze({ count: 9, licence: 'MIT', priceMinor: 0, gated: false }),
  guidedDemo: Object.freeze({ priceMinor: 0, gated: false }),
})

/** Guardrail caps so a runaway allowance change cannot silently burn margin. */
export const MARGIN_GUARDRAILS = Object.freeze({
  maxReferenceCostRatio: 0.35,  // reference provider cost / gross revenue, per paid plan
  minMonthlyMarginMinor: 0,     // never publish a negative-margin plan
  spendingCapMinorPerUserMonth: Object.freeze({ byok: 0, student: 25000, pro: 90000 }),
})

export class CatalogError extends Error {
  constructor(message, code = 'CATALOG_INVALID') {
    super(message)
    this.name = 'CatalogError'
    this.code = code
  }
}

export function normalizePlanId(planId) {
  const raw = String(planId || '').trim().toLowerCase()
  if (!raw) return 'free'
  const mapped = LEGACY_PLAN_ALIASES[raw] || raw
  return PLANS[mapped] ? mapped : null
}

export function planFor(planId) {
  const id = normalizePlanId(planId)
  if (!id) throw new CatalogError(`Unknown plan: ${planId}`, 'PLAN_UNKNOWN')
  return PLANS[id]
}

/**
 * Display label for a *stored* plan value. Unlike `planFor` this never throws:
 * an unrecognised or missing value labels as Free, which is the same fail-closed
 * tier the server meters against. Legacy aliases resolve to their successor, so
 * a stored `max` reads as Pro and a stored `basic` reads as BYOK.
 *
 * Desktop (src/Account.jsx, src/Dashboard.jsx), the website and the generated
 * pricing surfaces all use this instead of re-deriving labels per runtime.
 */
export function planLabelFor(planId) {
  return PLANS[normalizePlanId(planId) || 'free'].label
}

/** True only for a plan the customer pays for; unknown values are free. */
export function isPaidPlan(planId) {
  return (normalizePlanId(planId) || 'free') !== 'free'
}

/** Grouped integer (e.g. 2000 → "2,000") for allowance copy. */
export function formatCount(value) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new CatalogError(`Count must be a non-negative safe integer, received ${value}`, 'COUNT_INVALID')
  }
  return new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(value)
}

/**
 * Money formatting from minor units (paise/cents) using the currency's own
 * locale. Sub-unit digits appear only when the amount actually has them, so a
 * published price renders "₹1,000", never "₹1,000.00" or "₹NaN".
 */
export function formatAmountMinor(amountMinor, currency = BASE_CURRENCY) {
  const code = normalizeCurrency(currency)
  if (!Number.isSafeInteger(amountMinor) || amountMinor < 0) {
    throw new CatalogError(`Amount must be a non-negative integer in minor units, received ${amountMinor}`, 'AMOUNT_INVALID')
  }
  const { symbol, locale, minorScale } = CURRENCIES[code]
  const scale = 10 ** minorScale
  // Whole-unit amounts render without trailing zeros (₹1,000, not ₹1,000.00);
  // a real sub-unit price keeps both digits (₹10.50), so no price is rounded
  // into a different number than the catalog holds.
  const digits = amountMinor % scale === 0 ? 0 : minorScale
  const formatted = new Intl.NumberFormat(locale, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(amountMinor / scale)
  return `${symbol}${formatted}`
}

export function normalizeCurrency(currency) {
  const code = String(currency || BASE_CURRENCY).trim().toUpperCase()
  if (!CURRENCIES[code]) throw new CatalogError(`Unsupported currency: ${currency}`, 'CURRENCY_UNSUPPORTED')
  return code
}

export function normalizeInterval(interval) {
  const value = String(interval || 'month').trim().toLowerCase()
  if (!INTERVALS.includes(value)) throw new CatalogError(`Unsupported interval: ${interval}`, 'INTERVAL_UNSUPPORTED')
  return value
}

/**
 * Server-owned price. Never accepts an amount from a client; a caller resolves
 * the amount here and then looks up the matching provider price ID.
 */
export function priceFor({ planId, currency = BASE_CURRENCY, interval = 'month' } = {}) {
  const plan = planFor(planId)
  const code = normalizeCurrency(currency)
  const period = normalizeInterval(interval)
  const table = plan.prices[code]
  if (!table) throw new CatalogError(`${plan.id} has no ${code} price`, 'PRICE_MISSING')
  const amountMinor = table[period]
  if (!Number.isSafeInteger(amountMinor) || amountMinor < 0) {
    throw new CatalogError(`${plan.id}/${code}/${period} price is invalid`, 'PRICE_INVALID')
  }
  return Object.freeze({
    planId: plan.id,
    currency: code,
    interval: period,
    amountMinor,
    purchasable: plan.purchasable && amountMinor > 0,
    status: plan.status,
    // Monthly equivalent for annual plans, so UI and receipts never invent it.
    monthlyEquivalentMinor: period === 'year' ? Math.round(amountMinor / 12) : amountMinor,
    freeMonthsAnnual: period === 'year' ? ANNUAL_FREE_MONTHS : 0,
  })
}

/** Pure promotion arithmetic; codes themselves are validated server-side. */
export function priceAfterDiscount(price, { percentOff = 0, amountOffMinor = 0 } = {}) {
  if (!price) throw new CatalogError('A price is required', 'PRICE_MISSING')
  const percent = Number(percentOff)
  const amountOff = Number(amountOffMinor)
  if (!Number.isFinite(percent) || percent < 0 || percent > 100) throw new CatalogError('percentOff must be 0–100', 'PROMOTION_INVALID')
  if (!Number.isSafeInteger(amountOff) || amountOff < 0) throw new CatalogError('amountOffMinor must be a non-negative integer', 'PROMOTION_INVALID')
  const afterPercent = Math.round(price.amountMinor * (1 - percent / 100))
  const finalMinor = Math.max(0, afterPercent - amountOff)
  return Object.freeze({ ...price, amountMinor: finalMinor, discountPercent: percent, discountAmountMinor: price.amountMinor - finalMinor })
}

/** Boolean entitlements for a plan; unreleased features are always false. */
export function entitlementsFor(planId) {
  const id = normalizePlanId(planId) || 'free'
  const result = {}
  for (const [feature, definition] of Object.entries(FEATURES)) {
    result[feature] = definition.plans[id] === true && definition.status !== 'unreleased'
  }
  return Object.freeze(result)
}

/** Full detail for support/debugging: status and enforcement per feature. */
export function entitlementDetailFor(planId) {
  const id = normalizePlanId(planId) || 'free'
  const result = {}
  for (const [feature, definition] of Object.entries(FEATURES)) {
    result[feature] = {
      entitled: definition.plans[id] === true && definition.status !== 'unreleased',
      status: definition.status,
      enforced: definition.enforced,
      label: definition.label,
    }
  }
  return Object.freeze(result)
}

export function planAllows(planId, feature) {
  const entitlements = entitlementsFor(planId)
  return entitlements[feature] === true
}

/** Reference provider cost of exhausting a plan's allowance, in INR minor units. */
export function referenceCostFor(planId) {
  const plan = planFor(planId)
  const { llmCalls, sttSeconds } = plan.allowances
  const llm = llmCalls * REFERENCE_COSTS.managedLlmUnitMinor
  const sttMinutes = Math.ceil(sttSeconds / 60)
  const stt = sttMinutes * REFERENCE_COSTS.managedSttMinuteMinor
  const tts = (plan.limits.ttsMinutes || 0) * REFERENCE_COSTS.managedTtsMinuteMinor
  const storage = Math.ceil((plan.limits.storageGb || 0) * REFERENCE_COSTS.storageGbMonthMinor)
  const cogsMinor = llm + stt + tts + storage
  const revenueMinor = plan.prices[BASE_CURRENCY].month
  const paymentFeeMinor = Math.round(revenueMinor * (REFERENCE_COSTS.paymentFeePercent * (1 + REFERENCE_COSTS.paymentFeeGstPercent / 100) / 100))
  return Object.freeze({
    planId: plan.id, revenueMinor, llmMinor: llm, sttMinor: stt, ttsMinor: tts, storageMinor: storage,
    hostingMinor: REFERENCE_COSTS.hostingPerActiveUserMinor, supportMinor: REFERENCE_COSTS.supportPerUserMinor,
    paymentFeeMinor,
    cogsMinor: cogsMinor + REFERENCE_COSTS.hostingPerActiveUserMinor + REFERENCE_COSTS.supportPerUserMinor,
    contributionMinor: revenueMinor - (cogsMinor + REFERENCE_COSTS.hostingPerActiveUserMinor + REFERENCE_COSTS.supportPerUserMinor + paymentFeeMinor),
  })
}

/** Structural validation of the catalog; throws on any inconsistency. */
export function validateCatalog(catalog = { plans: PLANS, features: FEATURES }) {
  const problems = []
  const paid = PLAN_IDS.filter(id => catalog.plans[id].purchasable)
  for (const id of PLAN_IDS) {
    const plan = catalog.plans[id]
    if (!plan) { problems.push(`missing plan ${id}`); continue }
    for (const currency of Object.keys(CURRENCIES)) {
      const table = plan.prices[currency]
      if (!table) { problems.push(`${id} missing ${currency} prices`); continue }
      for (const interval of INTERVALS) {
        const amount = table[interval]
        if (!Number.isSafeInteger(amount) || amount < 0) problems.push(`${id}/${currency}/${interval} amount invalid`)
      }
      if (table.year > 0 && table.year > table.month * 12) problems.push(`${id}/${currency} annual price exceeds 12× month`)
      if (table.month > 0 && table.year > 0 && table.year % table.month !== 0) problems.push(`${id}/${currency} annual price is not a whole number of months`)
    }
    for (const key of ['llmCalls', 'sttSeconds', 'maxInputChars']) {
      const value = plan.allowances[key]
      if (!Number.isSafeInteger(value) || value < 0) problems.push(`${id}.${key} allowance invalid`)
    }
    if (plan.managed === false && plan.allowances.llmCalls !== 0 && id === 'byok') {
      problems.push('byok must not include managed LLM allowances')
    }
  }
  // Monotonic ladder: each paid tier costs more and never allows less.
  const ladder = paid.map(id => catalog.plans[id])
  for (let i = 1; i < ladder.length; i += 1) {
    const previous = ladder[i - 1]; const current = ladder[i]
    if (current.prices.INR.month <= previous.prices.INR.month) problems.push(`INR ladder not increasing at ${previous.id}→${current.id}`)
    if (current.allowances.llmCalls < previous.allowances.llmCalls) problems.push(`LLM allowance regresses at ${current.id}`)
    if (current.allowances.sttSeconds < previous.allowances.sttSeconds) problems.push(`STT allowance regresses at ${current.id}`)
  }
  for (const [feature, definition] of Object.entries(catalog.features)) {
    for (const id of PLAN_IDS) {
      if (typeof definition.plans[id] !== 'boolean') problems.push(`feature ${feature} has no boolean for ${id}`)
    }
    if (!['released', 'experimental', 'unreleased', 'externally_blocked'].includes(definition.status)) problems.push(`feature ${feature} has an unknown status`)
    if (!['server', 'client', 'none'].includes(definition.enforced)) problems.push(`feature ${feature} has an unknown enforcement`)
    if (definition.status === 'unreleased' && PLAN_IDS.some(id => definition.plans[id])) problems.push(`unreleased feature ${feature} is entitled to a plan`)
  }
  for (const id of paid) {
    const reference = referenceCostFor(id)
    const ratio = reference.revenueMinor ? reference.cogsMinor / reference.revenueMinor : 0
    if (ratio > MARGIN_GUARDRAILS.maxReferenceCostRatio) problems.push(`${id} reference cost ratio ${ratio.toFixed(3)} exceeds guardrail`)
    if (reference.contributionMinor < MARGIN_GUARDRAILS.minMonthlyMarginMinor) problems.push(`${id} contribution margin is negative at reference cost`)
  }
  if (PUBLIC_FREE_ASSETS.mitSkills.gated || PUBLIC_FREE_ASSETS.mitSkills.priceMinor !== 0) problems.push('public MIT skills must stay free and ungated')
  if (problems.length) throw new CatalogError(`Catalog validation failed: ${problems.join('; ')}`)
  return true
}

/** Client-safe projection: no env, no provider identifiers, no internal flags. */
export function publicCatalog({ currency = BASE_CURRENCY } = {}) {
  const code = normalizeCurrency(currency)
  return Object.freeze({
    version: CATALOG_VERSION,
    baseCurrency: BASE_CURRENCY,
    currency: code,
    currencies: Object.entries(CURRENCIES).map(([key, value]) => ({ ...value, selected: key === code })),
    intervals: [...INTERVALS],
    annualFreeMonths: ANNUAL_FREE_MONTHS,
    plans: PLAN_IDS.map(id => {
      const plan = PLANS[id]
      return {
        id: plan.id,
        label: plan.label,
        status: plan.status,
        summary: plan.summary,
        purchasable: plan.purchasable,
        managed: plan.managed,
        price: priceFor({ planId: id, currency: code, interval: 'month' }),
        annual: priceFor({ planId: id, currency: code, interval: 'year' }),
        allowances: { ...plan.allowances },
        limits: { ...plan.limits },
        trial: { ...plan.trial },
        entitlements: entitlementsFor(id),
      }
    }),
    institutional: { ...INSTITUTIONAL },
    publicAssets: { ...PUBLIC_FREE_ASSETS },
    disclosures: {
      managedCallsAreBounded: true,
      annualAvailable: false,
      checkoutEnabled: false,
      note: 'Proposed launch prices pending commercial validation. Managed allowances are bounded and never unlimited; BYOK provider costs are billed by the provider directly.',
    },
  })
}
