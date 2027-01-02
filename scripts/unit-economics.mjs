#!/usr/bin/env node
// Unit-economics calculator for the proposed launch plans.
//
// This is a calculator, not a forecast. It refuses to invent a number: provider
// unit costs come from an explicit pricing file (measured invoices) or from the
// catalog's *reference* costs, which are labelled as such in every output. There
// is no "the free tier will cover it" branch — fixed hosting is always billed.
//
// Usage:
//   node scripts/unit-economics.mjs
//   node scripts/unit-economics.mjs --customers 1,100,1000 --json
//   node scripts/unit-economics.mjs --pricing ./measured-pricing.json
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { PLANS, REFERENCE_COSTS, priceFor, referenceCostFor } from '../shared/commercial/catalog.js'

export const USAGE_PROFILES = Object.freeze({
  light: { label: 'Light', utilization: 0.2, description: 'Occasional practice; ~20% of the managed allowance used' },
  typical: { label: 'Typical', utilization: 0.5, description: 'Weekly practice; ~50% of the managed allowance used' },
  heavy: { label: 'Heavy', utilization: 1.0, description: 'Allowance fully consumed every month' },
})

export const DEFAULT_MIX = Object.freeze({ byok: 0.4, student: 0.4, pro: 0.2 })

export const DEFAULT_FIXED_COSTS_MINOR = Object.freeze({
  // Paid baseline, never a free tier: Railway service + managed Mongo + Vercel +
  // monitoring, in INR minor units per month.
  hostingFixedMinor: 400000,
  toolingFixedMinor: 150000,
})

export const REQUIRED_PRICING_KEYS = Object.freeze([
  'managedLlmUnitMinor', 'managedSttMinuteMinor', 'managedTtsMinuteMinor',
  'storageGbMonthMinor', 'hostingPerActiveUserMinor', 'supportPerUserMinor',
  'paymentFeePercent', 'paymentFeeGstPercent', 'refundRatePercent',
])

export class PricingError extends Error {
  constructor(message, { missing = [] } = {}) {
    super(message)
    this.name = 'PricingError'
    this.missing = missing
  }
}

/**
 * Merge a measured pricing file over the reference model. A partial file is a
 * hard error: silently mixing measured and reference costs produces a plausible
 * but meaningless margin.
 */
export function resolvePricing(overrides = null) {
  if (!overrides) {
    return { source: 'reference', costs: { ...REFERENCE_COSTS, refundRatePercent: 2 } }
  }
  const missing = REQUIRED_PRICING_KEYS.filter(key => !Number.isFinite(Number(overrides[key])))
  if (missing.length) {
    throw new PricingError(`Pricing file is missing or has non-numeric values for: ${missing.join(', ')}`, { missing })
  }
  const costs = {}
  for (const key of REQUIRED_PRICING_KEYS) costs[key] = Number(overrides[key])
  return { source: 'measured', costs }
}

function normalizeMix(mix = DEFAULT_MIX) {
  const entries = Object.entries(mix).filter(([planId]) => PLANS[planId])
  const total = entries.reduce((sum, [, share]) => sum + Number(share || 0), 0)
  if (!entries.length || total <= 0) throw new PricingError('Plan mix must reference known plans and sum above zero')
  return entries.map(([planId, share]) => [planId, Number(share) / total])
}

/** Provider cost for one customer of one plan at a given utilization. */
export function customerProviderCost(planId, { utilization = 1, costs = REFERENCE_COSTS } = {}) {
  const plan = PLANS[planId]
  if (!plan) throw new PricingError(`Unknown plan: ${planId}`)
  const ratio = Math.min(Math.max(Number(utilization), 0), 1)
  const llmMinutes = 0 // managed LLM is metered in units, not minutes
  const llmMinor = plan.allowances.llmCalls * ratio * costs.managedLlmUnitMinor
  const sttMinor = (plan.allowances.sttSeconds / 60) * ratio * costs.managedSttMinuteMinor
  const ttsMinor = (plan.limits.ttsMinutes || 0) * ratio * costs.managedTtsMinuteMinor
  const storageMinor = (plan.limits.storageGb || 0) * costs.storageGbMonthMinor
  return {
    llmMinor: Math.round(llmMinor),
    sttMinor: Math.round(sttMinor),
    ttsMinor: Math.round(ttsMinor),
    storageMinor: Math.round(storageMinor),
    llmMinutes,
    providerMinor: Math.round(llmMinor + sttMinor + ttsMinor + storageMinor),
  }
}

