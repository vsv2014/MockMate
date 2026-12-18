import { describe, it, expect, beforeEach, vi } from 'vitest'
const { apiFetchMock } = vi.hoisted(() => ({ apiFetchMock: vi.fn() }))
vi.mock('./apiClient', () => ({ apiFetch: (...args) => apiFetchMock(...args) }))
import {
  addDoc, listDocs, listKitDocs, removeDoc, removeKitDoc, removeKitDocs, inferDocType,
  getSelectedDocIds, getKitSelectedDocIds, setDocSelected, setKitDocSelected,
  setDocType, setKitDocType, filterDocsForRetrieve, DOC_TYPES,
  sampleChunksForIndex, retrieveContext, canReuseSpeculativeRag, captureRetrievalSnapshot, matchesRetrievalSnapshot,
  documentIndexStatus, prepareDocumentIndex, warmDocs, isHiddenBioDocument,
} from './docs.js'

const store = new Map()
vi.stubGlobal('localStorage', {
  getItem: k => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)) },
  removeItem: k => { store.delete(k) },
})

describe('N05: corrupt document recovery without losing original bytes', () => {
  beforeEach(() => { store.clear(); apiFetchMock.mockReset() })

  it('keeps a scoped backup before adding a document over corrupt JSON', () => {
    store.set('mm-docs::guest', '{broken private document data')
    const saved = addDoc({ name: 'New notes', type: 'knowledge', text: 'A freshly imported set of notes.' })
    expect(saved).not.toBeNull()
    expect(listDocs()).toHaveLength(1)
    expect(store.get('mm-docs-corrupt-backup-v1::guest')).toBe('{broken private document data')
  })

  it('rejects a new document when existing corruption cannot be backed up', () => {
    store.set('mm-docs::guest', '{broken private document data')
    const prev = localStorage.setItem
    localStorage.setItem = (key, value) => {
      if (key.includes('corrupt-backup')) throw new Error('quota')
      store.set(key, String(value))
    }
    try {
      const saved = addDoc({ name: 'Another document', type: 'knowledge', text: 'New notes content.' })
      expect(saved).toBeNull()
      expect(store.get('mm-docs::guest')).toBe('{broken private document data')
    } finally { localStorage.setItem = prev }
  })
})

describe('document visibility', () => {
  it('keeps reviewed public JDs selectable while hiding duplicate manual bio fields', () => {
    expect(isHiddenBioDocument({ type: 'jd', source: 'profile' }, true)).toBe(true)
    expect(isHiddenBioDocument({ type: 'jd', source: 'upload' }, true)).toBe(true)
    expect(isHiddenBioDocument({ type: 'jd', source: 'reviewed-import' }, true)).toBe(false)
    expect(isHiddenBioDocument({ type: 'resume', source: 'reviewed-import' }, true)).toBe(true)
    expect(isHiddenBioDocument({ type: 'jd', source: 'profile' }, false)).toBe(false)
  })
})

describe('inferDocType', () => {
  it('maps resume/cv/jd/knowledge filenames', () => {
    expect(inferDocType('My_Resume.pdf')).toBe('resume')
    expect(inferDocType('cv-2024.txt')).toBe('resume')
    expect(inferDocType('Acme_job_description.pdf')).toBe('jd')
    expect(inferDocType('role-jd.md')).toBe('jd')
    expect(inferDocType('architecture-knowledge.pdf')).toBe('knowledge')
    expect(inferDocType('Opptra-Pricing-Signal-Interview-Knowledge-Bank.pdf')).toBe('knowledge')
    expect(inferDocType('interview-training.md')).toBe('training')
    expect(inferDocType('notes.txt')).toBe('supporting')
  })

  it('never returns the display phrase "job description"', () => {
    expect(inferDocType('job description.pdf')).toBe('jd')
  })
})

