/**
 * Complete account export: hosted sections from the server plus the
 * device-side stores the server has never seen.
 *
 * The hosted half comes from GET /me/export and its paginated sections. The
 * local half is read through the same account-scoped modules the app already
 * uses, so an export cannot reach another account's rows.
 *
 * Two categories are deliberately NOT exported:
 *  - Provider keys (BYOK). They sit in OS-backed secure storage and are
 *    billing-bearing credentials; writing them into a Downloads file would be
 *    a self-inflicted leak.
 *  - Local recording media. That export is an explicit user-chosen path in the
 *    recordings screen, not a bulk JSON blob.
 *
 * Desktop history prefers the SQLite adapter and falls back to the
 * localStorage view, matching what HistoryScreen shows.
 */
import { authedGet } from '../auth/api.js'
import { loadProfile } from './profile.js'
import { loadSavedJobs } from '../savedJobs.js'
import { loadSessions, loadSessionsAsync, loadSoloDraft } from '../history.js'
import { loadLiveCheckpoint } from './liveCheckpoint.js'
import { loadCareerDraft } from './careerDraft.js'
import { loadInterviewKitState } from './interviewKits.js'
import { exportLocalDocs } from './docs.js'

export const EXPORT_VERSION = 1
export const EXPORT_NOT_INCLUDED = Object.freeze(['byokProviderKeys', 'localRecordingMedia'])
const PAGE_LIMIT = 200
const HISTORY_PAGE = 100

const safeRead = (label, read) => {
  try {
    const value = read()
    return value === undefined || value === null ? null : value
  } catch {
    // A corrupt local store must not abort the whole export or look like an
    // empty, complete store. The caller records this as unavailable.
    return { unavailable: true, reason: `local_${label}_unreadable` }
  }
}

/** Device-side stores. Synchronous reads only; the caller may pass async history in. */
export function gatherLocalSections() {
  return {
    profile: safeRead('profile', () => loadProfile()) ?? {},
    savedJobs: safeRead('saved_jobs', () => loadSavedJobs()) ?? [],
    liveCheckpoints: safeRead('live_checkpoint', () => loadLiveCheckpoint()),
    soloDrafts: safeRead('solo_draft', () => loadSoloDraft()),
    careerDraft: safeRead('career_draft', () => loadCareerDraft()) ?? {},
    interviewKits: safeRead('interview_kits', () => loadInterviewKitState()) ?? {},
    // The manifest names `documents.localIndex`, so the merge must actually read
    // it: local imports (resume, JDs, notes) are the user's own text and live
    // only on this device until server-side sync lands.
    documents: { localIndex: safeRead('docs_index', () => exportLocalDocs()) ?? { docs: [] } },
    sessionHistory: { desktopWeb: safeRead('sessions', () => loadSessions()) ?? [] },
  }
}

async function readAllHostedHistoryResult(readPage, maxPages) {
  const rows = []
  for (let page = 0; page < maxPages; page += 1) {
    const result = await readPage(rows.length)
    if (!result || !Array.isArray(result.sessions)) throw new Error('Invalid local history page')
    const batch = result.sessions
    rows.push(...batch)
    const total = Number(result.total)
    const hasTotal = Number.isSafeInteger(total) && total >= 0
    // SQLite supplies a total; the localStorage fallback does not. A short page
    // is terminal only when no total says more rows may exist.
    if (!batch.length || (hasTotal && rows.length >= total) || (!hasTotal && batch.length < HISTORY_PAGE)) {
      return { rows, truncated: hasTotal && rows.length !== total }
    }
  }
  return { rows, truncated: true }
}

/** Walks the paged history adapter (SQLite on desktop) until a short page ends it. */
export async function readAllHostedHistory(readPage = loadSessionsAsync, maxPages = PAGE_LIMIT) {
  return (await readAllHostedHistoryResult(readPage, maxPages)).rows
}

/** Returns `{ rows, truncated }`; a budget stop or empty page with an outstanding
 * cursor is never silently presented as a complete section. */
async function pageByCursor(path, { key, param = 'before', nextField = 'nextBefore', start = null, fetchPage, maxPages = PAGE_LIMIT }) {
  const rows = []
  let cursor = start
  for (let page = 0; page < maxPages; page += 1) {
    const query = cursor === null || cursor === undefined ? '' : `?${param}=${encodeURIComponent(String(cursor))}`
    const response = await fetchPage(`${path}${query}`)
    if (!response || !Array.isArray(response[key])) throw new Error(`Invalid ${key} export page`)
    const batch = response[key]
    rows.push(...batch)
    const next = response?.[nextField]
    if (next === null || next === undefined) return { rows, truncated: false }
    if (!batch.length) return { rows, truncated: true }
    if (cursor !== null && cursor !== undefined && String(next) === String(cursor)) {
      // Preserve the rows already read and stop rather than looping forever or
      // discarding a partially collected section.
      return { rows, truncated: true }
    }
    cursor = next
  }
  return { rows, truncated: true }
}

