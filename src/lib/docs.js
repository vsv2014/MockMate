// Client-side document RAG. Source files/text live in account-scoped local storage.
// Session selection: each doc has `selected` (default true). Kit docs also carry an owner Kit ID;
// retrieval requires both selected IDs and that owner ID, while shared sessions exclude Kit docs.
import { apiFetch } from './apiClient'
import { chunkText, topK, lexicalTopK, groundingBlock } from '../../shared/retrieval.js'
import { getDocThreshold } from './aiSettings'
import { diagnostic } from './diagnostics'
import { activeAccountScope, getScopedItem, setScopedItem } from './accountScope'
import { readScopedArrayWithRecovery } from './storageRecovery'

// Retrieval deadline is independent of Live prefetch debounce.
const DEFAULT_RETRIEVAL_BUDGET_MS = 2_000
const KEY = 'mm-docs'
const CORRUPT_DOCS_BACKUP_KEY = 'mm-docs-corrupt-backup-v1'
const INDEX_STORAGE_KEY = 'mm-docs-index-v1'
export const MAX_INDEX_CHUNKS_PER_DOC = 40
export const LONG_DOC_CHARS = 20000

export function sampleChunksForIndex(chunks, max = MAX_INDEX_CHUNKS_PER_DOC) {
  if (!Array.isArray(chunks) || chunks.length <= max) return Array.isArray(chunks) ? chunks : []
  if (max <= 1) return chunks.slice(0, Math.max(0, max))
  return Array.from({ length: max }, (_, i) => chunks[Math.round(i * (chunks.length - 1) / (max - 1))])
}

const save = d => {
  try {
    if (!readScopedArrayWithRecovery(KEY, CORRUPT_DOCS_BACKUP_KEY).writable) return false
    return setScopedItem(KEY, JSON.stringify(d))
  } catch { return false }
}

const load = () => {
  ensureCurrentScope()
  try {
    const { items: raw } = readScopedArrayWithRecovery(KEY, CORRUPT_DOCS_BACKUP_KEY)
    let dirty = false
    const docs = raw.map(d => {
      if (!d || typeof d !== 'object') return d
      if ((d.type === 'document' || !d.type) && inferDocType(d.name) === 'knowledge') { dirty = true; return { ...d, type: 'knowledge' } }
      if ((d.type === 'document' || !d.type) && inferDocType(d.name) === 'jd') { dirty = true; return { ...d, type: 'jd' } }
      return d
    }).filter(Boolean)
    if (dirty) save(docs)
    return docs
  } catch { return [] }
}

export const DOC_TYPES = ['resume', 'jd', 'knowledge', 'supporting', 'training', 'document']
export const DOC_TYPE_LABELS = {
  resume: 'Resume', jd: 'Job description', knowledge: 'Knowledge bank',
  supporting: 'Supporting', training: 'Training', document: 'Other',
}

export function inferDocType(name = '') {
  const n = String(name).toLowerCase()
  if (/resume|cv/.test(n)) return 'resume'
  if (/job|jd|descrip/.test(n)) return 'jd'
  if (/knowledge|knowledge[-_ ]?bank|\bkb\b|architecture|runbook|wiki|assignment/.test(n)) return 'knowledge'
  if (/train(ing)?|course|prep|study/.test(n)) return 'training'
  if (/support|supplement|extra|\bnotes?\b/.test(n)) return 'supporting'
  return 'document'
}
export function normalizeDocType(type) {
  const t = String(type || 'document').toLowerCase()
  return DOC_TYPES.includes(t) ? t : 'document'
}

/** Hide duplicate manual bio fields, but keep approved public JDs selectable. */
export function isHiddenBioDocument(doc, hideBioTypes = false) {
  if (!hideBioTypes) return false
  return doc?.type === 'resume'
    || (doc?.type === 'jd' && doc?.source !== 'reviewed-import')
}

