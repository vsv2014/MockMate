// Local-first, reviewed source import for ARCH. No OAuth, background sync or Live calls.
// A pasted item is NOT a connected external account; no provider credentials are stored here.
import { activeAccountScope, getScopedItem, setScopedItem } from './accountScope.js'
import { addDoc, listDocs, listKitDocs, removeDoc, removeKitDoc, replaceReviewedImportedDoc } from './docs.js'
import { normalizeJobPostingUrl } from '../../shared/companyBoards.js'

export const APPROVED_IMPORTS_KEY = 'mm-arch-approved-imports-v1'
export const MAX_SOURCE_BYTES = 250 * 1024
const MAX_RECORDS = 100
export const SOURCE_TYPES = Object.freeze({
  github: Object.freeze({ label: 'GitHub Markdown', mimeType: 'text/markdown' }),
  googledrive: Object.freeze({ label: 'Google Drive document text', mimeType: 'text/plain' }),
  composio: Object.freeze({ label: 'Google Drive via Composio', mimeType: 'text/plain' }),
  googlecalendar: Object.freeze({ label: 'Google Calendar event notes', mimeType: 'text/calendar-event' }),
  publicjob: Object.freeze({
    label: 'Public job description', mimeType: 'text/plain', documentType: 'jd',
    connected: false, requireKit: true,
  }),
})
const clean = (v, max = 300) => String(v ?? '').trim().slice(0, max)
const fail = message => { throw new Error(message) }

export function normalizeSourceText(value) {
  if (typeof value !== 'string') fail('Source content must be text')
  const text = value.replace(/\r\n?/g, '\n').normalize('NFC')
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text)) fail('Unsupported control characters')
  if (!text.trim()) fail('Source text cannot be empty')
  if (new TextEncoder().encode(text).length > MAX_SOURCE_BYTES) fail('Source exceeds 250 KiB')
  return text
}
function sourceFields(input) {
  if (input?.selectedByUser !== true) fail('Select the specific source before previewing')
  const provider = clean(input.provider, 40)
  // A plain-object lookup also resolves inherited names such as __proto__.
  // Only explicitly registered connector providers may be imported.
  const type = Object.hasOwn(SOURCE_TYPES, provider) ? SOURCE_TYPES[provider] : null
  if (!type) fail('Unsupported source type')
  const title = clean(input.title, 180)
  // Keep preview/approval bound to the exact identifier the user selected.
  // Truncating a long ID could silently import a different source.
  if (typeof input.sourceId !== 'string' || input.sourceId.trim().length > 512) fail('Invalid source identifier')
  const sourceId = clean(input.sourceId, 512)
  if (/[\u0000-\u001f\u007f]/.test(sourceId)) fail('Invalid source identifier characters')
  if (!title || !sourceId) fail('A source title and source ID are required')
  const kitId = clean(input.kitId, 180) || null
  if (type.requireKit && !kitId) fail('Choose a preparation Kit before importing a public job description')
  const connectedAccountId = clean(input.connectedAccountId, 200) || null
  if (provider === 'publicjob') {
    if (connectedAccountId) fail('A public job posting cannot be bound to a connected account')
    let canonicalUrl
    try { canonicalUrl = normalizeJobPostingUrl(sourceId).canonicalUrl }
    catch { fail('Unsupported public job URL; use a canonical Greenhouse or Lever posting') }
    if (canonicalUrl !== sourceId) fail('Use the canonical public job URL without tracking parameters')
  }
  return {
    provider, mimeType: type.mimeType, title, sourceId,
    accountLabel: clean(input.accountLabel, 140),
    connectedAccountId,
    revision: clean(input.revision, 120),
    kitId,
    text: normalizeSourceText(input.text),
  }
}
export async function sha256(text) {
  if (!globalThis.crypto?.subtle?.digest) fail('Secure SHA-256 is unavailable; import stopped')
  const bytes = new TextEncoder().encode(text)
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('')
}
export async function previewSelectedSource(input) {
  const source = sourceFields(input)
  const scope = activeAccountScope()
  const sha = await sha256(source.text)
  if (scope !== activeAccountScope()) fail('Account changed during import preview')
  return Object.freeze({
    ...source, accountScope: scope, sha256: sha,
    sizeBytes: new TextEncoder().encode(source.text).length,
    excerpt: Array.from(source.text).slice(0, 500).join(''),
    selectedByUser: true,
  })
}
const loadRecords = () => {
  try {
    const v = JSON.parse(getScopedItem(APPROVED_IMPORTS_KEY, '[]'))
    return Array.isArray(v) ? v.filter(row => row && row.id && row.documentId).slice(-MAX_RECORDS) : []
  } catch { return [] }
}
const saveRecords = rows => setScopedItem(APPROVED_IMPORTS_KEY, JSON.stringify(rows.slice(-MAX_RECORDS)))
export function listApprovedImports() {
  return loadRecords().map(record => {
    const documents = record.kitId ? listKitDocs(record.kitId) : listDocs()
    const doc = documents.find(item => item.id === record.documentId)
    return { ...record, documentPresent: !!doc, selectedForLive: !!doc && doc.selected !== false }
  })
}

