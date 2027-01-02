import { completeJSON, availableProviders } from './core.js'
import { fetchWithTimeout as fetchT } from './http.js'
import { logEvent } from './traceContext.js'
import { cancelResponse, readBoundedJSON } from '../../shared/transport/httpCore.js'
import { fetchCompanyBoard } from '../../shared/companyBoards.js'
import { fetchYcJobs } from '../../shared/ycJobs.js'
import { resumeFacts, bandForYears, titleBand, parseYearsExpInput } from '../../shared/resumeFacts.js'

// ── Agentic job matching ─────────────────────────────────────────────────────
// Upload a resume → we fetch live job postings and rank them for relevance to
// the candidate, with a short reason + the main gap for each. Reuses the same
// LLM provider stack as the rest of MockMate (OpenAI/Groq/Gemini); if no key is
// configured it falls back to a keyword-overlap ranker so the feature still works.

const STOP = new Set(('a an and the to of in for with on at by from is are be as or your you we our i '
  + 'work working experience years year team teams using used use strong excellent ability able skills '
  + 'role responsibilities requirements including etc across into over per via was were will would can').split(/\s+/))

function stripHtml(s = '') {
  return s.replace(/<[^>]+>/g, ' ').replace(/&[a-z]+;/gi, ' ').replace(/\s+/g, ' ').trim()
}