function toMeta(d) {
  return {
    id: d.id, name: d.name, type: d.type, source: d.source || 'local', addedAt: d.addedAt,
    ...(d.kitId ? { kitId: d.kitId } : {}),
    chars: (d.text || '').length,
    retrievalCoverage: (d.text || '').length > LONG_DOC_CHARS ? 'representative' : 'full',
    selected: d.selected !== false,
  }
}

function belongsToScope(doc, kitId = null) {
  return kitId
    ? String(doc?.kitId || '') === String(kitId)
    : !doc?.kitId
}

export function listDocs() { return load().filter(doc => !doc.kitId).map(toMeta) }
export function listKitDocs(kitId) {
  if (!kitId) return []
  return load().filter(doc => belongsToScope(doc, kitId)).map(toMeta)
}
// Account export: the raw local records, text included. `listDocs` deliberately
// strips text for the UI, so an export built from it would name a document the
// user cannot read back. Newest first, bounded by character budget: anything
// over the budget is reported in `omitted`, never dropped silently.
export const EXPORT_DOC_CHAR_BUDGET = 2_000_000

export function exportLocalDocs({ maxChars = EXPORT_DOC_CHAR_BUDGET } = {}) {
  const ordered = load().slice().sort((a, b) => String(b?.addedAt || '').localeCompare(String(a?.addedAt || '')))
  const docs = []
  let used = 0
  let omitted = 0
  let omittedChars = 0
  for (const doc of ordered) {
    if (!doc || typeof doc !== 'object') continue
    const chars = (doc.text || '').length
    if (used + chars > maxChars) { omitted += 1; omittedChars += chars; continue }
    used += chars
    docs.push({
      id: doc.id, name: doc.name, type: doc.type, source: doc.source || 'local',
      ...(doc.kitId ? { kitId: doc.kitId } : {}),
      addedAt: doc.addedAt ?? null, selected: doc.selected !== false,
      chars, text: doc.text || '',
    })
  }
  return { schemaVersion: 1, storageKey: KEY, docs, omitted, omittedChars, budgetChars: maxChars }
}

export function getSelectedDocIds() { return load().filter(d => !d.kitId && d.selected !== false).map(d => d.id) }
export function getKitSelectedDocIds(kitId) {
  if (!kitId) return []
  return load().filter(d => belongsToScope(d, kitId) && d.selected !== false).map(d => d.id)
}

function setDocSelectedInScope(kitId, id, selected) {
  const docs = load(); const i = docs.findIndex(d => d.id === id && belongsToScope(d, kitId))
  if (i < 0) return null
  docs[i] = { ...docs[i], selected: !!selected }
  if (!save(docs)) return null
  if (!selected) cancelDocIndex(id)
  return toMeta(docs[i])
}

export function setDocSelected(id, selected) { return setDocSelectedInScope(null, id, selected) }
export function setKitDocSelected(kitId, id, selected) {
  return kitId ? setDocSelectedInScope(kitId, id, selected) : null
}

function setDocTypeInScope(kitId, id, type) {
  const docs = load(); const i = docs.findIndex(d => d.id === id && belongsToScope(d, kitId))
  if (i < 0) return null
  docs[i] = { ...docs[i], type: normalizeDocType(type) }
  invalidateDocIndex(id)
  return save(docs) ? toMeta(docs[i]) : null
}

export function setDocType(id, type) { return setDocTypeInScope(null, id, type) }
export function setKitDocType(kitId, id, type) {
  return kitId ? setDocTypeInScope(kitId, id, type) : null
}

function inferredSource(name, source) {
  if (source) return source
  return /\(pasted\)/i.test(String(name || '')) ? 'profile' : 'upload'
}