describe('addDoc upsert + selection', () => {
  beforeEach(() => { store.clear(); apiFetchMock.mockReset() })

  it('replaces existing resume instead of appending', () => {
    addDoc({ name: 'Resume', type: 'resume', text: 'First version of my resume with enough chars' })
    addDoc({ name: 'Resume (pasted)', type: 'resume', text: 'Second version of my resume with enough chars' })
    const docs = listDocs().filter(d => d.type === 'resume')
    expect(docs).toHaveLength(1)
    expect(docs[0].chars).toBeGreaterThan(20)
    expect(docs[0].selected).toBe(true)
  })

  it('replaces existing jd instead of appending', () => {
    addDoc({ name: 'Job Description', type: 'jd', text: 'First JD text long enough to store' })
    addDoc({ name: 'Job Description', type: 'jd', text: 'Updated JD text long enough to store again' })
    expect(listDocs().filter(d => d.type === 'jd')).toHaveLength(1)
  })

  it('still appends generic documents', () => {
    addDoc({ name: 'Notes A', type: 'document', text: 'Note one with enough content here' })
    addDoc({ name: 'Notes B', type: 'document', text: 'Note two with enough content here' })
    expect(listDocs().filter(d => d.type === 'document')).toHaveLength(2)
  })

  it('marks long documents as representative retrieval coverage', () => {
    const d = addDoc({ name: 'Handbook', type: 'knowledge', text: 'x'.repeat(21000) })
    expect(d.retrievalCoverage).toBe('representative')
  })

  it('reports a storage failure instead of pretending the document was saved', () => {
    const original = localStorage.setItem
    localStorage.setItem = () => { throw new Error('quota') }
    expect(addDoc({ name: 'Too large', type: 'knowledge', text: 'content' })).toBeNull()
    localStorage.setItem = original
  })

  it('removeDoc still works after upsert', () => {
    const d = addDoc({ name: 'Resume', type: 'resume', text: 'Removable resume text with enough length' })
    removeDoc(d.id)
    expect(listDocs().filter(x => x.type === 'resume')).toHaveLength(0)
  })

  it('unchecking excludes id from getSelectedDocIds', () => {
    const a = addDoc({ name: 'A', type: 'knowledge', text: 'Knowledge bank content long enough' })
    const b = addDoc({ name: 'B', type: 'knowledge', text: 'Other knowledge content long enough' })
    setDocSelected(b.id, false)
    expect(getSelectedDocIds()).toEqual([a.id])
  })

  it('setDocType updates category', () => {
    const d = addDoc({ name: 'x.pdf', type: 'document', text: 'Some supporting material text here' })
    setDocType(d.id, 'training')
    expect(listDocs().find(x => x.id === d.id).type).toBe('training')
    expect(DOC_TYPES).toContain('training')
  })
})

