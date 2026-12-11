import { afterEach, expect, it, vi } from 'vitest'
import { approveSelectedSource, previewSelectedSource } from '../src/lib/connectedSources.js'
import { getSelectedDocIds, retrieveContext, setDocSelected } from '../src/lib/docs.js'

const { apiFetch } = vi.hoisted(() => ({ apiFetch: vi.fn() }))
vi.mock('../src/lib/apiClient', () => ({ apiFetch }))

function storage() {
  const values = new Map()
  return {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: key => values.delete(key),
    get length() { return values.size },
    key: index => [...values.keys()][index] ?? null,
  }
}

afterEach(() => vi.unstubAllGlobals())

it('grounds Live retrieval in explicitly enabled reviewed imports when embeddings are unavailable', async () => {
  vi.stubGlobal('localStorage', storage())
  vi.stubGlobal('sessionStorage', storage())
  sessionStorage.setItem('mm-active-account-scope', 'offline-reviewed-context-owner')
  const notes = {
    provider: 'github',
    connectedAccountId: 'fixture-account',
    sourceId: 'example/notes:rollback.md',
    title: 'Deployment notes',
    text: 'Kubernetes rollback uses release revision history.',
    selectedByUser: true,
  }
  const request = vi.fn().mockRejectedValue(new Error('Connector unavailable'))
  vi.stubGlobal('window', { electronAPI: { connectors: { request } } })
  apiFetch.mockRejectedValue(new Error('Embedding provider unavailable'))
  const { record } = await approveSelectedSource(await previewSelectedSource(notes), notes, { approved: true })
  const question = 'Kubernetes rollback release revision history'
  const retrieveSelected = () => retrieveContext(question, { docIds: getSelectedDocIds(), kitId: null })

  expect(await retrieveSelected()).toBe('')
  expect(apiFetch).not.toHaveBeenCalled()

  setDocSelected(record.documentId, true)
  expect(getSelectedDocIds()).toEqual([record.documentId])
  expect(await retrieveSelected()).toContain(notes.text)
  expect(apiFetch).toHaveBeenCalledTimes(1)
  expect(apiFetch.mock.calls[0][0]).toMatch(/embed/)
  expect(request).not.toHaveBeenCalled()
})
