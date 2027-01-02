// Generates the commercial surfaces that quote prices and allowances from the
// single catalog in `shared/commercial/catalog.js`.
//
// Why this exists: a launch price used to be typed by hand in the pricing page,
// the commercial pricing document and the entitlement matrix. `ENTITLEMENTS.md`
// is already asserted against the catalog by
// `shared/commercial/entitlementsDoc.test.js`; the website and
// `docs/COMMERCIAL_PRICING.md` were not, so a price change needed three edits and
// a silent drift was possible between them.
//
// Scope: the *numbers and labels* are generated. The surrounding prose,
// disclaimers and "not on sale" framing stay hand-written, because they are
// approved commercial copy, not derived values. Re-running is idempotent.
import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'
import { applyGeneratedBlock, applyInlineFact } from './generated-blocks.mjs'
import {
  BASE_CURRENCY, FEATURES, PLAN_IDS, PLANS, formatAmountMinor, formatCount, publicCatalog,
} from '../shared/commercial/catalog.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
export const REPO_ROOT = path.join(HERE, '..')

/**
 * Badge and card styling derived from plan status, never typed per plan. Status
 * strings are catalog vocabulary, so they are mapped explicitly: an unmapped
 * status must fail the build rather than print "EXTERNALLY BLOCKED · NOT ON SALE"
 * on a public price card.
 */
const STATUS_BADGES = Object.freeze({
  released: 'AVAILABLE',
  'proposed-launch': 'PROPOSED · NOT ON SALE',
  planned: 'PLANNED · NOT ON SALE',
})

function badgeFor(plan) {
  const status = STATUS_BADGES[plan.status]
  if (!status) throw new Error(`no price-card badge for plan status "${plan.status}"`)
  if (!plan.purchasable) return { className: 'card live', label: `FREE · ${status}` }
  return { className: 'card', label: status }
}

function voiceMinutes(plan) {
  const seconds = plan.allowances?.sttSeconds || 0
  if (!seconds) return 'none'
  return `${formatCount(Math.round(seconds / 60))} min`
}

function unitsText(plan) {
  const units = plan.allowances?.llmCalls || 0
  return units ? formatCount(units) : '0 (own keys)'
}

/** Card prose. Numbers come from the catalog; the wording is approved copy. */
const CARD_COPY = Object.freeze({
  free: plan => `Nine standalone MIT skills and the guided demo, plus local BYOK practice with kits, Resume Studio, jobs, history and referrals. Includes a small managed trial allowance (${formatCount(plan.allowances.llmCalls)} AI units, ${formatCount(Math.round(plan.allowances.sttSeconds / 60))} minutes of managed voice per month).`,
  byok: () => 'Platform access with <b>your own</b> supported API keys. MockMate charges no managed AI or voice fee — your provider bills you directly for what you use. Includes connectors and Duo/Room. No managed allowance by design.',
  student: plan => `Managed AI and voice with a bounded monthly allowance: <b>${formatCount(plan.allowances.llmCalls)} AI units and ${formatCount(Math.round(plan.allowances.sttSeconds / 60))} minutes</b> of managed transcription, plus connectors, Duo/Room and the phone companion. Resets monthly; unused allowance does not roll over.`,
  pro: plan => `Higher managed allowances — <b>${formatCount(plan.allowances.llmCalls)} AI units and ${formatCount(Math.round(plan.allowances.sttSeconds / 60))} minutes</b> of managed transcription — plus advanced professional workflows. Same bounded model: no plan is unlimited.`,
})

const CARD_LINKS = Object.freeze({
  free: '<a href="/skills.html">Install a skill →</a> <a href="/demo.html">Try the demo →</a>',
  byok: '<a href="https://github.com/vsv2014/MockMate/blob/main/docs/ENTITLEMENTS.md">What is included →</a>',
  student: '<a href="https://github.com/vsv2014/MockMate/blob/main/docs/ENTITLEMENTS.md">Allowance details →</a>',
  pro: '<a href="https://github.com/vsv2014/MockMate/blob/main/docs/ENTITLEMENTS.md">Compare plans →</a>',
})

/** Beyond these the page needs a reviewed copy change, not a silent template. */
export function assertRenderable(catalog) {
  for (const plan of catalog.plans) {
    if (!CARD_COPY[plan.id]) throw new Error(`pricing page has no copy for plan "${plan.id}"`)
    if (!Number.isSafeInteger(plan.price?.amountMinor)) throw new Error(`plan "${plan.id}" has no monthly price`)
  }
  return true
}

export function renderPlanCard(plan) {
  const { className, label } = badgeFor(plan)
  const priceLine = plan.purchasable
    ? `${formatAmountMinor(plan.price.amountMinor, plan.price.currency)} <small>/month</small>`
    : `${formatAmountMinor(plan.price.amountMinor, plan.price.currency)} <small>· no card, no account for skills</small>`
  return `<div class="${className}"><span class="badge${plan.purchasable ? ' hyp' : ''}">${label}</span><h2>${plan.label}</h2><div class="price">${priceLine}</div><p>${CARD_COPY[plan.id](plan)}</p>${CARD_LINKS[plan.id]}</div>`
}

/** The `GENERATED: pricing-plans` block body for public/pricing.html. */
export function renderPlanGrid(catalog = publicCatalog({ currency: 'INR' })) {
  assertRenderable(catalog)
  return catalog.plans.map(renderPlanCard).join('\n')
}