export function addDoc({ name, type = 'document', text, selected = true, source, kitId } = {}) {
  if (!text || !String(text).trim()) return null
  const docs = load(); const body = String(text); const t = normalizeDocType(type); const src = inferredSource(name, source)
  const ownerKitId = kitId ? String(kitId) : null
  const inScope = doc => belongsToScope(doc, ownerKitId)
  // Reviewed imports are independent provenance records. In particular, a new
  // public JD must never replace a user-authored or previously imported JD.
  const upsert = (t === 'resume' || t === 'jd') && src !== 'reviewed-import'
  if (upsert) {
    const profileIndex = docs.findIndex(d => inScope(d) && d.type === t && (d.source || inferredSource(d.name)) === 'profile')
    const uploadedIndex = docs.findIndex(d => inScope(d) && d.type === t && (d.source || inferredSource(d.name)) !== 'profile')
    const i = src === 'profile' ? profileIndex : (uploadedIndex >= 0 ? uploadedIndex : profileIndex)
    if (src === 'profile' && uploadedIndex >= 0 && profileIndex < 0) return toMeta(docs[uploadedIndex])
    if (i >= 0) {
      const prev = docs[i]
      if (src === 'profile' && (prev.source || inferredSource(prev.name)) !== 'profile') return toMeta(prev)
      // Replacing a resume/JD invalidates the OLD persisted vectors too (privacy),
      // including any in-flight indexing task for the old text (same doc id is reused).
      invalidateDocIndex(prev.id)
      const doc = { ...prev, name: name || prev.name || 'Untitled', text: body, type: t, source: src, selected: selected !== false, addedAt: new Date().toISOString() }
      docs[i] = doc
      return save(docs) ? toMeta(doc) : null
    }
  }
  const doc = {
    id: `d${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`,
    name: name || 'Untitled', type: t, text: body, source: src, selected: selected !== false,
    ...(ownerKitId ? { kitId: ownerKitId } : {}),
    addedAt: new Date().toISOString(),
  }
  docs.push(doc)
  return save(docs) ? toMeta(doc) : null
}

function removeDocFromScope(kitId, id) {
  const docs = load()
  const target = docs.find(doc => doc.id === id && belongsToScope(doc, kitId))
  if (!target) return save(docs)
  const ok = save(docs.filter(doc => !(doc.id === id && belongsToScope(doc, kitId))))
  if (ok) {
    // Privacy: persisted vectors contain original chunk text. Removing an attachment
    // also purges its cached index and cancels any in-flight embedding task.
    invalidateDocIndex(id)
  }
  return ok
}

export function replaceReviewedImportedDoc({ documentId, kitId = null, text, title, selected, saveRevision } = {}) {
  if (!documentId || typeof text !== 'string' || !text.trim()) return null
  const docs = load()
  const index = docs.findIndex(doc => doc.id === documentId
    && (doc.kitId || null) === (kitId || null) && doc.source === 'reviewed-import')
  if (index < 0) return null
  const prev = docs[index]
  docs[index] = { ...prev, name: title || prev.name, text, addedAt: new Date().toISOString(),
    ...(typeof selected === 'boolean' ? { selected } : {}) }
  if (!save(docs)) return null
  const meta = toMeta(docs[index])
  if (saveRevision && !saveRevision(meta)) {
    docs[index] = prev
    if (!save(docs)) {
      invalidateDocIndex(documentId)
      throw new Error('Could not restore the previous source document after a storage failure')
    }
    return null
  }
  invalidateDocIndex(documentId)
  return meta
}

export function removeDoc(id) { return removeDocFromScope(null, id) }
export function removeKitDoc(kitId, id) {
  return kitId ? removeDocFromScope(kitId, id) : false
}
export function removeKitDocs(kitId) {
  if (!kitId) return false
  const docs = load()
  const removed = docs.filter(doc => belongsToScope(doc, kitId))
  if (!removed.length) return true
  const ids = new Set(removed.map(doc => doc.id))
  const ok = save(docs.filter(doc => !belongsToScope(doc, kitId)))
  if (ok) for (const id of ids) invalidateDocIndex(id)
  return ok
}

export function documentSignature(text = '') {
  const s = String(text)
  let a = 2166136261, b = 2246822519
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    a ^= c; a = Math.imul(a, 16777619) >>> 0
    b ^= c + i; b = Math.imul(b, 3266489917) >>> 0
  }
  return `${s.length}:${a.toString(36)}:${b.toString(36)}`
}