function collectUnavailable(value, path, output, seen = new Set()) {
  if (!value || typeof value !== 'object' || seen.has(value)) return
  seen.add(value)
  if (value.unavailable === true) {
    output.push(path)
    return
  }
  for (const [key, child] of Object.entries(value)) collectUnavailable(child, `${path}.${key}`, output, seen)
}

/**
 * Builds the whole-account export. `fetchPage`, `local` and `readHistoryPage`
 * are injectable so the paging contract is testable without a server.
 */
export async function buildAccountExport({
  fetchPage = authedGet,
  local = null,
  readHistoryPage = loadSessionsAsync,
  now = () => new Date().toISOString(),
} = {}) {
  const manifest = await fetchPage('/me/export')
  const hosted = { sessions: [], documents: [], companion: [], commercial: [], usage: [] }
  const partial = { truncatedSections: [], sectionErrors: [], localUnavailable: [] }
  const takePage = async (name, operation) => {
    try {
      const result = await operation()
      if (result?.truncated && !partial.truncatedSections.includes(name)) partial.truncatedSections.push(name)
      return result?.rows || []
    } catch {
      partial.sectionErrors.push({ section: name, reason: 'request_failed' })
      return []
    }
  }
  if (!manifest || typeof manifest !== 'object') partial.sectionErrors.push({ section: 'manifest', reason: 'invalid_response' })
  if (manifest?.hosted) {
    hosted.sessions = await takePage('sessions', () => pageByCursor('/me/export/sessions', { key: 'sessions', fetchPage }))
    hosted.documents = await takePage('documents', () => pageByCursor('/me/export/documents', { key: 'documents', fetchPage }))
    hosted.companion = await takePage('companion', () => pageByCursor('/me/export/companion', { key: 'companion', fetchPage }))
  }
  hosted.commercial = await takePage('commercial', () => pageByCursor('/me/export/commercial', {
    key: 'commercial', fetchPage,
  }))
  hosted.usage = await takePage('usage', async () => {
    const usage = await fetchPage('/me/export/usage')
    if (!usage || !Array.isArray(usage.usage)) throw new Error('Invalid usage export page')
    return { rows: usage.usage, truncated: false }
  })

  const localSections = local !== null ? local : gatherLocalSections()
  if (!localSections || typeof localSections !== 'object' || Array.isArray(localSections)) {
    partial.localUnavailable.push('local')
  } else {
    const historyContainer = localSections.sessionHistory
    if (!historyContainer || typeof historyContainer !== 'object' || Array.isArray(historyContainer)) {
      partial.localUnavailable.push('local.sessionHistory')
    } else if (typeof readHistoryPage === 'function' && !historyContainer.desktopWeb?.length) {
      try {
        const history = await readAllHostedHistoryResult(readHistoryPage, PAGE_LIMIT)
        historyContainer.desktopWeb = history.rows
        if (history.truncated && !partial.truncatedSections.includes('localSessionHistory')) {
          partial.truncatedSections.push('localSessionHistory')
        }
      } catch {
        historyContainer.desktopWeb = { unavailable: true, reason: 'local_history_read_failed' }
      }
    }
  }
  if (localSections && typeof localSections === 'object') {
    collectUnavailable(localSections, 'local', partial.localUnavailable)
  }

  const localSessions = Array.isArray(localSections?.sessionHistory?.desktopWeb)
    ? localSections.sessionHistory.desktopWeb.length : 0
  const localDocs = Array.isArray(localSections?.documents?.localIndex?.docs)
    ? localSections.documents.localIndex.docs.length : 0
  return {
    version: manifest?.version || EXPORT_VERSION,
    generatedAt: now(),
    serverManifest: manifest,
    hosted,
    local: localSections,
    notIncluded: EXPORT_NOT_INCLUDED,
    // Honest completeness: request failures, unreadable local stores and page
    // budgets all make the file partial, without exposing provider error bodies.
    complete: partial.truncatedSections.length === 0 && partial.sectionErrors.length === 0
      && partial.localUnavailable.length === 0,
    partial,
    counts: {
      hostedSessions: hosted.sessions.length,
      hostedDocuments: hosted.documents.length,
      hostedCommercial: hosted.commercial.length,
      localSessions,
      localDocuments: localDocs,
      localDocumentTextOmitted: localSections?.documents?.localIndex?.omitted || 0,
    },
  }
}