/** The `<meta name="description">` element, whose quoted prices come from the catalog. */
export function renderPricingMeta(catalog = publicCatalog({ currency: 'INR' })) {
  assertRenderable(catalog)
  const quoted = catalog.plans
    .filter(plan => plan.purchasable)
    .map(plan => `${formatAmountMinor(plan.price.amountMinor, plan.price.currency)} ${plan.label}`)
  const listed = quoted.length > 1 ? `${quoted.slice(0, -1).join(', ')} and ${quoted[quoted.length - 1]}` : quoted.join('')
  const description = `MockMate pricing: free skills and demo, plus proposed India-first plans at ${listed} with bounded managed allowances. Checkout is not enabled.`
  return `<meta name="description" content="${description}" />`
}

/** The plan table rows for docs/COMMERCIAL_PRICING.md. */
export function renderCommercialPricingRows(catalog = publicCatalog({ currency: 'INR' })) {
  assertRenderable(catalog)
  const purposes = {
    free: 'Local BYOK practice, kits, history, referrals, small managed trial',
    byok: 'Paid platform access; the customer pays the provider directly',
    student: 'Managed AI + voice for active interview preparation',
    pro: 'Higher allowances plus advanced professional workflows',
  }
  return catalog.plans.map(plan => {
    const purpose = purposes[plan.id]
    if (!purpose) throw new Error(`no pricing-table purpose for plan "${plan.id}"`)
    return `| ${plan.label} | ${formatAmountMinor(plan.price.amountMinor, plan.price.currency)} | ${unitsText(plan)} | ${voiceMinutes(plan)} | ${purpose} |`
  }).join('\n')
}

const yesNo = value => (value ? '✓' : '—')

/** The `GENERATED: entitlement-matrix` block body for docs/ENTITLEMENTS.md. */
export function renderEntitlementsMatrix() {
  return Object.entries(FEATURES)
    .map(([feature, definition]) => {
      const flags = PLAN_IDS.map(planId => yesNo(definition.plans[planId] === true))
      return `| ${feature} | ${flags.join(' | ')} | ${definition.enforced} | ${definition.status} |`
    })
    .join('\n')
}

function inputCap(maxInputChars) {
  if (!Number.isSafeInteger(maxInputChars) || maxInputChars <= 0) return '—'
  return `${Math.round(maxInputChars / 1000)}k chars`
}

/** The `GENERATED: entitlement-summary` block body for docs/ENTITLEMENTS.md. */
export function renderEntitlementsSummary() {
  return PLAN_IDS.map(planId => {
    const plan = PLANS[planId]
    const price = formatAmountMinor(plan.prices[BASE_CURRENCY].month, BASE_CURRENCY)
    const units = plan.allowances.llmCalls ? formatCount(plan.allowances.llmCalls) : '0 (own keys)'
    const voice = plan.allowances.sttSeconds ? `${formatCount(Math.round(plan.allowances.sttSeconds / 60))} min` : 'none'
    // The free tier's own allowance is the trial; a paid plan's trial is a
    // separate no-card window that is configured but not activated.
    const trial = plan.purchasable
      ? `${plan.trial.days} days${plan.trial.requiresCard ? ', card required' : ', no card'}`
      : '—'
    return `| ${plan.label} | ${price} | ${units} | ${voice} | ${inputCap(plan.allowances.maxInputChars)} | ${trial} |`
  }).join('\n')
}

/**
 * Surfaces this generator owns. `blocks` are `<!-- BEGIN GENERATED: name -->`
 * regions, `inlines` are single `<!-- generated:name -->` facts.
 */
export const SURFACES = Object.freeze([
  Object.freeze({
    path: 'public/pricing.html',
    blocks: { 'pricing-plans': renderPlanGrid, 'pricing-meta': renderPricingMeta },
    inlines: {},
  }),
  Object.freeze({
    path: 'docs/COMMERCIAL_PRICING.md',
    blocks: { 'commercial-pricing-plans': renderCommercialPricingRows },
    inlines: {},
  }),
  Object.freeze({
    path: 'docs/ENTITLEMENTS.md',
    blocks: {
      'entitlement-matrix': renderEntitlementsMatrix,
      'entitlement-summary': renderEntitlementsSummary,
    },
    inlines: {},
  }),
])

/** Pure transform: returns the regenerated file content for one surface. */
export function buildSurface(file, source, catalog = publicCatalog({ currency: 'INR' })) {
  const eol = String(source).includes('\r\n') ? '\r\n' : '\n'
  let updated = String(source).replace(/\r\n/g, '\n')
  for (const [name, render] of Object.entries(file.blocks || {})) {
    updated = applyGeneratedBlock(updated, name, render(catalog))
  }
  for (const [name, render] of Object.entries(file.inlines || {})) {
    updated = applyInlineFact(updated, name, render(catalog))
  }
  return eol === '\r\n' ? updated.replace(/\n/g, '\r\n') : updated
}

/** Returns `[{ path, before, after }]` for every owned surface. */
export async function plan({ root = REPO_ROOT, catalog } = {}) {
  const results = []
  for (const surface of SURFACES) {
    const file = path.join(root, surface.path)
    const before = await readFile(file, 'utf8')
    results.push({ path: surface.path, before, after: buildSurface(surface, before, catalog) })
  }
  return results
}

export function drift(results) {
  return results.filter(result => result.before !== result.after).map(result => result.path)
}

async function main() {
  const check = process.argv.includes('--check')
  const results = await plan()
  const changed = drift(results)
  if (check) {
    if (!changed.length) {
      console.log(`Pricing surfaces in sync with shared/commercial/catalog.js (${results.length} files).`)
      return 0
    }
    console.error('Pricing surfaces are out of date with the catalog:')
    for (const file of changed) console.error(`  - ${file}`)
    console.error('Run `npm run pricing:write` and commit the generated result.')
    return 1
  }
  for (const result of results) {
    if (result.before !== result.after) await writeFile(path.join(REPO_ROOT, result.path), result.after)
  }
  console.log(changed.length ? `Updated ${changed.join(', ')}` : 'Pricing surfaces already in sync.')
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main()
}