const indexCache = new Map()
const indexInFlight = new Map()
// Privacy race guard (blast-radius review round 4): deleting/replacing a document
// cannot cancel a promise that is already awaiting /api/embed. A generation counter
// (bumped on every invalidation) plus per-task AbortControllers let stale tasks
// detect that they are obsolete and refuse to persist removed private text.
const indexGeneration = new Map()
const indexAbort = new Map()

// The underlying account-scoped localStorage is isolated, but these in-memory
// maps used to be keyed by document ID alone and survived account switching.
// A delayed /api/embed could also finish after sign-out and write a previous
// account's chunk text into the newly active account's vector-cache key.
let cacheAccountScope = activeAccountScope()
let cacheScopeEpoch = 0

function ensureCurrentScope() {
  const currentScope = activeAccountScope()
  if (currentScope !== cacheAccountScope) {
    cacheAccountScope = currentScope
    cacheScopeEpoch += 1
    for (const controller of indexAbort.values()) {
      try { controller.abort(new DOMException('Account switched during embedding', 'AbortError')) } catch {}
    }
    indexAbort.clear()
    indexCache.clear()
    indexInFlight.clear()
    indexGeneration.clear()
  }
  return { scope: cacheAccountScope, epoch: cacheScopeEpoch }
}

function assertCurrentScope(expected) {
  const current = ensureCurrentScope()
  if (expected.scope !== current.scope || expected.epoch !== current.epoch) {
    throw new DOMException('Account changed while document retrieval was running', 'AbortError')
  }
}

function cancelDocIndex(id) {
  ensureCurrentScope()
  indexGeneration.set(id, (indexGeneration.get(id) || 0) + 1)
  const ctrl = indexAbort.get(id)
  if (ctrl) {
    try { ctrl.abort(new DOMException('Document index invalidated', 'AbortError')) } catch {}
    indexAbort.delete(id)
  }
  indexInFlight.delete(id)
}

function invalidateDocIndex(id) {
  cancelDocIndex(id)
  indexCache.delete(id)
  removePersistedIndexEntry(id)
}

function resolvePayloadEmbeddingModel(payload = {}) {
  if (payload?.embeddingModel) return String(payload.embeddingModel)
  if (payload?.provider && payload?.model) return `${payload.provider}:${payload.model}`
  if (payload?.model) return String(payload.model)
  return 'default'
}

function loadPersistedIndexEntry(docId, sig, expectedEmbeddingModel = null) {
  try {
    const raw = JSON.parse(getScopedItem(INDEX_STORAGE_KEY, '{}') || '{}')
    const entry = raw?.[docId]
    if (
      entry &&
      entry.sig === sig &&
      Array.isArray(entry.chunks) &&
      entry.dimensions > 0 &&
      entry.chunks[0]?.vector?.length === entry.dimensions &&
      validVectors(entry.chunks.map(c => c?.vector)) &&
      entry.embeddingModel &&
      (!expectedEmbeddingModel || entry.embeddingModel === expectedEmbeddingModel)
    ) {
      return entry
    }
  } catch {}
  return null
}

function removePersistedIndexEntry(docId) {
  try {
    const raw = JSON.parse(getScopedItem(INDEX_STORAGE_KEY, '{}') || '{}')
    if (!(docId in raw)) return
    delete raw[docId]
    setScopedItem(INDEX_STORAGE_KEY, JSON.stringify(raw))
  } catch {}
}

// localStorage quotas are byte-based, not document-count-based; entries embed full
// chunk text + dense float vectors, so enforce an approximate serialized budget.
const PERSISTED_INDEX_BYTE_BUDGET = 4_000_000