describe('Kit-owned supporting documents', () => {
  beforeEach(() => { store.clear(); apiFetchMock.mockReset() })

  it('keeps Kit files out of the shared library and other Kits', () => {
    const shared = addDoc({ name: 'Shared notes', type: 'knowledge', text: 'Shared account notes for general interviews.' })
    const kitA = addDoc({ name: 'Acme architecture.md', type: 'knowledge', text: 'Acme-specific architecture notes and constraints.', kitId: 'kit-a' })
    const kitB = addDoc({ name: 'Northstar case study.pdf', type: 'supporting', text: 'Northstar-only case study and project outcomes.', kitId: 'kit-b' })

    expect(listDocs().map(doc => doc.id)).toEqual([shared.id])
    expect(listKitDocs('kit-a').map(doc => doc.id)).toEqual([kitA.id])
    expect(listKitDocs('kit-b').map(doc => doc.id)).toEqual([kitB.id])
    expect(getSelectedDocIds()).toEqual([shared.id])
    expect(getKitSelectedDocIds('kit-a')).toEqual([kitA.id])
    expect(getKitSelectedDocIds('kit-b')).toEqual([kitB.id])

    setKitDocSelected('kit-a', kitA.id, false)
    expect(getKitSelectedDocIds('kit-a')).toEqual([])
    expect(getKitSelectedDocIds('kit-b')).toEqual([kitB.id])
    expect(setKitDocSelected('kit-a', kitB.id, false)).toBeNull()
    expect(setKitDocType('kit-a', kitA.id, 'training').type).toBe('training')
    expect(listKitDocs('kit-b')[0].type).toBe('supporting')
  })

  it('scopes resume/JD upserts and deletion to the owning Kit', () => {
    const shared = addDoc({ name: 'Resume', type: 'resume', text: 'Shared profile resume with enough details to persist.' })
    const kitA = addDoc({ name: 'Resume', type: 'resume', text: 'Acme Kit resume with separate role-specific details.', kitId: 'kit-a' })
    addDoc({ name: 'Resume', type: 'resume', text: 'Northstar Kit resume with separate role-specific details.', kitId: 'kit-b' })
    const updatedKitA = addDoc({ name: 'Resume v2', type: 'resume', text: 'Updated Acme Kit resume with different details.', kitId: 'kit-a' })

    expect(updatedKitA.id).toBe(kitA.id)
    expect(listDocs().map(doc => doc.id)).toEqual([shared.id])
    expect(listKitDocs('kit-a')).toHaveLength(1)
    expect(listKitDocs('kit-a')[0].name).toBe('Resume v2')
    expect(listKitDocs('kit-b')).toHaveLength(1)

    removeKitDoc('kit-b', kitA.id)
    expect(listKitDocs('kit-a')).toHaveLength(1)
    expect(removeKitDocs('kit-a')).toBe(true)
    expect(listKitDocs('kit-a')).toEqual([])
    expect(listKitDocs('kit-b')).toHaveLength(1)
    expect(listDocs().map(doc => doc.id)).toEqual([shared.id])
  })

  it('enforces Kit ownership again at retrieval, even if an ID list is mixed', () => {
    const docs = [
      { id: 'shared', type: 'knowledge', text: 'shared' },
      { id: 'kit-a', kitId: 'kit-a', type: 'knowledge', text: 'a' },
      { id: 'kit-b', kitId: 'kit-b', type: 'knowledge', text: 'b' },
    ]
    expect(filterDocsForRetrieve(docs, { scope: 'kit', kitId: 'kit-a', docIds: ['shared', 'kit-a', 'kit-b'] }).map(doc => doc.id)).toEqual(['kit-a'])
    expect(filterDocsForRetrieve(docs, { scope: 'shared', docIds: ['shared', 'kit-a', 'kit-b'] }).map(doc => doc.id)).toEqual(['shared'])
  })

  it('retrieves only the selected Kit’s content when given mixed document IDs', async () => {
    const shared = addDoc({ name: 'Shared notes', type: 'knowledge', text: 'Shared-only context for a general interview.' })
    const kitA = addDoc({ name: 'Acme private notes', type: 'knowledge', text: 'Acme-specific architecture and project context.', kitId: 'kit-a' })
    const kitB = addDoc({ name: 'Northstar private notes', type: 'knowledge', text: 'Northstar-only product and strategy context.', kitId: 'kit-b' })
    apiFetchMock.mockImplementation(async (_path, options) => {
      const input = JSON.parse(options.body).input
      return { ok: true, json: async () => ({ vectors: input.map(() => [1, 0]), embeddingModel: 'openai:text-embedding-3-small' }) }
    })

    const result = await retrieveContext('How did you design the platform?', {
      docIds: [shared.id, kitA.id, kitB.id], kitId: 'kit-a', minScore: 0, budgetMs: 500,
    })
    expect(result).toContain('Acme private notes')
    expect(result).not.toContain('Shared notes')
    expect(result).not.toContain('Northstar private notes')
  })
})

