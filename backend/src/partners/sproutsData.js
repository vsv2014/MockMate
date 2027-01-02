// Public docs: https://dashboard.sproutsdata.ai/openapi.json and
// https://dashboard.sproutsdata.ai/docs/guides/search
// Billing docs: https://dashboard.sproutsdata.ai/docs/agents/guides/billing
// No raw search records, supplier IDs, balance, cursor or provider metadata
// may escape this module. The live workspace key belongs only on the server.
import { parseSproutsUsd, SPROUTS_JOB_LIMIT } from '../../../shared/sproutsDataContract.js'
import { permit, requestJSON } from './vendorRequest.js'
import { logEvent } from '../../../api/_lib/traceContext.js'

const SPROUTS = 'https://api.sproutsdata.ai'
const object = v => !!v && typeof v === 'object' && !Array.isArray(v)

async function sproutsPost(path, payload, options) {
  permit(options)
  return requestJSON(SPROUTS + path, {
    method: 'POST', headers: { 'X-API-Key': options.apiKey, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  }, options)
}

function vendorCost(data, requireUsd = false) {
  const meta = data?.meta
  const creditsCharged = meta?.credits_charged
  const hasCredits = typeof creditsCharged === 'number' && Number.isFinite(creditsCharged) && creditsCharged >= 0
  const usd = parseSproutsUsd(meta?.charged_usd)
  if ((requireUsd && usd === null) || (!hasCredits && usd === null))
    throw new Error('Vendor did not report a valid cost; stop further requests.')
  return {
    creditsCharged: hasCredits ? creditsCharged : null,
    chargedUsd: usd !== null ? meta.charged_usd : null,
  }
}

function searchSummary(data, category, { strict = false } = {}) {
  const cost = vendorCost(data, strict)
  if (!Array.isArray(data?.results) || data.results.length > SPROUTS_JOB_LIMIT
    || data.results.some(row => !object(row) || row.category !== category || typeof row.id !== 'string' || !row.id.trim())
    || (strict && typeof data.has_more !== 'boolean'))
    throw new Error('Unexpected provider result shape.')
  const ids = new Set(data.results.map(row => row.id))
  return { category, resultCount: ids.size, hasMore: data.has_more === true, ...cost }
}

// Operator-only backwards-compatible contract probe. Current USD-only
// responses are supported; no requester gets raw records or guessed fields.
export async function probeSproutsSearch({ category, publicQuery }, options) {
  if (!['company', 'job_opening'].includes(category) || typeof publicQuery !== 'string' || !publicQuery.trim() || publicQuery.length > 200)
    throw new Error('A bounded public company or job query is required.')
  return searchSummary(await sproutsPost('/v1/search', {
    category, query: publicQuery, mode: 'fast', limit: SPROUTS_JOB_LIMIT, fields: ['id'],
  }, options), category)
}

export async function probeSproutsCompanyLookup({ publicDomain }, options) {
  if (typeof publicDomain !== 'string' || !/^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/i.test(publicDomain))
    throw new Error('A public company domain is required.')
  const data = await sproutsPost('/v1/entities/companies', { by: 'domain', ids: [publicDomain] }, options)
  const found = data?.results?.[0]
  if (!Array.isArray(data?.results) || data.results.length !== 1 || found?.id !== publicDomain || typeof found.found !== 'boolean')
    throw new Error('Unexpected provider lookup shape.')
  return { found: found.found, ...vendorCost(data) }
}

export async function quoteSproutsJobSearch(options) {
  const quote = await sproutsPost('/v1/credits/quote', {
    operation: 'search', rows: SPROUTS_JOB_LIMIT, start: 0,
  }, options)
  const units = parseSproutsUsd(quote?.usd)
  // A quote holds nothing; it is not a spend reservation. The service must
  // reserve durably after this, and reconcile an uncertain paid attempt.
  if (quote?.operation !== 'search' || quote?.basis !== 'page' || units === null || quote.covered !== true)
    throw new Error('Provider quote or balance is unavailable.')
  return units
}

// Only caller-approved public role. Explicit title filter, no personal
// profile, company/contact enrichment, location inference, paging or retry.
export async function searchSproutsJobs(publicRole, options) {
  const data = await sproutsPost('/v1/search', {
    category: 'job_opening', mode: 'fast', lock_filters: true,
    filters: { title: { include: [publicRole] } }, limit: SPROUTS_JOB_LIMIT, fields: ['id'],
  }, options)
  // Read known actual cost even when the payload is malformed, but don't
  // trust a malformed row or expose anything beyond aggregate coverage.
  const units = parseSproutsUsd(vendorCost(data, true).chargedUsd)
  let summary
  try {
    const { resultCount, hasMore } = searchSummary(data, 'job_opening', { strict: true })
    summary = { provider: 'sproutsdata', resultCount, hasMore }
  } catch (error) { logEvent('warn', 'sprouts-data', 'malformed_summary', { message: String(error?.message || error).slice(0, 200) }); summary = null }
  return { units, summary }
}