function persistIndexEntry(docId, entry) {
  try {
    const raw = JSON.parse(getScopedItem(INDEX_STORAGE_KEY, '{}') || '{}')
    const keys = Object.keys(raw)
    if (keys.length > 24) delete raw[keys[0]]
    raw[docId] = entry
    let serialized = JSON.stringify(raw)
    const orderedKeys = Object.keys(raw)
    // Evict oldest entries until under budget (never evict the one just written).
    let i = 0
    while (serialized.length > PERSISTED_INDEX_BYTE_BUDGET && i < orderedKeys.length - 1) {
      if (orderedKeys[i] !== docId) delete raw[orderedKeys[i]]
      i += 1
      serialized = JSON.stringify(raw)
    }
    const persistedOk = setScopedItem(INDEX_STORAGE_KEY, serialized)
    if (!persistedOk) {
      // setScopedItem swallows storage errors and returns false — check the flag,
      // not an exception, so quota failures are never silent.
      console.warn('[docs] persisted vector cache write failed (storage quota or unavailable); continuing in-memory only')
      diagnostic('rag', 'persisted_cache_write_failed', { docId, bytes: serialized.length }, 'warn')
    }
  } catch {}
}

function buildLexicalItems(docs) {
  const out = []
  for (const doc of docs) {
    const chunks = sampleChunksForIndex(chunkText(doc.text, { size: 600, overlap: 100 }))
    for (const text of chunks) {
      out.push({ text, doc: doc.name, type: normalizeDocType(doc.type), docId: doc.id })
    }
  }
  return out
}

function validVectors(vectors) {
  const dimensions = vectors[0]?.length
  return Number.isInteger(dimensions) && dimensions > 0 && vectors.every(vector =>
    Array.isArray(vector) && vector.length === dimensions &&
    vector.every(value => typeof value === 'number' && Number.isFinite(value)) &&
    vector.some(value => value !== 0))
}

async function embed(texts, signal) {
  const startedAt = performance.now(); const inputCount = Array.isArray(texts) ? texts.length : 0
  const r = await apiFetch('/api/embed', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ input: texts }), signal,
  })
  if (!r.ok) {
    diagnostic('rag', 'embedding_failed', { status: r.status, inputCount, durationMs: Math.round(performance.now() - startedAt) }, 'warn')
    throw new Error(`embed ${r.status}`)
  }
  const payload = await r.json(); const vectors = payload?.vectors
  // HTTP success is not evidence of a complete, usable embedding result.
  if (!Array.isArray(vectors) || vectors.length !== inputCount || !validVectors(vectors)) {
    diagnostic('rag', 'embedding_invalid_response', { inputCount, vectorCount: Array.isArray(vectors) ? vectors.length : 0 }, 'warn')
    throw new Error('Invalid embedding response')
  }
  const embeddingModel = resolvePayloadEmbeddingModel(payload)
  Object.defineProperty(vectors, 'embeddingModel', { value: embeddingModel, enumerable: false })
  diagnostic('rag', 'embedding_completed', { inputCount, vectorCount: vectors.length, dimensions: vectors[0]?.length || 0, embeddingModel, durationMs: Math.round(performance.now() - startedAt) })
  return vectors
}

/**
 * Durable readiness is determined from the current document text and the
 * persisted vector projection, not an in-memory promise or successful HTTP 200.
 * A locally imported document may be usable via lexical fallback without
 * having a confirmed embedding index.
 */
export function documentIndexStatus(documentId, { kitId = null } = {}) {
  const doc = load().find(item => item.id === documentId && belongsToScope(item, kitId))
  if (!doc) return { state: 'missing' }
  const signature = documentSignature(doc.text)
  const entry = loadPersistedIndexEntry(doc.id, signature)
  if (!entry || !entry.chunks.length ||
      !validVectors(entry.chunks.map(c => c?.vector))) {
    return { state: 'needs_indexing', documentId, documentRevision: signature }
  }
  return {
    state: 'ready', documentId, documentRevision: signature,
    indexRevision: entry.sig, embeddingModel: entry.embeddingModel,
    chunkCount: entry.chunks.length, dimensions: entry.dimensions,
  }
}

