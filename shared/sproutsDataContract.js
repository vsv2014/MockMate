// Runtime-neutral, deliberately aggregate-only SproutsData Jobs pilot contract.
// SearchHit's supplier-specific fields are not defined by the public OpenAPI
// schema. Never turn those fields into job cards or return IDs/records.
export const SPROUTS_JOB_LIMIT = 5
export const SPROUTS_JOB_PILOT_PATH = '/api/partners/sproutsdata/jobs'

// Vendor billing reports exact USD decimal strings with up to five decimal
// places. Keep integer 1/100,000 dollar units, not legacy credit floats.
export function parseSproutsUsd(value) {
  if (typeof value !== 'string' || !/^\d{1,9}(?:\.\d{1,5})?$/.test(value)) return null
  const [whole, fraction = ''] = value.split('.')
  return Number(whole) * 100_000 + Number(fraction.padEnd(5, '0'))
}

export function normalizeSproutsJobPilotInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)
    || Object.keys(input).some(key => !['publicRole', 'consent'].includes(key))
    || input.consent !== true || typeof input.publicRole !== 'string')
    throw new Error('Use an explicit public role and consent to this provider search.')
  const publicRole = input.publicRole.trim()
  if (!publicRole || publicRole.length > 80 || !/^[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N} .+#&()/,-]*$/u.test(publicRole)
    || /\s{3}|\d{6}/.test(publicRole))
    throw new Error('Enter a short public job title, without private details.')
  return { publicRole, consent: true }
}

export function normalizeSproutsPilotSummary(value) {
  if (value?.provider !== 'sproutsdata' || !Number.isInteger(value.resultCount)
    || value.resultCount < 0 || value.resultCount > SPROUTS_JOB_LIMIT || typeof value.hasMore !== 'boolean')
    throw new Error('Invalid job intelligence summary.')
  return { provider: 'sproutsdata', resultCount: value.resultCount, hasMore: value.hasMore }
}