describe('explicit durable retrieval-index readiness', () => {
  beforeEach(() => { store.clear(); apiFetchMock.mockReset() })
  const stubEmbeddings = () => apiFetchMock.mockImplementation(async (_path, options) => {
    const input = JSON.parse(options.body).input
    return { ok: true, json: async () => ({ vectors: input.map(() => [1, 0, 0]), embeddingModel: 'test:embedding' }) }
  })

  it('verifies current-revision index only after the vector projection is durably stored', async () => {
    stubEmbeddings()
    const d = addDoc({ name: 'Approved notes', type: 'knowledge', text: 'Approved source text for explicit indexing.', selected: false })
    expect(documentIndexStatus(d.id).state).toBe('needs_indexing')
    const result = await prepareDocumentIndex(d.id)
    expect(result).toMatchObject({
      state: 'ready', indexRevision: result.documentRevision,
      embeddingModel: 'test:embedding', dimensions: 3, chunkCount: 1,
    })
    expect(documentIndexStatus(d.id)).toMatchObject({ state: 'ready', documentRevision: result.indexRevision })
    expect(getSelectedDocIds()).not.toContain(d.id)
    expect(apiFetchMock).toHaveBeenCalledTimes(1)
  })

  it('never marks a memory-only index as ready after local storage quota failure', async () => {
    stubEmbeddings()
    const d = addDoc({ name: 'Notes', type: 'knowledge', text: 'This source cannot persist index vectors under quota.' })
    const previous = localStorage.setItem
    localStorage.setItem = (key, value) => {
      if (String(key).includes('mm-docs-index-v1')) throw new Error('QuotaExceededError')
      return previous(key, value)
    }
    try {
      await expect(prepareDocumentIndex(d.id)).rejects.toThrow(/not durably stored/i)
      expect(documentIndexStatus(d.id).state).toBe('needs_indexing')
    } finally { localStorage.setItem = previous }
  })

  it('never indexes a Kit-owned document through the shared-library boundary', async () => {
    stubEmbeddings()
    const d = addDoc({ name: 'Kit-only notes', type: 'knowledge', text: 'Restricted project knowledge for one kit.', kitId: 'kit-only' })
    expect(documentIndexStatus(d.id).state).toBe('missing')
    await expect(prepareDocumentIndex(d.id)).rejects.toThrow(/no longer exists/)
    expect((await prepareDocumentIndex(d.id, { kitId: 'kit-only' })).state).toBe('ready')
    expect(documentIndexStatus(d.id, { kitId: 'kit-other' }).state).toBe('missing')
  })
})

describe('filterDocsForRetrieve isolation', () => {
  it('empty docIds yields no docs', () => {
    const docs = [
      { id: '1', type: 'resume', text: 'a' },
      { id: '2', type: 'knowledge', text: 'b' },
    ]
    expect(filterDocsForRetrieve(docs, { docIds: [] })).toEqual([])
  })
  it('filters by ids and types', () => {
    const docs = [
      { id: '1', type: 'resume', text: 'a' },
      { id: '2', type: 'knowledge', text: 'b' },
      { id: '3', type: 'jd', text: 'c' },
    ]
    const out = filterDocsForRetrieve(docs, { docIds: ['1', '2', '3'], types: ['knowledge'] })
    expect(out.map(d => d.id)).toEqual(['2'])
  })
  it('treats an explicit type filter as a hard grounding boundary', () => {
    const docs = [
      { id: '1', type: 'resume', text: 'a' },
      { id: '2', type: 'supporting', text: 'b' },
    ]
    const out = filterDocsForRetrieve(docs, { docIds: ['1', '2'], types: ['knowledge'] })
    expect(out).toEqual([])
  })
})