function documentExists(record) {
  const rows = record.kitId ? listKitDocs(record.kitId) : listDocs()
  return rows.some(doc => doc.id === record.documentId)
}

function sameSource(record, source) {
  return record.provider === source.provider && record.sourceId === source.sourceId
    && record.connectedAccountId === source.connectedAccountId
    && (source.connectedAccountId !== null || record.accountLabel === source.accountLabel)
    && record.kitId === source.kitId
}

function persistSourceRevision(rows, record, source, { selected, deliverySequence } = {}) {
  let next
  const updated = replaceReviewedImportedDoc({
    documentId: record.documentId, kitId: record.kitId, text: source.text, selected,
    saveRevision: document => {
      const changedAt = new Date().toISOString()
      next = {
        ...record, sha256: source.sha256, revision: source.revision, sizeBytes: source.sizeBytes,
        lastSyncedAt: changedAt, selectedForLive: document.selected,
        ...(deliverySequence ? { deliverySequence } : {}),
        versions: [...(record.versions || []).slice(-9), { sha256: record.sha256, revision: record.revision, changedAt }],
      }
      return saveRecords(rows.map(row => row.id === record.id ? next : row))
    },
  })
  if (!updated) fail(next
    ? 'Could not save source revision metadata; the previous document was kept'
    : 'Could not persist the updated source document')
  return next
}

export async function approveSelectedSource(preview, input, { approved = false, canCommit = () => true } = {}) {
  if (!approved) fail('Explicit approval is required before importing')
  const scope = activeAccountScope()
  if (!preview || preview.accountScope !== scope) fail('Account changed since preview')
  const tracksPostingRevision = !!preview.connectedAccountId || preview.provider === 'publicjob'
  const original = tracksPostingRevision
    ? loadRecords().findLast(row => sameSource(row, preview) && documentExists(row))
    : null
  const fresh = await previewSelectedSource(input)
  if (activeAccountScope() !== scope) fail('Account changed during import')
  if (!canCommit()) return { deferred: true }
  for (const key of ['provider', 'mimeType', 'title', 'sourceId', 'accountLabel', 'connectedAccountId', 'revision', 'kitId', 'sha256']) {
    if (fresh[key] !== preview[key]) fail('Source changed since preview: ' + key)
  }
  const records = loadRecords()
  const old = records.find(row => sameSource(row, fresh) && row.sha256 === fresh.sha256 && documentExists(row))
  if (old) return { record: { ...old }, existing: true }
  if (fresh.connectedAccountId || fresh.provider === 'publicjob') {
    const current = records.findLast(row => sameSource(row, fresh) && documentExists(row))
    if (current?.id !== original?.id || current?.sha256 !== original?.sha256)
      fail('Approved source changed during import; review the latest revision and try again')
    if (current) {
      const record = persistSourceRevision(records, current, fresh, { selected: false })
      return { record, existing: false, updated: true }
    }
  }
  const retained = records.filter(documentExists)
  if (retained.length >= MAX_RECORDS) fail('Approved import limit reached; remove an import before adding another')
  const sourceType = SOURCE_TYPES[fresh.provider]
  const doc = addDoc({
    name: `[${sourceType.label}] ${fresh.title}`,
    type: sourceType.documentType || (fresh.provider === 'googlecalendar' ? 'supporting' : 'knowledge'),
    text: fresh.text, source: 'reviewed-import', selected: false, kitId: fresh.kitId,
  })
  if (!doc) fail('Document save failed; check local storage capacity')
  const record = {
    id: `imp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`,
    provider: fresh.provider, title: fresh.title, sourceId: fresh.sourceId,
    accountLabel: fresh.accountLabel, connectedAccountId: fresh.connectedAccountId,
    revision: fresh.revision,
    mimeType: fresh.mimeType, sha256: fresh.sha256, sizeBytes: fresh.sizeBytes,
    kitId: fresh.kitId, documentId: doc.id, importedAt: new Date().toISOString(),
    selectedForLive: false,
  }
  if (!saveRecords([...retained, record])) {
    if (fresh.kitId) removeKitDoc(fresh.kitId, doc.id)
    else removeDoc(doc.id)
    fail('Import metadata could not be saved; imported document rolled back')
  }
  return { record, existing: false }
}
export function removeApprovedImport(importId) {
  const records = loadRecords()
  const record = records.find(row => row.id === importId)
  if (!record) return false
  if (documentExists(record)) {
    const deleted = record.kitId ? removeKitDoc(record.kitId, record.documentId) : removeDoc(record.documentId)
    if (!deleted) fail('Document could not be deleted; import metadata was preserved')
  }
  if (!saveRecords(records.filter(row => row.id !== importId))) fail('Import metadata could not be updated')
  return true
}