/** User-initiated reindexing; never part of connector polling or Live setup. */
export async function prepareDocumentIndex(documentId, { kitId = null, signal } = {}) {
  const origin = ensureCurrentScope()
  const doc = load().find(item => item.id === documentId && belongsToScope(item, kitId))
  if (!doc) throw new Error('Approved source document no longer exists')
  await indexOne(doc, signal, false)
  assertCurrentScope(origin)
  const status = documentIndexStatus(documentId, { kitId })
  if (status.state !== 'ready')
    throw new Error('Embedding index is not durably stored. Check API access and device storage, then retry.')
  return status
}

export function warmDocs(docIds, { kitId } = {}) {
  ensureCurrentScope()
  const docs = filterDocs(load(), { docIds, scope: kitId ? 'kit' : 'shared', kitId })
  if (docs.length) ensureIndexed(docs).catch(() => {})
}
function filterDocs(docs, { docIds, types, scope, kitId } = {}) {
  let out = docs.filter(doc => doc.selected !== false)
  if (scope === 'shared') out = out.filter(d => !d.kitId)
  else if (scope === 'kit') out = out.filter(d => belongsToScope(d, kitId))
  if (Array.isArray(docIds)) { const allow = new Set(docIds.map(String)); out = out.filter(d => allow.has(String(d.id))) }
  if (Array.isArray(types) && types.length) { const allowT = new Set(types.map(normalizeDocType)); out = out.filter(d => allowT.has(normalizeDocType(d.type))) }
  return out
}

async function indexOne(doc, signal, force = false, expectedEmbeddingModel = null) {
  const origin = ensureCurrentScope()
  const sig = documentSignature(doc.text)
  const cached = indexCache.get(doc.id)
  if (
    !force &&
    cached?.sig === sig &&
    cached?.embeddingModel &&
    (!expectedEmbeddingModel || cached.embeddingModel === expectedEmbeddingModel)
  ) {
    return cached
  }
  if (!force) {
    const persisted = loadPersistedIndexEntry(doc.id, sig, expectedEmbeddingModel)
    if (persisted) {
      indexCache.set(doc.id, persisted)
      return persisted
    }
  }
  const existing = indexInFlight.get(doc.id)
  if (!force && existing) return existing
  const generationAtStart = indexGeneration.get(doc.id) || 0
  const ctrl = new AbortController()
  const superseded = indexAbort.get(doc.id)
  if (superseded) {
    try { superseded.abort(new DOMException('Superseded by a newer index task', 'AbortError')) } catch {}
  }
  indexAbort.set(doc.id, ctrl)
  const onExternalAbort = () => ctrl.abort(signal?.reason || new DOMException('Aborted', 'AbortError'))
  if (signal) {
    if (signal.aborted) ctrl.abort(signal.reason || new DOMException('Aborted', 'AbortError'))
    else signal.addEventListener('abort', onExternalAbort, { once: true })
  }
  const task = (async () => {
    try {
      const allChunks = chunkText(doc.text, { size: 600, overlap: 100 })
      const chunks = sampleChunksForIndex(allChunks)
      const vectors = chunks.length ? await embed(chunks, ctrl.signal) : []
      if (ctrl.signal.aborted) throw ctrl.signal.reason || new DOMException('Aborted', 'AbortError')
      assertCurrentScope(origin)
      // Stale-task guards: the document may have been deleted, replaced, or
      // account-purged while the embed request was in flight. Never write
      // removed/private text back into the cache or storage in that case.
      if ((indexGeneration.get(doc.id) || 0) !== generationAtStart) {
        throw new DOMException('Index invalidated while embedding was in flight', 'AbortError')
      }
      const current = load().find(d => d.id === doc.id)
      if (!current || documentSignature(current.text) !== sig) {
        throw new DOMException('Document removed or changed during indexing', 'AbortError')
      }
      const embeddingModel = vectors?.embeddingModel || expectedEmbeddingModel || 'default'
      const entry = {
        sig,
        dimensions: vectors[0]?.length || 0,
        embeddingModel,
        chunks: chunks.map((text, i) => ({ text, vector: vectors[i] || [] })),
      }
      assertCurrentScope(origin)
      indexCache.set(doc.id, entry)
      persistIndexEntry(doc.id, entry)
      return entry
    } finally {
      if (signal) signal.removeEventListener('abort', onExternalAbort)
      if (indexAbort.get(doc.id) === ctrl) indexAbort.delete(doc.id)
    }
  })().finally(() => { if (indexInFlight.get(doc.id) === task) indexInFlight.delete(doc.id) })
  indexInFlight.set(doc.id, task)
  return task
}