function keywords(text = '', limit = 12) {
  const freq = new Map()
  for (const raw of String(text).toLowerCase().match(/[a-z][a-z+#.]{2,}/g) || []) {
    if (STOP.has(raw)) continue
    freq.set(raw, (freq.get(raw) || 0) + 1)
  }
  return [...freq.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([w]) => w)
}

// Map a role/resume to a Remotive category slug — its free-text `search` is too
// loose (a "backend" query returns analysts and writers), so we pull a topically
// relevant pool by category and let the ranker handle personal fit.
export function categoryFor(text = '') {
  const t = text.toLowerCase()
  if (/\b(devops|sre|site reliability|infrastructure|platform engineer|sysadmin)\b/.test(t)) return 'devops-sysadmin'
  if (/\b(data scientist|machine learning|ml engineer|data engineer|data analyst|analytics)\b/.test(t)) return 'data'
  if (/\b(ux|ui|product design|graphic|designer)\b/.test(t)) return 'design'
  if (/\b(product manager|product owner)\b/.test(t)) return 'product'
  if (/\b(qa|quality assurance|test engineer|sdet)\b/.test(t)) return 'qa'
  if (/\b(marketing|seo|growth|content marketing)\b/.test(t)) return 'marketing'
  if (/\b(sales|account executive|business development)\b/.test(t)) return 'sales'
  if (/\b(writer|editor|copywriter|technical writer)\b/.test(t)) return 'writing'
  return 'software-dev'   // default — engineers, developers, backend/frontend/fullstack
}

// Region tokens the candidate's location belongs to — used to decide which remote
// postings they can realistically take (Remotive jobs are remote but often region-locked
// via `candidate_required_location`, e.g. "Europe", "USA Only"). Worldwide/Anywhere is
// always OK. Errs toward inclusion; only filters out clearly-mismatched regions.
export function userRegionTokens(loc = '') {
  const u = loc.toLowerCase()
  const t = new Set()
  const add = (...xs) => xs.forEach(x => t.add(x))
  if (/\b(india|hyderabad|bangalore|bengaluru|mumbai|delhi|chennai|pune|kolkata|noida|gurgaon|gurugram|telangana|hyd)\b/.test(u)) add('india', 'asia', 'apac', 'asia-pacific', 'south asia')
  if (/\b(usa|u\.s|united states|new york|san francisco|seattle|austin|texas|california|boston|chicago)\b/.test(u)) add('usa', 'united states', ' us', 'north america', 'americas')
  if (/\b(canada|toronto|vancouver|montreal)\b/.test(u)) add('canada', 'north america', 'americas')
  if (/\b(uk|united kingdom|london|england|scotland|britain)\b/.test(u)) add('uk', 'united kingdom', 'europe', 'emea')
  if (/\b(germany|france|spain|netherlands|berlin|paris|amsterdam|poland|portugal|sweden|ireland|europe)\b/.test(u)) add('europe', 'emea', ' eu ')
  if (/\b(australia|sydney|melbourne|new zealand)\b/.test(u)) add('australia', 'apac', 'oceania')
  if (/\b(singapore|malaysia|philippines|indonesia|vietnam|thailand|japan|korea|hong kong)\b/.test(u)) add('asia', 'apac', 'asia-pacific')
  if (/\b(uae|dubai|abu dhabi|saudi|qatar|middle east|israel)\b/.test(u)) add('middle east', 'emea')
  // Always allow the raw country/first token too (e.g. an exact "Brazil" match).
  const first = u.split(/[ ,]+/).filter(Boolean).pop()
  if (first && first.length > 2) add(first)
  return t
}

// True if a posting is open to the candidate's region (or to everyone).
export function locationOk(jobLoc, tokens) {
  const j = (jobLoc || '').toLowerCase().trim()
  if (!j || /worldwide|anywhere|global|^remote$|^remote\b|^100% remote/.test(j)) return true
  if (!tokens || tokens.size === 0) return true
  // NOTE: do NOT trim — some tokens are space-padded (e.g. ' us ') on purpose to force
  // whole-word matching. Trimming made 'us' match 'aUStralia'/'belaRUS'. Pad jobLoc so a
  // padded token can still match at the string edges ("USA only" → " usa only ").
  const jp = ` ${j} `
  for (const tk of tokens) if (tk && jp.includes(tk)) return true
  return false
}

// Live postings from Remotive's public API (no key required). Pulls by category
// (relevant pool), falling back to free-text search if the category is empty.
async function fetchJobs({ category, query }, limit = 100) {
  const get = async qs => {
    const r = await fetchT(`https://remotive.com/api/remote-jobs?${qs}&limit=${limit}`, { headers: { 'User-Agent': 'MockMate/1.0' } })
    try {
      if (!r.ok) { const e = new Error(`Job source returned ${r.status}`); e.status = 502; throw e }
      return (await readBoundedJSON(r, 2 * 1024 * 1024)).jobs || []
    } finally { await cancelResponse(r) }
  }
  let jobs = await get(`category=${encodeURIComponent(category)}`)
  if (!jobs.length && query) jobs = await get(`search=${encodeURIComponent(query)}`)
  return jobs.map(j => ({
    id: j.id,
    title: j.title,
    company: j.company_name,
    location: j.candidate_required_location || 'Remote',
    jobType: j.job_type || '',
    category: j.category || '',
    url: j.url,
    tags: Array.isArray(j.tags) ? j.tags.slice(0, 8) : [],
    salaryNum: 0,                                                          // Remotive rarely has structured salary
    postedTs: j.publication_date ? (Date.parse(j.publication_date) || 0) : 0,
    snippet: stripHtml(j.description).slice(0, 600),
    sourceName: 'Remotive',
  }))
}

// ── Adzuna: real job board incl. LOCAL on-site roles (free API, covers India) ─────
// Needs ADZUNA_APP_ID + ADZUNA_APP_KEY (free at developer.adzuna.com). Unlike Remotive
// (remote-only), this returns city-level local jobs, so a Hyderabad user gets Hyderabad
// roles. Optional — if not configured, we just use the remote source.
export function adzunaConfigured() { return !!(process.env.ADZUNA_APP_ID && process.env.ADZUNA_APP_KEY) }

// Adzuna requires a country code. Infer it from the candidate's location.
export function countryFor(loc = '') {
  const u = loc.toLowerCase()
  if (/\b(india|hyderabad|bangalore|bengaluru|mumbai|new delhi|delhi|chennai|pune|kolkata|noida|gurgaon|gurugram|telangana|hyd)\b/.test(u)) return 'in'
  if (/\b(united states|usa|u\.s|new york|san francisco|seattle|austin|texas|california|boston|chicago)\b/.test(u)) return 'us'
  if (/\b(united kingdom|uk|london|england|scotland|britain)\b/.test(u)) return 'gb'
  if (/\b(canada|toronto|vancouver|montreal)\b/.test(u)) return 'ca'
  if (/\b(australia|sydney|melbourne)\b/.test(u)) return 'au'
  if (/\b(germany|berlin|munich)\b/.test(u)) return 'de'
  if (/\b(france|paris)\b/.test(u)) return 'fr'
  if (/\b(netherlands|amsterdam)\b/.test(u)) return 'nl'
  if (/\b(singapore)\b/.test(u)) return 'sg'
  if (/\b(new zealand)\b/.test(u)) return 'nz'
  if (/\b(spain|madrid|barcelona)\b/.test(u)) return 'es'
  if (/\b(italy|rome|milan)\b/.test(u)) return 'it'
  if (/\b(brazil|sao paulo)\b/.test(u)) return 'br'
  if (/\b(poland|warsaw)\b/.test(u)) return 'pl'
  return null
}

// City-level hint for Adzuna's `where` param. Country-level strings ("India")
// make Adzuna return almost nothing — same class of bug as showing Sydney jobs
// to a Hyderabad user. When no city is present, search the whole country.
export function cityFor(loc = '') {
  const m = String(loc).match(/\b(hyderabad|secunderabad|bengaluru|bangalore|mumbai|new delhi|delhi|chennai|pune|kolkata|noida|gurgaon|gurugram|toronto|vancouver|montreal|london|manchester|berlin|munich|paris|amsterdam|dublin|madrid|barcelona|rome|milan|warsaw|sydney|melbourne|brisbane|auckland|singapore|tokyo|seoul|austin|seattle|new york|boston|chicago|san francisco|denver|atlanta|portland)\b/i)
  return m ? m[1].toLowerCase() : ''
}

async function fetchAdzuna({ what, where, country }, limit = 50) {
  const params = new URLSearchParams({
    app_id: process.env.ADZUNA_APP_ID, app_key: process.env.ADZUNA_APP_KEY,
    results_per_page: String(Math.min(50, limit)), 'content-type': 'application/json'
  })
  if (what) params.set('what', what)
  if (where) params.set('where', where)
  const r = await fetchT(`https://api.adzuna.com/v1/api/jobs/${country}/search/1?${params}`, { headers: { 'User-Agent': 'MockMate/1.0' } })
  try {
    if (!r.ok) { const e = new Error(`Adzuna returned ${r.status}`); e.status = 502; throw e }
    const data = await readBoundedJSON(r, 2 * 1024 * 1024)
    return (data.results || []).map(j => ({
      id: 'az_' + j.id,
      title: stripHtml(j.title || 'Role'),
      company: j.company?.display_name || 'Company',
      location: j.location?.display_name || where || '',
      jobType: j.contract_time || j.contract_type || '',
      category: j.category?.label || '',
      url: j.redirect_url,
      tags: [],
      salary: (j.salary_min || j.salary_max) ? `${j.salary_min ? Math.round(j.salary_min) : ''}${j.salary_max ? '–' + Math.round(j.salary_max) : ''}`.replace(/^–/, 'up to ') : '',
      salaryNum: Math.round(j.salary_max || j.salary_min || 0),       // for salary sort
      postedTs: j.created ? (Date.parse(j.created) || 0) : 0,         // for recency sort
      snippet: stripHtml(j.description || '').slice(0, 600),
      source: 'local',
      sourceName: 'Adzuna',
    }))
  } finally { await cancelResponse(r) }
}

// Keyword-overlap fallback (used when no LLM provider is configured). The pool is
// already topically relevant (fetched by category), so reward overlap generously
// and always return the best available rather than filtering down to nothing.
export function rankHeuristic(jobs, resume, targetRole, max, tokens, candBand = null) {
  const profileKw = [...new Set(keywords(`${targetRole} ${resume}`, 25))]
  // Use the first MEANINGFUL role word (skip generic seniority terms) so "Senior Test
  // Engineer" matches on "test", not "senior" (which falsely matched unrelated roles).
  const SENIORITY = new Set(['senior', 'junior', 'sr', 'jr', 'lead', 'principal', 'staff', 'mid', 'associate', 'entry', 'chief', 'head'])
  const roleWord = (targetRole || '').toLowerCase().split(/\s+/).filter(w => w && !SENIORITY.has(w))[0]
  const roleTokens = (targetRole || '').toLowerCase().split(/[^a-z+#]+/).filter(w => w.length > 2 && !SENIORITY.has(w))
  const scored = jobs.map(j => {
    const title = (j.title || '').toLowerCase()
    const tagStr = j.tags.join(' ').toLowerCase()
    const snip = (j.snippet || '').toLowerCase()
    // Matches in the TITLE/TAGS are strong signal; matches only in the description are weak
    // (a "Communications Manager" JD mentioning "engineer" shouldn't rank for a dev search).
    const titleTagHits = profileKw.filter(k => title.includes(k) || tagStr.includes(k))
    const snipHits = profileKw.filter(k => !title.includes(k) && !tagStr.includes(k) && snip.includes(k))
    const titleMatch = roleWord && roleWord.length > 2 && title.includes(roleWord)
    let score = Math.min(96, titleTagHits.length * 14 + snipHits.length * 3 + (titleMatch ? 18 : 0))
    // Target-role token overlap in the title (stronger than a single role word).
    score = Math.min(97, score + Math.min(18, roleTokens.filter(t => title.includes(t)).length * 7))
    // Company-board postings are the candidate's explicitly tracked targets — boost them.
    if (j.source === 'company') score = Math.min(97, score + 10)
    // Seniority fit: honest band distance (0 junior · 1 mid · 2 senior · 3 staff).
    let seniorityGap = ''
    if (candBand != null) {
      const d = Math.abs(titleBand(j.title) - candBand)
      if (d >= 2) { score = Math.max(5, score - 25); seniorityGap = 'Seniority mismatch' }
      else if (d === 1) score = Math.max(5, score - 8)
    }
    // Recency: fresh postings outrank stale ones at equal overlap.
    const age = j.postedTs ? Date.now() - j.postedTs : 0
    if (j.postedTs && age < 14 * 86400000) score = Math.min(97, score + 4)
    else if (j.postedTs && age < 45 * 86400000) score = Math.min(97, score + 2)
    // Push region-locked-elsewhere postings down so local/worldwide rises to the top.
    // Company-board roles are exempt: the user tracks that employer on purpose.
    const locOk = j.source === 'company' ? true : locationOk(j.location, tokens)
    if (!locOk) score = Math.max(5, score - 30)
    const allHits = [...new Set([...titleTagHits, ...snipHits])]
    const gaps = [locOk ? '' : 'May be region-locked outside your location', seniorityGap].filter(Boolean).join('; ')
    return { ...j, score, reason: allHits.length ? `Overlaps on: ${allHits.slice(0, 6).join(', ')}` : 'Same field as your resume', gaps }
  }).sort((a, b) => b.score - a.score)
  // Prefer ≥30 matches; if too few clear that bar, still show the top of the pool.
  const strong = scored.filter(j => j.score >= 30)
  return (strong.length >= 3 ? strong : scored).slice(0, max)
}

// Normalize untrusted ranker JSON without allowing malformed entries to invent
// jobs or turn an invalid score into a seemingly valid zero. The first valid
// occurrence of an index wins; equal scores retain deterministic index order.
export function normalizeRankedJobs(ranked, jobs, max = Array.isArray(jobs) ? jobs.length : 0) {
  if (!Array.isArray(ranked) || !Array.isArray(jobs)) return []
  const limit = Number.isFinite(max) ? Math.max(0, Math.floor(max)) : jobs.length
  const seen = new Set()
  const normalized = []
  for (const entry of ranked) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue
    const index = entry.index
    if (!Number.isInteger(index) || index < 0 || index >= jobs.length || seen.has(index)) continue
    const job = jobs[index]
    if (!job || typeof job !== 'object' || Array.isArray(job)) continue
    const rawScore = entry.score
    const score = typeof rawScore === 'number'
      ? rawScore
      : typeof rawScore === 'string' && rawScore.trim() ? Number(rawScore) : NaN
    if (!Number.isFinite(score) || score < 0 || score > 100) continue
    seen.add(index)
    normalized.push({
      index,
      job: {
        ...job,
        score,
        reason: typeof entry.reason === 'string' ? entry.reason.slice(0, 300) : '',
        gaps: typeof entry.gaps === 'string' ? entry.gaps.slice(0, 300) : '',
      },
    })
  }
  return normalized
    .sort((a, b) => b.job.score - a.job.score || a.index - b.index)
    .slice(0, limit)
    .map(entry => entry.job)
}

// LLM ranker — scores each posting 0-100 against the resume with a reason + gap.
async function rankWithLLM(jobs, resume, targetRole, location, provider, max, yearsExp = '') {
  const list = jobs.map((j, i) =>
    `[${i}] ${j.title} — ${j.company} (${j.location})${j.tags.length ? ` | tags: ${j.tags.join(', ')}` : ''}\n${j.snippet.slice(0, 400)}`
  ).join('\n\n')

  const system = 'You are a precise job-matching assistant. Given a candidate resume and target role, '
    + 'score each job posting 0-100 for how well it fits THIS candidate (skills, seniority, domain, trajectory). '
    + 'Be honest — a generic title match with missing core skills is a low score. '
    + (targetRole ? 'The TARGET ROLE is a HARD filter: a posting in a DIFFERENT discipline than the target — e.g. an AI/ML, Architect, or Data role when the target is a Test/QA Engineer — must score BELOW 40 even if some skills overlap. Only roles in the same job family as the target should score high. ' : '')
    + (location ? `The candidate is based in "${location}". A remote posting region-locked to a DIFFERENT region (not worldwide/anywhere and not open to the candidate's region) must score BELOW 40 — they cannot take it. Worldwide/anywhere or same-region roles are fine. ` : '')
    + (yearsExp ? `The candidate has ${yearsExp} of experience. SENIORITY is a HARD filter: a posting clearly targeting a very different level (e.g. an entry/junior/intern role for a senior candidate, or a staff/principal/lead role for someone with little experience) must score BELOW 40. Match the seniority band, not just the discipline. ` : '')
    + 'Return ONLY JSON: {"ranked":[{"index":<number>,"score":<0-100>,"reason":"<=18 words why it fits","gaps":"<=12 words main gap or empty"}]}. '
    + `Include only jobs scoring >= 50, best first, at most ${max}.`

  const user = `TARGET ROLE: ${targetRole || '(not specified — infer from resume)'}\n`
    + `CANDIDATE EXPERIENCE: ${yearsExp || '(not specified)'}\n`
    + `CANDIDATE LOCATION: ${location || '(not specified)'}\n\n`
    + `RESUME:\n${String(resume).slice(0, 6000)}\n\n`
    + `JOB POSTINGS (rank these by index):\n${list}`

  const out = await completeJSON({
    maxTokens: 2000, provider,
    messages: [{ role: 'system', content: system }, { role: 'user', content: user }]
  })
  return normalizeRankedJobs(out?.ranked, jobs, max)
}

export async function findJobs({ resume = '', targetRole = '', query = '', location = '', yearsExp = '', max = 40, companyUrl = '' } = {}) {
  if (!resume.trim() && !targetRole.trim() && !query.trim()) {
    const e = new Error('Add your resume (or a target role) first — Solo Practice → setup is where you paste it.')
    e.status = 400; throw e
  }
  // Category is driven by the explicit ROLE/query when given — so typing "Test Engineer"
  // isn't overridden by an AI/ML-heavy resume. Only fall back to the resume when no role.
  const roleText = (query || targetRole).trim()
  const category = categoryFor(roleText || resume)
  const queryText = (roleText || keywords(resume, 4).join(' ') || 'software engineer').trim()
  const loc = location.trim()
  const country = loc ? countryFor(loc) : null
  // Structured resume facts → seniority-aware ranking on BOTH ranker paths,
  // and an auto-filled experience hint when the user left the field empty.
  const facts = resume.trim() ? resumeFacts(resume) : null
  const effYears = yearsExp.trim() || (facts?.years ? `${facts.years} years` : '')
  const candBand = facts?.band ?? bandForYears(parseYearsExpInput(yearsExp))
  const localEnabled = adzunaConfigured()
  const search = `${category} · ${queryText}${loc ? ` · ${loc}` : ''}`

  // Fetch COMPANY-BOARD jobs (public Greenhouse/Lever APIs), LOCAL on-site jobs
  // (Adzuna, city-targeted) and REMOTE jobs (Remotive) IN PARALLEL — independent
  // network calls; concurrency roughly halves search latency.
  let remoteErr = null
  let [company, local, remote, yc] = await Promise.all([
    companyUrl
      ? fetchCompanyBoard(companyUrl, (u, o) => fetchT(u, o)).catch(error => { logEvent('warn', 'jobs', 'source_fetch_failed', { source: 'company-board', message: String(error?.message || error).slice(0, 200) }); return [] })       // non-fatal
      : Promise.resolve([]),
    (localEnabled && country)
      ? fetchAdzuna({ what: queryText, where: cityFor(loc) || undefined, country }, 50).catch(error => { logEvent('warn', 'jobs', 'source_fetch_failed', { source: 'adzuna', message: String(error?.message || error).slice(0, 200) }); return [] })   // non-fatal
      : Promise.resolve([]),
    fetchJobs({ category, query: queryText }, 100)
      .then(js => js.map(j => ({ ...j, source: 'remote' })))
      .catch(e => { remoteErr = e; return [] }),
    fetchYcJobs((u, o) => fetchT(u, o)).catch(error => { logEvent('warn', 'jobs', 'source_fetch_failed', { source: 'yc', message: String(error?.message || error).slice(0, 200) }); return [] })                                  // non-fatal
  ])
  if (!remote.length && !local.length && !company.length && !yc.length && remoteErr) throw remoteErr   // only hard-fail if we have nothing at all
  else if (remoteErr) logEvent('warn', 'jobs', 'source_fetch_failed', { source: 'remote', message: String(remoteErr?.message || remoteErr).slice(0, 200) })

  let tokens = null, note = ''
  if (loc) {
    tokens = userRegionTokens(loc)
    // YC/HN postings are bonus discovery — keep only region-compatible ones.
    if (yc.length) yc = yc.filter(j => locationOk(j.location, tokens))
    const okRemote = remote.filter(j => locationOk(j.location, tokens))
    // If we already have local jobs, only keep region-compatible remote ones. Otherwise
    // keep the broader remote pool (ranker pushes region-mismatched down) so it's not empty.
    remote = (local.length || okRemote.length >= 6) ? okRemote : remote
    if (!local.length && okRemote.length < 6) {
      note = localEnabled
        ? `Few roles matched "${loc}". Showing broader remote results.`
        : `Showing remote roles open to your region. 💡 Add free Adzuna keys in ⚙ Settings to also see LOCAL on-site jobs for "${loc}".`
    }
  }

  // Merge company-board first (most intentional source), then local on-site,
  // then YC startup discovery, then broad remote; de-duplicate by title+company.
  const seen = new Set()
  let jobs = [...company, ...local, ...yc, ...remote].filter(j => {
    const k = `${(j.title || '').toLowerCase()}|${(j.company || '').toLowerCase()}`
    if (seen.has(k)) return false; seen.add(k); return true
  })
  if (!jobs.length) return { search, jobs: [], note: note || 'No live postings available right now. Try again shortly.', localEnabled }

  const pool = jobs.slice(0, 50)   // cap the pool sent to the ranker (cost/latency)
  const companyCount = pool.filter(j => j.source === 'company').length
  const companyNote = companyCount ? ` • ${companyCount} role${companyCount === 1 ? '' : 's'} pulled live from the tracked company career page.` : ''
  const providers = availableProviders()
  if (providers.length) {
    try {
      const ranked = await rankWithLLM(pool, resume, targetRole, location, providers[0].id, max, effYears)
      if (ranked.length) return { search, jobs: ranked, ranker: 'ai', note: (note || '') + companyNote, localEnabled, companyCount }
    } catch (error) { logEvent('warn', 'jobs', 'ranker_failed', { message: String(error?.message || error).slice(0, 200) }) /* fall through to heuristic so the feature never hard-fails */ }
  }
  return { search, jobs: rankHeuristic(pool, resume, targetRole, max, tokens, candBand), ranker: 'keyword', note: (note || '') + companyNote, localEnabled, companyCount }
}