describe('RAG privacy race: delete/replace while embed in flight (blast-radius BR-11)', () => {
  beforeEach(() => { store.clear(); apiFetchMock.mockReset() })

  const persistedIndexRaw = () => {
    const key = [...store.keys()].find(k => k.startsWith('mm-docs-index-v1'))
    return key ? store.get(key) : null
  }
  const okEmbedResponse = input => ({
    ok: true,
    json: async () => ({ vectors: input.map(() => [1, 0]), embeddingModel: 'openai:text-embedding-3-small' }),
  })

  it('excludes unselected imports from retrieval and warming even with a saved ID', async () => {
    const doc = addDoc({ name: 'Reviewed architecture notes', type: 'knowledge',
      text: 'Architecture deployment documentation with a rollout checklist.', source: 'reviewed-import', selected: false })
    apiFetchMock.mockImplementation(async (_path, options) => okEmbedResponse(JSON.parse(options.body).input))

    expect(await retrieveContext('Architecture deployment', { minScore: 0 })).toBe('')
    expect(await retrieveContext('Architecture deployment', { docIds: [doc.id], minScore: 0 })).toBe('')
    warmDocs([doc.id])
    expect(apiFetchMock).not.toHaveBeenCalled()
    expect((await prepareDocumentIndex(doc.id)).state).toBe('ready')
  })

  it('checks the current selection again before sending document text to the embedder', async () => {
    const doc = addDoc({ name: 'Approved notes', type: 'knowledge', text: 'Deployment and database migration.' })
    let finishQuery
    apiFetchMock.mockImplementation(async (_path, options) => okEmbedResponse(JSON.parse(options.body).input))
    apiFetchMock.mockImplementationOnce(() => new Promise(resolve => { finishQuery = resolve }))

    const result = retrieveContext('Database migration', { docIds: [doc.id], minScore: 0 })
    setDocSelected(doc.id, false)
    finishQuery(okEmbedResponse(['Database migration']))

    expect(await result).toBe('')
    expect(apiFetchMock).toHaveBeenCalledTimes(1)
  })

  it('does not send a later document that becomes unselected during an earlier document index', async () => {
    const first = addDoc({ name: 'First notes', type: 'knowledge', text: 'Initial deployment plan.' })
    const second = addDoc({ name: 'Second notes', type: 'knowledge', text: 'Release incident analysis.' })
    let finishFirstDocument
    apiFetchMock.mockImplementation(async (_path, options) => okEmbedResponse(JSON.parse(options.body).input))
    apiFetchMock.mockImplementationOnce(async () => okEmbedResponse(['Deployment review']))
    apiFetchMock.mockImplementationOnce(() => new Promise(resolve => { finishFirstDocument = resolve }))
    const result = retrieveContext('Deployment review', { docIds: [first.id, second.id], minScore: 0 })
    await vi.waitFor(() => expect(finishFirstDocument).toBeTypeOf('function'))
    setDocSelected(second.id, false)
    finishFirstDocument(okEmbedResponse(['Initial deployment plan.']))
    expect(await result).toContain('First notes')
    expect(apiFetchMock).toHaveBeenCalledTimes(2)
  })

  it('omits a deleted document if a provider failure triggers lexical fallback', async () => {
    const text = 'Kubernetes deployment rollback uses revision history.'
    const doc = addDoc({ name: 'Deployment notes', type: 'knowledge', text })
    let failQuery
    apiFetchMock.mockImplementationOnce(() => new Promise((_resolve, reject) => { failQuery = reject }))

    const result = retrieveContext('Kubernetes deployment rollback', { docIds: [doc.id], minScore: 0 })
    removeDoc(doc.id)
    failQuery(new Error('Embedding unavailable'))

    expect(await result).toBe('')
  })

  it('never resurrects persisted chunk text after removeDoc (stale embed resolves late)', async () => {
    const secret = 'SECRET-RESUME-RACE-TEXT ' + 'padding word '.repeat(80) // >600 chars => 2+ chunks
    const d = addDoc({ name: 'Secret_Resume.pdf', type: 'resume', text: secret })

    let resolveDocEmbed
    let docEmbedSignal
    apiFetchMock.mockImplementation((_path, options) => {
      const input = JSON.parse(options.body).input
      if (input.length === 1 && input[0] === 'Tell me about your background') {
        return Promise.resolve(okEmbedResponse(input)) // query embed resolves instantly
      }
      docEmbedSignal = options.signal
      return new Promise(resolve => { resolveDocEmbed = () => resolve(okEmbedResponse(input)) })
    })

    const retrieval = retrieveContext('Tell me about your background', { docIds: [d.id], minScore: 0, budgetMs: 8000 })
    await new Promise(r => setTimeout(r, 20)) // query embed done; document embed now pending
    expect(resolveDocEmbed).toBeTypeOf('function')

    removeDoc(d.id)          // user deletes the resume while embed is in flight
    resolveDocEmbed()        // old embed response arrives AFTER deletion
    await retrieval
    await new Promise(r => setTimeout(r, 20)) // let any (incorrect) late persist happen

    const raw = persistedIndexRaw()
    expect(raw || '{}').not.toContain('SECRET-RESUME-RACE-TEXT')
    expect(docEmbedSignal?.aborted).toBe(true) // stale in-flight request was cancelled
  })

  it('never persists old text when a resume is replaced while the old index is in flight', async () => {
    const oldText = 'OLD-PRIVATE-RESUME-TEXT ' + 'padding word '.repeat(80)
    const d = addDoc({ name: 'Resume', type: 'resume', text: oldText })

    let resolveOldEmbed
    apiFetchMock.mockImplementation((_path, options) => {
      const input = JSON.parse(options.body).input
      if (input.length === 1) return Promise.resolve(okEmbedResponse(input))
      const isOldText = input.some(t => t.includes('OLD-PRIVATE-RESUME-TEXT'))
      if (isOldText) return new Promise(resolve => { resolveOldEmbed = () => resolve(okEmbedResponse(input)) })
      return Promise.resolve(okEmbedResponse(input))
    })

    const first = retrieveContext('How do you scale systems?', { docIds: [d.id], minScore: 0, budgetMs: 8000 })
    await new Promise(r => setTimeout(r, 20)) // old document embed now pending
    expect(resolveOldEmbed).toBeTypeOf('function')

    addDoc({ name: 'Resume', type: 'resume', text: 'Brand new resume content about distributed systems and reliability engineering.' })
    resolveOldEmbed() // stale embed for the OLD text resolves after replacement
    await first
    await new Promise(r => setTimeout(r, 20))

    const raw = persistedIndexRaw()
    expect(raw || '{}').not.toContain('OLD-PRIVATE-RESUME-TEXT')
  })
})