export async function applyApprovedRemoteUpdate(update, { canCommit = () => true } = {}) {
  if (!update?.importId || !update?.accountId) throw new Error('Connected source identity is required')
  const scope = activeAccountScope()
  const record = loadRecords().find(x => x.id === update.importId)
  if (!record || record.connectedAccountId !== update.accountId
    || record.provider !== update.provider || record.sourceId !== update.sourceId)
    throw new Error('Remote update does not match the approved account and source')
  const current = await previewSelectedSource({
    ...update, accountLabel: record.accountLabel, connectedAccountId: record.connectedAccountId,
    kitId: record.kitId, selectedByUser: true,
  })
  if (current.sha256 !== update.sha256 || scope !== activeAccountScope())
    throw new Error('Remote content changed or account switched during verification')
  if (!canCommit()) return { deferred: true }
  // SHA-256 yields to other imports and sync passes. Persist against the current
  // ledger and compare the same import's revision before replacing its document.
  const rows = loadRecords()
  const latest = rows.find(row => row.id === record.id)
  if (!latest || !sameSource(latest, record) || latest.documentId !== record.documentId || !documentExists(latest))
    throw Object.assign(new Error('Approved import was removed or replaced during synchronization'), { code: 'source_sync_superseded' })
  const sequence = Number.isSafeInteger(update.deliverySequence) && update.deliverySequence > 0
    ? update.deliverySequence : null
  const lastSequence = latest.deliverySequence || 0
  if (sequence != null && sequence < lastSequence)
    throw Object.assign(new Error('A newer synchronization result was already applied'), { code: 'source_sync_superseded' })
  if (latest.sha256 === current.sha256) {
    if (sequence == null || sequence === lastSequence) return { unchanged: true, record: latest }
    // Advance the watermark even when reconciliation finds the old content
    // already in place. An earlier result must not undo a provider revert.
    const next = { ...latest, deliverySequence: sequence, revision: current.revision }
    if (!saveRecords(rows.map(row => row.id === latest.id ? next : row)))
      fail('Could not save reconciled source revision metadata')
    return { unchanged: true, record: next }
  }
  if (sequence === lastSequence || latest.sha256 !== record.sha256 || latest.revision !== record.revision
    || (Array.isArray(update.expectedPreviousShas) && !update.expectedPreviousShas.includes(latest.sha256)))
    throw Object.assign(new Error('A newer source revision was already applied; check the source again'), { code: 'source_sync_superseded' })
  return { unchanged: false, record: persistSourceRevision(rows, latest, current, { deliverySequence: sequence }) }
}
