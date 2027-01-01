import { cancelResponse, readLimitedResponseBytes } from './transport/httpCore.js'

// Company career-page adapters use the public JSON APIs rendered by the ATS;
// arbitrary career-page scraping is intentionally unsupported.
//   • Greenhouse — boards-api.greenhouse.io
//   • Lever      — api.lever.co/v0/postings
const GREENHOUSE_HOSTS = new Set(['boards.greenhouse.io', 'job-boards.greenhouse.io'])
const LEVER_HOSTS = new Set(['jobs.lever.co', 'www.lever.co', 'lever.co'])
const BOARD_RESERVED = new Set(['v0', 'v1', 'jobs', 'job', 'postings'])
const MAX_BOARD_RESPONSE_BYTES = 8 * 1024 * 1024

function parseHttpsUrl(value) {
  try {
    const url = new URL(String(value || '').trim())
    if (url.protocol !== 'https:' || url.username || url.password) return null
    return url
  } catch { return null }
}

function pathSegments(url) {
  try {
    const parts = url.pathname.split('/').filter(Boolean).map(part => decodeURIComponent(part))
    return parts.every(part => part && !part.includes('/') && !part.includes('\\')) ? parts : null
  } catch { return null }
}

function validSegment(value) {
  return typeof value === 'string' && /^[a-zA-Z0-9_-]+$/.test(value)
}

export function detectBoard(value = '') {
  const url = parseHttpsUrl(value)
  if (!url) return null
  const parts = pathSegments(url)
  if (!parts?.length) return null
  const host = url.hostname.toLowerCase()
  if (GREENHOUSE_HOSTS.has(host) && validSegment(parts[0]) && !BOARD_RESERVED.has(parts[0].toLowerCase())) {
    return { kind: 'greenhouse', org: parts[0] }
  }
  if (LEVER_HOSTS.has(host) && validSegment(parts[0]) && !BOARD_RESERVED.has(parts[0].toLowerCase())) {
    return { kind: 'lever', org: parts[0] }
  }
  return null
}

/** Validate the exact public posting shape and remove tracking parameters. */
export function normalizeJobPostingUrl(value = '') {
  const url = parseHttpsUrl(value)
  const parts = url ? pathSegments(url) : null
  const host = url?.hostname.toLowerCase() || ''
  if (url && GREENHOUSE_HOSTS.has(host) && parts?.length === 3
    && parts[1] === 'jobs' && validSegment(parts[0]) && /^\d+$/.test(parts[2])) {
    return {
      kind: 'greenhouse', org: parts[0], id: parts[2],
      canonicalUrl: `https://boards.greenhouse.io/${encodeURIComponent(parts[0])}/jobs/${parts[2]}`,
    }
  }
  if (url && LEVER_HOSTS.has(host) && parts?.length === 2
    && validSegment(parts[0]) && validSegment(parts[1])) {
    return {
      kind: 'lever', org: parts[0], id: parts[1],
      canonicalUrl: `https://jobs.lever.co/${encodeURIComponent(parts[0])}/${encodeURIComponent(parts[1])}`,
    }
  }
  const error = new Error('Unsupported job URL. Use a canonical Greenhouse or Lever posting URL.')
  error.code = 'unsupported_job_url'
  error.status = 400
  throw error
}

const NAMED_ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  ndash: '–', mdash: '—', hellip: '…', bull: '•', rsquo: '’', lsquo: '‘',
}

function decodeEntities(value) {
  return String(value).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity) => {
    if (entity[0] !== '#') return NAMED_ENTITIES[entity.toLowerCase()] ?? match
    const hex = entity[1]?.toLowerCase() === 'x'
    const code = Number.parseInt(entity.slice(hex ? 2 : 1), hex ? 16 : 10)
    if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return match
    try { return String.fromCodePoint(code) } catch { return match }
  })
}

function htmlToText(html = '') {
  const withBreaks = String(html)
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<\s*(br|\/p|\/div|\/li|\/h[1-6]|\/tr)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
  return decodeEntities(withBreaks).split('\n')
    .map(line => line.replace(/[\t ]+/g, ' ').replace(/\s+([.,;:!?])/g, '$1').trim())
    .filter(Boolean).join('\n')
}

function stripHtml(value = '') {
  return htmlToText(value).replace(/\s+/g, ' ').trim()
}

async function requestJson(url, fetchImpl, provider) {
  // Only the fixed ATS JSON endpoint is authorized; do not follow redirects
  // to an unrelated endpoint or permit an unbounded body allocation.
  const response = await fetchImpl(url, { headers: { Accept: 'application/json' }, redirect: 'error' })
  try {
    if (!response.ok) {
      const error = new Error(`${provider} returned ${response.status}; the posting may be expired or inaccessible`)
      error.status = 502
      error.upstreamStatus = response.status
      throw error
    }
    const bytes = await readLimitedResponseBytes(response, MAX_BOARD_RESPONSE_BYTES)
    return JSON.parse(new TextDecoder().decode(bytes))
  } catch (error) {
    if (error?.code === 'response_too_large') {
      throw Object.assign(new Error(`${provider} response is too large. Try a smaller board or paste the job description.`), {
        status: 502, code: 'posting_response_too_large',
      })
    }
    throw error
  } finally { await cancelResponse(response) }
}