describe('long document indexing', () => {
  it('samples the whole document instead of only its opening', () => {
    const chunks = Array.from({ length: 100 }, (_, i) => `chunk-${i}`)
    const sampled = sampleChunksForIndex(chunks, 5)
    expect(sampled).toEqual(['chunk-0', 'chunk-25', 'chunk-50', 'chunk-74', 'chunk-99'])
  })

  it('returns no grounding when every document chunk is below the relevance threshold', async () => {
    const d = addDoc({ name: 'Backend notes', type: 'knowledge', text: 'Node services and API reliability patterns.' })
    apiFetchMock.mockImplementation(async (_path, options) => {
      const input = JSON.parse(options.body).input
      const query = input.length === 1 && input[0] === 'unrelated question'
      return { ok: true, json: async () => ({ vectors: input.map(() => query ? [0, 1] : [1, 0]) }) }
    })
    const result = await retrieveContext('unrelated question', { docIds: [d.id], minScore: 0.2, budgetMs: 500 })
    expect(result).toBe('')
  })

  it('reuses speculative RAG only for the exact committed query and cancels aborted speculative requests', async () => {
    expect(canReuseSpeculativeRag(
      'How did you implement Redis streams',
      'How did you implement Redis streams in production?',
    )).toBe(false)
    expect(canReuseSpeculativeRag('How did you implement Redis streams?', 'How did you implement Redis streams?')).toBe(true)
    expect(canReuseSpeculativeRag('Why use Redis instead of Kafka?', 'Why use Kafka instead of Redis?')).toBe(false)
    expect(canReuseSpeculativeRag(
      'How did you implement Redis streams',
      'Design a URL shortener with Postgres',
    )).toBe(false)

    const d = addDoc({ name: 'Resume', type: 'resume', text: 'Implemented Redis streams and consumer groups for high throughput.' })
    const ac = new AbortController()
    ac.abort()
    apiFetchMock.mockClear()
    const cancelled = await retrieveContext('How did you implement Redis streams?', { docIds: [d.id], signal: ac.signal })
    expect(cancelled).toBe('')
    expect(apiFetchMock).not.toHaveBeenCalled()
  })

  it.each([[], [[0, 0]], [[1, null]], [[1, 0], [0, 1]]].map(vectors => ({ vectors })))('falls back to lexical evidence for malformed successful embedding response %j', async ({ vectors }) => {
    const d = addDoc({ name: 'Redis notes', type: 'knowledge', text: 'Redis streams consumer groups support acknowledgement.' })
    apiFetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ vectors }) })
    const result = await retrieveContext('Redis streams consumer groups', { docIds: [d.id], minScore: 0.2 })
    expect(result).toContain('support acknowledgement')
    expect(apiFetchMock).toHaveBeenCalledTimes(1)
  })

  it('does not persist a partial successful embedding index', async () => {
    const d = addDoc({ name: 'Redis notes', type: 'knowledge', text: 'Redis streams consumer groups acknowledge messages. '.repeat(80) })
    apiFetchMock.mockImplementation(async (_path, options) => ({
      ok: true, json: async () => ({ vectors: [[1, 0]] }),
    }))
    const result = await retrieveContext('Redis streams consumer groups', { docIds: [d.id], minScore: 0.2 })
    expect(result).toContain('acknowledge messages')
    expect(documentIndexStatus(d.id).state).toBe('needs_indexing')
  })

  it('invalidates speculative evidence after selection, same-ID replacement, and Kit changes', () => {
    const d = addDoc({ name: 'Resume', type: 'resume', text: 'Worked on Redis streams.' })
    const opts = { docIds: [d.id] }
    const snapshot = captureRetrievalSnapshot(opts)
    expect(matchesRetrievalSnapshot(snapshot, opts)).toBe(true)
    expect(matchesRetrievalSnapshot(snapshot, { ...opts, kitId: 'another-kit' })).toBe(false)
    setDocSelected(d.id, false)
    expect(matchesRetrievalSnapshot(snapshot, opts)).toBe(false)
    setDocSelected(d.id, true)
    addDoc({ name: 'Resume', type: 'resume', text: 'Worked on Kafka streams.' })
    expect(matchesRetrievalSnapshot(snapshot, opts)).toBe(false)
    removeDoc(d.id)
    expect(matchesRetrievalSnapshot(snapshot, opts)).toBe(false)
  })

  it('invalidates cached and persisted vectors when the embedding provider/model changes even if dimensions match', async () => {
    store.clear()
    apiFetchMock.mockReset()
    const d = addDoc({
      name: 'Distributed_Systems_Resume.pdf',
      type: 'resume',
      text: 'Architected Kafka event pipelines and Redis stream consumer groups handling 150k msg/sec.',
    })

    let currentEmbeddingModel = 'openai:text-embedding-3-small'
    let docEmbedCalls = 0
    apiFetchMock.mockImplementation(async (_path, options) => {
      const input = JSON.parse(options.body).input
      const isQuery = input.length === 1 && input[0].startsWith('How did you architect')
      if (!isQuery) docEmbedCalls += 1
      // Model A maps matching vectors along [1, 0]; Model B maps matching vectors along [0, 1] (same dimension = 2!)
      const vec = currentEmbeddingModel.startsWith('openai:') ? [1, 0] : [0, 1]
      return {
        ok: true,
        json: async () => ({
          vectors: input.map(() => vec),
          embeddingModel: currentEmbeddingModel,
        }),
      }
    })

    // First retrieval indexes under openai:text-embedding-3-small
    const first = await retrieveContext('How did you architect Kafka pipelines?', { docIds: [d.id], minScore: 0.2, budgetMs: 800 })
    expect(first).toContain('Kafka event pipelines')
    expect(docEmbedCalls).toBe(1)

    // Switch active embedding model to gemini:gemini-embedding-001 with identical vector dimension (2)
    // If stale [1, 0] vectors from Model A were reused against Model B's [0, 1] query vector,
    // cosine similarity would be 0 and retrieval would fail unless re-indexed!
    currentEmbeddingModel = 'gemini:gemini-embedding-001'
    const second = await retrieveContext('How did you architect Kafka pipelines?', { docIds: [d.id], minScore: 0.2, budgetMs: 800 })
    expect(second).toContain('Kafka event pipelines')
    expect(docEmbedCalls).toBe(2)
  })
})
