import { beforeEach, describe, expect, it, vi } from 'vitest'
import { webcrypto } from 'node:crypto'
import { addDoc, listDocs, listKitDocs } from './docs.js'
import {
  approveSelectedSource, listApprovedImports, previewSelectedSource,
} from './connectedSources.js'
import { previewJobDescription } from './jobDescriptionImport.js'

const local = new Map()
const session = new Map()
const storage = map => ({
  getItem: key => map.get(key) ?? null,
  setItem: (key, value) => map.set(key, String(value)),
  removeItem: key => map.delete(key),
  get length() { return map.size },
  key: index => [...map.keys()][index] ?? null,
})
const posting = overrides => ({
  provider: 'publicjob', title: 'Platform Engineer — Acme',
  sourceId: 'https://boards.greenhouse.io/acme/jobs/4711',
  text: 'Job title: Platform Engineer\nCompany: Acme\n\nBuild reliable systems.',
  connectedAccountId: null, accountLabel: '', revision: 'rev-1',
  selectedByUser: true, kitId: 'kit-a', ...overrides,
})

beforeEach(() => {
  local.clear(); session.clear(); session.set('mm-active-account-scope', 'alice')
  vi.stubGlobal('localStorage', storage(local))
  vi.stubGlobal('sessionStorage', storage(session))
  vi.stubGlobal('crypto', webcrypto)
})

describe('reviewed public JD import', () => {
  it('requires a supported canonical URL, explicit selection, approval, and a destination Kit', async () => {
    await expect(previewSelectedSource(posting({ sourceId: 'https://example.com/job' }))).rejects.toThrow(/supported/i)
    await expect(previewSelectedSource(posting({ selectedByUser: false }))).rejects.toThrow(/Select/)
    await expect(previewSelectedSource(posting({ kitId: null }))).rejects.toThrow(/Kit/)
    await expect(previewSelectedSource(posting({ connectedAccountId: 'account-a' }))).rejects.toThrow(/public|account/i)
    const input = posting()
    const preview = await previewSelectedSource(input)
    expect(listKitDocs('kit-a')).toEqual([])
    await expect(approveSelectedSource(preview, input)).rejects.toThrow(/approval/i)
    expect(listKitDocs('kit-a')).toEqual([])
  })

  it('saves an unselected JD in the chosen Kit and deduplicates the same posting', async () => {
    const input = posting()
    const preview = await previewSelectedSource(input)
    const first = await approveSelectedSource(preview, input, { approved: true })
    expect(first.existing).toBe(false)
    expect(listDocs()).toEqual([])
    expect(listKitDocs('kit-a')).toMatchObject([{
      type: 'jd', selected: false, kitId: 'kit-a',
      name: '[Public job description] Platform Engineer — Acme',
    }])
    const again = await approveSelectedSource(await previewSelectedSource(input), input, { approved: true })
    expect(again.existing).toBe(true)
    expect(listKitDocs('kit-a')).toHaveLength(1)
    expect(listApprovedImports()).toHaveLength(1)
  })

  it('updates the same approved posting revision without replacing a user JD or duplicating documents', async () => {
    const manual = addDoc({ name: 'Job Description', type: 'jd', text: 'User-authored JD', kitId: 'kit-a' })
    const input = posting()
    const first = await approveSelectedSource(await previewSelectedSource(input), input, { approved: true })
    const changed = posting({ text: input.text + '\nOwn incident response.', revision: 'rev-2' })
    const second = await approveSelectedSource(await previewSelectedSource(changed), changed, { approved: true })
    expect(second.updated).toBe(true)
    expect(second.record.id).toBe(first.record.id)
    expect(second.record.documentId).toBe(first.record.documentId)
    expect(second.record.versions).toHaveLength(1)
    const docs = listKitDocs('kit-a')
    expect(docs).toHaveLength(2)
    expect(docs.find(doc => doc.id === manual.id)?.name).toBe('Job Description')
    expect(listApprovedImports()[0]).toMatchObject({ revision: 'rev-2', documentPresent: true })
  })

  it('keeps Kit destinations and account scopes isolated', async () => {
    const input = posting()
    await approveSelectedSource(await previewSelectedSource(input), input, { approved: true })
    await approveSelectedSource(await previewSelectedSource(posting({ kitId: 'kit-b' })), posting({ kitId: 'kit-b' }), { approved: true })
    expect(listKitDocs('kit-a')).toHaveLength(1)
    expect(listKitDocs('kit-b')).toHaveLength(1)
    session.set('mm-active-account-scope', 'bob')
    expect(listKitDocs('kit-a')).toEqual([])
    expect(listApprovedImports()).toEqual([])
    session.set('mm-active-account-scope', 'alice')
    expect(listApprovedImports()).toHaveLength(2)
  })

  it('fetches and previews outside Live without saving or making an AI request', async () => {
    const fetchImpl = vi.fn(async () => ({ ok: true, json: async () => ({ name: 'Acme', jobs: [{
      id: 4711, title: 'Platform Engineer', updated_at: 'rev-1',
      location: { name: 'Hyderabad' }, content: '<p>Build reliable systems.</p>',
    }] }) }))
    const before = listKitDocs('kit-a')
    const { input, preview } = await previewJobDescription(
      'https://boards.greenhouse.io/acme/jobs/4711', { kitId: 'kit-a', fetchImpl },
    )
    expect(fetchImpl).toHaveBeenCalledOnce()
    expect(input).toMatchObject({ provider: 'publicjob', kitId: 'kit-a', selectedByUser: true })
    expect(preview).toMatchObject({ accountScope: 'alice', sourceId: input.sourceId, selectedByUser: true })
    expect(listKitDocs('kit-a')).toEqual(before)
  })

  it('does not commit a preview if the account changes during the public fetch', async () => {
    let release
    const waiting = new Promise(resolve => { release = resolve })
    const fetchImpl = vi.fn(async () => {
      await waiting
      return { ok: true, json: async () => ({ name: 'Acme', jobs: [{
        id: 4711, title: 'Platform Engineer', content: '<p>Build reliable systems.</p>',
      }] }) }
    })
    const pending = previewJobDescription('https://boards.greenhouse.io/acme/jobs/4711', { kitId: 'kit-a', fetchImpl })
    session.set('mm-active-account-scope', 'bob')
    release()
    await expect(pending).rejects.toThrow(/Account changed/)
    expect(listKitDocs('kit-a')).toEqual([])
  })
})