/** Full P&L for a given paying-customer count and usage assumption. */
export function buildUnitEconomics({
  customers = 100,
  profile = 'typical',
  mix = DEFAULT_MIX,
  costs = REFERENCE_COSTS,
  fixed = DEFAULT_FIXED_COSTS_MINOR,
  paymentProvider = 'domestic',
} = {}) {
  const usage = USAGE_PROFILES[profile]
  if (!usage) throw new PricingError(`Unknown usage profile: ${profile}`)
  if (!Number.isSafeInteger(Number(customers)) || Number(customers) < 1) throw new PricingError('customers must be a positive integer')
  const shares = normalizeMix(mix)
  const feePercent = paymentProvider === 'international'
    ? (costs.internationalFeePercent ?? costs.paymentFeePercent)
    : costs.paymentFeePercent
  const feeWithGstPercent = feePercent * (1 + (costs.paymentFeeGstPercent || 0) / 100)
  const refundRate = (costs.refundRatePercent || 0) / 100

  const perPlan = shares.map(([planId, share]) => {
    const count = Number(customers) * share
    const revenueMinor = priceFor({ planId }).amountMinor * count
    const provider = customerProviderCost(planId, { utilization: usage.utilization, costs })
    const providerTotal = provider.providerMinor * count
    const paymentFeeMinor = revenueMinor * feeWithGstPercent / 100
    const refundMinor = revenueMinor * refundRate
    const supportMinor = costs.supportPerUserMinor * count
    const hostingMinor = costs.hostingPerActiveUserMinor * count
    const contributionMinor = revenueMinor - providerTotal - paymentFeeMinor - refundMinor - supportMinor - hostingMinor
    return {
      planId, share, count, revenueMinor,
      llmMinor: provider.llmMinor * count, sttMinor: provider.sttMinor * count,
      ttsMinor: provider.ttsMinor * count, storageMinor: provider.storageMinor * count,
      providerMinor: providerTotal, paymentFeeMinor: Math.round(paymentFeeMinor),
      refundMinor: Math.round(refundMinor), supportMinor: Math.round(supportMinor),
      hostingMinor: Math.round(hostingMinor), contributionMinor: Math.round(contributionMinor),
      providerPerCustomerMinor: provider.providerMinor,
      arpuMinor: priceFor({ planId }).amountMinor,
    }
  })

  const totals = perPlan.reduce((sum, row) => ({
    revenueMinor: sum.revenueMinor + row.revenueMinor,
    providerMinor: sum.providerMinor + row.providerMinor,
    paymentFeeMinor: sum.paymentFeeMinor + row.paymentFeeMinor,
    refundMinor: sum.refundMinor + row.refundMinor,
    supportMinor: sum.supportMinor + row.supportMinor,
    hostingMinor: sum.hostingMinor + row.hostingMinor,
    contributionMinor: sum.contributionMinor + row.contributionMinor,
  }), { revenueMinor: 0, providerMinor: 0, paymentFeeMinor: 0, refundMinor: 0, supportMinor: 0, hostingMinor: 0, contributionMinor: 0 })

  const fixedMinor = fixed.hostingFixedMinor + fixed.toolingFixedMinor
  const netMinor = totals.contributionMinor - fixedMinor
  return {
    customers: Number(customers),
    profile,
    utilization: usage.utilization,
    paymentProvider,
    perPlan,
    totals: {
      ...totals,
      fixedMinor,
      netMinor: Math.round(netMinor),
      marginPercent: totals.revenueMinor ? Number((netMinor / totals.revenueMinor * 100).toFixed(2)) : null,
      costPerCustomerMinor: Math.round((totals.providerMinor + totals.supportMinor + totals.hostingMinor + totals.paymentFeeMinor) / Number(customers)),
    },
  }
}