async function ensureIndexed(docs, { signal, force = false, expectedEmbeddingModel = null } = {}) {
  const origin = ensureCurrentScope()
  const generations = docs.map(doc => indexGeneration.get(doc.id))
  const all = []
  for (const [i, doc] of docs.entries()) {
    if (signal?.aborted) throw signal.reason || new DOMException('Aborted', 'AbortError')
    assertCurrentScope(origin)
    if (indexGeneration.get(doc.id) !== generations[i]) continue
    const entry = await indexOne(doc, signal, force, expectedEmbeddingModel)
    for (const c of entry.chunks) {
      if (c.vector?.length) {
        all.push({
          text: c.text,
          vector: c.vector,
          dimensions: entry.dimensions,
          embeddingModel: entry.embeddingModel || 'default',
          doc: doc.name,
          type: normalizeDocType(doc.type),
          docId: doc.id,
        })
      }
    }
  }
  return all
}

/** Speculative results are preparation, not authoritative evidence for a revised query. */
export function canReuseSpeculativeRag(specQuery = '', committedQuery = '') {
  const a = String(specQuery || '').trim()
  const b = String(committedQuery || '').trim()
  return Boolean(a && a === b)
}

/** In-memory exact snapshot; never log or persist the selected document content. */
export function captureRetrievalSnapshot({ docIds, types, kitId } = {}) {
  const owner = ensureCurrentScope()
  const docs = filterDocs(load(), { docIds, types, kitId, scope: kitId ? 'kit' : 'shared' })
  return {
    owner, kitId: kitId || null, threshold: getDocThreshold(),
    docs: docs.map(({ id, text, name, type }) => ({ id, text, name, type })),
  }
}

export function matchesRetrievalSnapshot(snapshot, opts) {
  if (!snapshot) return false
  const current = captureRetrievalSnapshot(opts)
  return snapshot.owner.scope === current.owner.scope
    && snapshot.owner.epoch === current.owner.epoch
    && snapshot.kitId === current.kitId && snapshot.threshold === current.threshold
    && snapshot.docs.length === current.docs.length
    && snapshot.docs.every((doc, i) => {
      const next = current.docs[i]
      return doc.id === next.id && doc.text === next.text && doc.name === next.name && doc.type === next.type
    })
}