function greenhousePayload(org, fetchImpl) {
  return requestJson(`https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(org)}/jobs?content=true`, fetchImpl, 'Greenhouse board')
}

function leverPayload(org, fetchImpl) {
  return requestJson(`https://api.lever.co/v0/postings/${encodeURIComponent(org)}?mode=json`, fetchImpl, 'Lever board')
}

async function fetchGreenhouse(org, fetchImpl) {
  const data = await greenhousePayload(org, fetchImpl)
  return (Array.isArray(data.jobs) ? data.jobs : []).slice(0, 60).map(job => ({
    id: `gh_${job.id}`,
    title: job.title || 'Role',
    company: data.name || org,
    location: job.location?.name || '',
    jobType: '',
    category: '',
    url: job.absolute_url || '',
    tags: [],
    salary: '',
    salaryNum: 0,
    postedTs: job.updated_at ? (Date.parse(job.updated_at) || 0) : 0,
    snippet: stripHtml(job.content || '').slice(0, 600),
    source: 'company',
    sourceName: 'Company board',
  }))
}

async function fetchLever(org, fetchImpl) {
  const data = await leverPayload(org, fetchImpl)
  return (Array.isArray(data) ? data : []).slice(0, 60).map(job => ({
    id: `lv_${job.id}`,
    title: job.text || 'Role',
    company: org,
    location: [job.categories?.location, job.categories?.workplace].filter(Boolean).join(' · '),
    jobType: job.categories?.employment || '',
    category: job.categories?.team || '',
    url: job.hostedUrl || '',
    tags: [],
    salary: '',
    salaryNum: 0,
    postedTs: Number(job.createdAt) || 0,
    snippet: stripHtml(job.description || '').slice(0, 600),
    source: 'company',
    sourceName: 'Company board',
  }))
}

function unavailablePosting(message, status = 404) {
  const error = new Error(message)
  error.status = status
  error.code = 'posting_unavailable'
  return error
}

function postingInput({ posting, company, location, jobType, revision, board, description = htmlToText(posting.content || posting.description || '') }) {
  const title = String(posting.title || posting.text || 'Role').trim()
  const companyName = String(company || board.org).trim()
  const locationName = String(location || '').trim()
  if (!description) throw unavailablePosting('This posting has no readable public description. It may have expired or require access.', 422)
  const metadata = [
    `Job title: ${title}`,
    `Company: ${companyName}`,
    locationName && `Location: ${locationName}`,
    jobType && `Employment type: ${jobType}`,
    `Canonical URL: ${board.canonicalUrl}`,
    `Provider: ${board.kind === 'greenhouse' ? 'Greenhouse' : 'Lever'} public board`,
  ].filter(Boolean)
  return {
    provider: 'publicjob',
    title: `${title} — ${companyName}`,
    sourceId: board.canonicalUrl,
    accountLabel: '',
    connectedAccountId: null,
    revision: String(revision || ''),
    text: `${metadata.join('\n')}\n\n${description}`,
    selectedByUser: true,
    kitId: null,
  }
}

/**
 * Fetch one explicitly selected public posting. This function only reads the
 * ATS JSON and extracts text; it never calls an LLM or persists a document.
 */
export async function fetchPublicJobDescription(value, fetchImpl = fetch) {
  const board = normalizeJobPostingUrl(value)
  try {
    if (board.kind === 'greenhouse') {
      const data = await greenhousePayload(board.org, fetchImpl)
      const posting = (Array.isArray(data.jobs) ? data.jobs : []).find(job => String(job.id) === board.id)
      if (!posting) throw unavailablePosting('This Greenhouse posting is no longer available or is not public.')
      return postingInput({
        posting, company: data.name, location: posting.location?.name,
        revision: posting.updated_at || posting.first_published, board,
      })
    }
    const data = await leverPayload(board.org, fetchImpl)
    const posting = (Array.isArray(data) ? data : []).find(job => String(job.id) === board.id)
    if (!posting) throw unavailablePosting('This Lever posting is no longer available or is not public.')
    const lists = Array.isArray(posting.lists) ? posting.lists : []
    const description = [
      htmlToText(posting.description || ''),
      ...lists.map(section => [htmlToText(section?.text || ''), htmlToText(section?.content || '')].filter(Boolean).join('\n')),
      htmlToText(posting.additional || ''),
    ].filter(Boolean).join('\n\n')
    return postingInput({
      posting, company: board.org, description,
      location: [posting.categories?.location, posting.categories?.workplace].filter(Boolean).join(' · '),
      jobType: posting.categories?.employment, revision: posting.createdAt, board,
    })
  } catch (error) {
    if (error?.code === 'posting_unavailable') throw error
    if ([404, 410].includes(error?.upstreamStatus)) {
      throw unavailablePosting('This posting is no longer available, expired, or requires access.')
    }
    throw error
  }
}

// Normalized postings from a company career URL; [] when the ATS isn't supported.
export async function fetchCompanyBoard(value, fetchImpl = fetch) {
  const board = detectBoard(value)
  if (!board) return []
  return board.kind === 'greenhouse' ? fetchGreenhouse(board.org, fetchImpl) : fetchLever(board.org, fetchImpl)
}