export function buildMatrix({ customers = [1, 100, 1000], profiles = Object.keys(USAGE_PROFILES), mix, costs, fixed } = {}) {
  const rows = []
  for (const count of customers) {
    for (const profile of profiles) {
      rows.push(buildUnitEconomics({ customers: count, profile, mix, costs, fixed }))
    }
  }
  return rows
}

const inr = minor => `₹${(minor / 100).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`

export function formatMatrix(rows, pricingSource) {
  const lines = []
  lines.push(`MockMate unit economics — ${pricingSource === 'measured' ? 'MEASURED provider pricing' : 'REFERENCE provider costs (replace with invoices before spending)'}`)
  lines.push('Plan costs are computed from shared/commercial/catalog.js allowances; fixed baseline is always billed (no free-tier assumption).')
  lines.push('')
  const header = ['Customers', 'Profile', 'MRR', 'AI+STT+TTS', 'Fees', 'Support', 'Hosting', 'Fixed', 'Net', 'Margin']
  lines.push(header.join('\t'))
  for (const row of rows) {
    lines.push([
      String(row.customers), row.profile, inr(row.totals.revenueMinor),
      inr(row.totals.providerMinor), inr(row.totals.paymentFeeMinor + row.totals.refundMinor),
      inr(row.totals.supportMinor), inr(row.totals.hostingMinor), inr(row.totals.fixedMinor),
      inr(row.totals.netMinor), `${row.totals.marginPercent}%`,
    ].join('\t'))
  }
  lines.push('')
  lines.push('Per-plan reference cost of a fully consumed allowance:')
  for (const planId of ['byok', 'student', 'pro']) {
    const reference = referenceCostFor(planId)
    lines.push(`  ${PLANS[planId].label.padEnd(8)} ${inr(reference.revenueMinor)}/mo → reference COGS ${inr(reference.cogsMinor + reference.paymentFeeMinor)} (${(100 * (reference.cogsMinor + reference.paymentFeeMinor) / reference.revenueMinor).toFixed(1)}%), contribution ${inr(reference.contributionMinor)}`)
  }
  return lines.join('\n')
}

function parseArgs(argv) {
  const args = { customers: [1, 100, 1000], json: false, pricing: null, profile: null }
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i]
    if (flag === '--json') args.json = true
    else if (flag === '--pricing') args.pricing = argv[++i]
    else if (flag === '--profile') args.profile = argv[++i]
    else if (flag === '--customers') {
      args.customers = String(argv[++i] || '').split(',').map(value => Number(value.trim())).filter(value => Number.isSafeInteger(value) && value > 0)
      if (!args.customers.length) throw new PricingError('--customers needs at least one positive integer')
    } else if (flag === '--help' || flag === '-h') {
      args.help = true
    } else if (flag.startsWith('--')) {
      throw new PricingError(`Unknown flag: ${flag}`)
    }
  }
  return args
}

function main() {
  try {
    const args = parseArgs(process.argv.slice(2))
    if (args.help) {
      console.log('Usage: node scripts/unit-economics.mjs [--customers 1,100,1000] [--profile light|typical|heavy] [--pricing file.json] [--json]')
      return 0
    }
    const overrides = args.pricing ? JSON.parse(readFileSync(args.pricing, 'utf8')) : null
    const { source, costs } = resolvePricing(overrides)
    const profiles = args.profile ? [args.profile] : Object.keys(USAGE_PROFILES)
    const rows = buildMatrix({ customers: args.customers, profiles, costs })
    if (args.json) console.log(JSON.stringify({ pricingSource: source, rows }, null, 2))
    else console.log(formatMatrix(rows, source))
    return 0
  } catch (error) {
    console.error(`[unit-economics] ${error.message}`)
    return error instanceof PricingError ? 2 : 1
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exit(main())
