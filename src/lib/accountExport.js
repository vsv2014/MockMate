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

export const EXPORT_VERSION = 1
export const EXPORT_NOT_INCLUDED = Object.freeze(['byokProviderKeys', 'localRecordingMedia'])
const PAGE_LIMIT = 200

const safeRead = (label, read) => {
  try {
    const value = read()
    return value === undefined || value === null ? null : value
  } catch {
    // A corrupt local store must not abort the whole export.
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
    sessionHistory: { desktopWeb: safeRead('sessions', () => loadSessions()) ?? [] },
  }
}

/** Walks the paged history adapter (SQLite on desktop) until a short page ends it. */
export async function readAllHostedHistory(readPage = loadSessionsAsync, maxPages = PAGE_LIMIT) {
  const rows = []
  for (let page = 0; page < maxPages; page += 1) {
    const result = await readPage(rows.length)
    const batch = Array.isArray(result?.sessions) ? result.sessions : []
    rows.push(...batch)
    if (batch.length === 0) break
  }
  return rows
}

async function pageByCursor(path, { key, param = 'before', nextField = 'nextBefore', start = null, fetchPage, maxPages = PAGE_LIMIT }) {
  const rows = []
  let cursor = start
  for (let page = 0; page < maxPages; page += 1) {
    const query = cursor === null || cursor === undefined ? '' : `?${param}=${encodeURIComponent(String(cursor))}`
    const response = await fetchPage(`${path}${query}`)
    const batch = Array.isArray(response?.[key]) ? response[key] : []
    rows.push(...batch)
    const next = response?.[nextField]
    if (!batch.length || next === null || next === undefined) break
    cursor = next
  }
  return rows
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
  if (manifest?.hosted) {
    hosted.sessions = await pageByCursor('/me/export/sessions', { key: 'sessions', fetchPage })
    hosted.documents = await pageByCursor('/me/export/documents', { key: 'documents', fetchPage })
    hosted.companion = (await fetchPage('/me/export/companion'))?.companion || []
  }
  hosted.commercial = await pageByCursor('/me/export/commercial', {
    key: 'commercial', param: 'skip', nextField: 'nextSkip', start: 0, fetchPage,
  })
  const usage = await fetchPage('/me/export/usage')
  hosted.usage = Array.isArray(usage?.usage) ? usage.usage : []

  const localSections = local !== null ? local : gatherLocalSections()
  if (typeof readHistoryPage === 'function' && !localSections.sessionHistory?.desktopWeb?.length) {
    try {
      localSections.sessionHistory.desktopWeb = await readAllHostedHistory(readHistoryPage)
    } catch {
      localSections.sessionHistory.desktopWeb = { unavailable: true, reason: 'local_history_read_failed' }
    }
  }

  const localSessions = Array.isArray(localSections?.sessionHistory?.desktopWeb)
    ? localSections.sessionHistory.desktopWeb.length : 0
  return {
    version: manifest?.version || EXPORT_VERSION,
    generatedAt: now(),
    serverManifest: manifest,
    hosted,
    local: localSections,
    notIncluded: EXPORT_NOT_INCLUDED,
    counts: {
      hostedSessions: hosted.sessions.length,
      hostedDocuments: hosted.documents.length,
      hostedCommercial: hosted.commercial.length,
      localSessions,
    },
  }
}