export async function retrieveContext(question, { k = 4, minScore, budgetMs = DEFAULT_RETRIEVAL_BUDGET_MS, docIds, types, kitId, signal: externalSignal } = {}) {
  const origin = ensureCurrentScope()
  if (!question || !String(question).trim()) return ''
  if (externalSignal?.aborted) return ''
  if (Array.isArray(docIds) && docIds.length === 0) return ''
  // A Kit retrieval is restricted twice: by its selected IDs and by owner Kit.
  // Non-Kit interviews can only retrieve from the shared library, never Kit files.
  const scope = kitId ? 'kit' : 'shared'
  const docs = filterDocs(load(), { docIds, types, scope, kitId })
  if (!docs.length) return ''
  const initialIds = docs.map(doc => doc.id)
  const currentDocs = () => filterDocs(load(), { docIds: initialIds, types, scope, kitId })
  const threshold = typeof minScore === 'number' ? minScore : getDocThreshold()
  const lexicalFallback = () => groundingBlock(
    lexicalTopK(question, buildLexicalItems(currentDocs()), { k, minScore: Math.max(0.28, threshold) }),
  )
  const startedAt = performance.now(); const ac = new AbortController(); let timeoutId
  const onExternalAbort = () => {
    clearTimeout(timeoutId)
    ac.abort(externalSignal?.reason || new DOMException('Speculative RAG cancelled', 'AbortError'))
  }
  if (externalSignal) externalSignal.addEventListener('abort', onExternalAbort, { once: true })
  diagnostic('rag', 'retrieval_started', { documentCount: docs.length, requestedK: k, threshold, budgetMs })
  const timeout = new Promise(resolve => { timeoutId = setTimeout(() => { ac.abort(new DOMException('RAG deadline exceeded', 'AbortError')); diagnostic('rag', 'retrieval_timed_out', { documentCount: docs.length, budgetMs, durationMs: Math.round(performance.now() - startedAt) }, 'warn'); resolve('') }, budgetMs) })
  const work = (async () => {
    const qvList = await embed([question], ac.signal)
    assertCurrentScope(origin)
    const [qv] = qvList || []
    const queryEmbeddingModel = qvList?.embeddingModel || 'default'
    if (externalSignal?.aborted) return ''
    if (!qv?.length) return lexicalFallback()
    let sources = currentDocs()
    if (!sources.length) return ''
    let items = await ensureIndexed(sources, { signal: ac.signal, expectedEmbeddingModel: queryEmbeddingModel })
    assertCurrentScope(origin)
    if (items.some(item => item.vector?.length && (item.vector.length !== qv.length || item.embeddingModel !== queryEmbeddingModel))) {
      sources = currentDocs()
      for (const doc of sources) indexCache.delete(doc.id)
      items = await ensureIndexed(sources, { signal: ac.signal, force: true, expectedEmbeddingModel: queryEmbeddingModel })
      assertCurrentScope(origin)
    }
    if (!items.length || items.some(item => item.vector?.length && (item.vector.length !== qv.length || item.embeddingModel !== queryEmbeddingModel))) {
      diagnostic('rag', 'retrieval_dimension_mismatch', { queryDimensions: qv.length, queryEmbeddingModel, documentCount: docs.length }, 'warn')
      return lexicalFallback()
    }
    const indexedDocs = new Map(sources.map(doc => [doc.id, doc]))
    const currentIds = new Set(currentDocs().filter(doc => {
      const indexed = indexedDocs.get(doc.id)
      return indexed && indexed.text === doc.text && indexed.type === doc.type && indexed.name === doc.name
    }).map(doc => doc.id))
    const chunks = topK(qv, items.filter(item => currentIds.has(item.docId)), { k, minScore: threshold, queryText: question })
    diagnostic('rag', 'retrieval_completed', { documentCount: docs.length, indexedChunkCount: items.length, hitCount: chunks.length, maxScore: chunks.length ? Number(Math.max(...chunks.map(c => c.score)).toFixed(3)) : 0, minScore: chunks.length ? Number(Math.min(...chunks.map(c => c.score)).toFixed(3)) : 0, durationMs: Math.round(performance.now() - startedAt) })
    return chunks.length ? groundingBlock(chunks) : lexicalFallback()
  })().catch(e => {
    if (externalSignal?.aborted || activeAccountScope() !== origin.scope) return ''
    if (e?.name !== 'AbortError') diagnostic('rag', 'retrieval_failed', { reason: e?.name || 'error', durationMs: Math.round(performance.now() - startedAt) }, 'warn')
    return lexicalFallback()
  })
  const result = await Promise.race([work, timeout])
  clearTimeout(timeoutId)
  if (activeAccountScope() !== origin.scope) {
    ac.abort(new DOMException('Account changed during retrieval', 'AbortError'))
    return ''
  }
  if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort)
  if (externalSignal?.aborted) return ''
  if (result) return result
  // If embedding timed out, fall back to instant lexical retrieval so live answers still stay grounded.
  if (ac.signal.aborted) {
    return lexicalFallback()
  }
  return result
}

export function filterDocsForRetrieve(docs, opts) { return filterDocs(docs, opts) }
