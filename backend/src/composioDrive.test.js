import { describe, expect, it, vi } from 'vitest'
import { createComposioDriveAdapter, DRIVE_READ_ONLY_TOOLS } from './composioDrive.js'

const JD_ID = 'jdFile12345'
const NOTES_ID = 'notesFile99'
const jdText = 'Senior Frontend Engineer JD: Angular, accessibility, Hyderabad hybrid.'
const notesText = 'Project notes: led the design-system migration to Angular signals.'

function fakeClient({ status = 'ACTIVE', owner = 'owner-a', failWith = null, downloadData = null } = {}) {
  const calls = []
  const files = {
    [JD_ID]: { id: JD_ID, name: 'Senior Frontend Engineer JD', mimeType: 'application/vnd.google-apps.document', modifiedTime: '2026-12-01T00:00:00Z' },
    [NOTES_ID]: { id: NOTES_ID, name: 'Project notes.txt', mimeType: 'text/plain', modifiedTime: '2026-12-02T00:00:00Z' },
    binaryFile1: { id: 'binaryFile1', name: 'scan.pdf', mimeType: 'application/pdf', modifiedTime: '2026-12-03T00:00:00Z' },
  }
  return {
    calls,
    connectedAccounts: {
      link: vi.fn(async (userId, authConfigId, options) => {
        calls.push({ method: 'link', userId, authConfigId, options })
        return { id: 'conn_fixture_1', redirectUrl: 'https://connect.composio.dev/fixture' }
      }),
      get: vi.fn(async id => {
        calls.push({ method: 'get', id })
        return { id: 'conn_fixture_1', status, userId: owner, toolkit: { slug: 'googledrive' } }
      }),
      revoke: vi.fn(async id => { calls.push({ method: 'revoke', id }); return { status: 'REVOKED' } }),
      delete: vi.fn(async id => { calls.push({ method: 'delete', id }); return {} }),
    },
    tools: {
      execute: vi.fn(async (slug, body) => {
        calls.push({ method: 'execute', slug, body })
        if (failWith) throw failWith
        const args = body.arguments || {}
        if (slug === DRIVE_READ_ONLY_TOOLS.findFiles) {
          return { successful: true, error: null, data: { files: Object.values(files) } }
        }
        if (slug === DRIVE_READ_ONLY_TOOLS.fileMetadata) {
          const file = files[args.file_id]
          if (!file) throw new Error('404 file not found')
          return { successful: true, error: null, data: file }
        }
        if (slug === DRIVE_READ_ONLY_TOOLS.exportFile) {
          return { successful: true, error: null, data: { content: jdText } }
        }
        if (slug === DRIVE_READ_ONLY_TOOLS.downloadFile) {
          return { successful: true, error: null, data: downloadData ?? { file: { download_url: 'https://staging.example/fixture-notes' } } }
        }
        if (slug === DRIVE_READ_ONLY_TOOLS.about) {
          return { successful: true, error: null, data: { user: { emailAddress: 'owner@example.com' } } }
        }
        throw new Error('unexpected slug ' + slug)
      }),
    },
  }
}

function adapterWith(client, extra = {}) {
  return createComposioDriveAdapter({
    client, apiKey: 'server-only-fixture-key', authConfigId: 'auth_fixture_drive', ...extra,
  })
}

describe('Composio Drive server adapter', () => {
  it('links the authenticated MockMate user and returns the redirect', async () => {
    const client = fakeClient()
    const adapter = adapterWith(client)
    const link = await adapter.linkUser('owner-a')
    expect(link).toEqual({ connectionId: 'conn_fixture_1', redirectUrl: 'https://connect.composio.dev/fixture' })
    expect(client.connectedAccounts.link).toHaveBeenCalledWith('owner-a', 'auth_fixture_drive', { allowMultiple: true })
  })

  it('fails closed when the auth config is not configured server-side', async () => {
    const adapter = createComposioDriveAdapter({ client: fakeClient(), apiKey: 'x', authConfigId: '' })
    await expect(adapter.linkUser('owner-a')).rejects.toMatchObject({ statusCode: 503 })
  })

  it('lists only Docs/text files with a Drive query filter', async () => {
    const client = fakeClient()
    const adapter = adapterWith(client)
    const sources = await adapter.listSources({ userId: 'owner-a', connectedAccountId: 'conn_fixture_1', query: 'JD' })
    expect(sources.map(s => s.sourceId)).toEqual([JD_ID, NOTES_ID])
    const exec = client.calls.find(c => c.method === 'execute')
    expect(exec.slug).toBe(DRIVE_READ_ONLY_TOOLS.findFiles)
    expect(exec.body.userId).toBe('owner-a')
    expect(exec.body.connectedAccountId).toBe('conn_fixture_1')
    expect(exec.body.arguments.q).toContain("mimeType = 'application/vnd.google-apps.document'")
    expect(exec.body.arguments.q).toContain("name contains 'JD'")
  })

  it('exports a Google Doc as plain text for preview/import', async () => {
    const client = fakeClient()
    const adapter = adapterWith(client)
    const source = await adapter.readSource({ userId: 'owner-a', connectedAccountId: 'conn_1', sourceId: JD_ID })
    expect(source.text).toBe(jdText)
    expect(source.title).toBe('Senior Frontend Engineer JD')
    const slugs = client.calls.filter(c => c.method === 'execute').map(c => c.slug)
    expect(slugs).toEqual([DRIVE_READ_ONLY_TOOLS.fileMetadata, DRIVE_READ_ONLY_TOOLS.exportFile])
    const exportCall = client.calls.at(-1)
    expect(exportCall.body.arguments).toEqual({ file_id: JD_ID, mime_type: 'text/plain' })
  })

  it('downloads a plain-text file through the staged URL with a size cap', async () => {
    const client = fakeClient()
    const fetchImpl = vi.fn(async () => new Response(notesText))
    const adapter = adapterWith(client, { fetchImpl })
    const source = await adapter.readSource({ userId: 'owner-a', connectedAccountId: 'conn_1', sourceId: NOTES_ID })
    expect(source.text).toBe(notesText)
    expect(fetchImpl).toHaveBeenCalledWith('https://staging.example/fixture-notes', expect.objectContaining({ redirect: 'error' }))
  })

  it('retries once with alternate argument casing on schema-validation rejection', async () => {
    const client = fakeClient()
    const delegate = client.tools.execute.getMockImplementation()
    const seenArgs = []
    client.tools.execute.mockImplementation(async (slug, body) => {
      const args = body.arguments || {}
      seenArgs.push(args)
      if ('file_id' in args || 'mime_type' in args) {
        client.calls.push({ method: 'execute', slug, body })
        throw new Error('Validation failed: required property fileId is missing')
      }
      const mapped = { ...args }
      if (mapped.fileId) { mapped.file_id = mapped.fileId; delete mapped.fileId }
      if (mapped.mimeType) { mapped.mime_type = mapped.mimeType; delete mapped.mimeType }
      return delegate(slug, { ...body, arguments: mapped })
    })
    const adapter = adapterWith(client)
    const source = await adapter.readSource({ userId: 'owner-a', connectedAccountId: 'conn_1', sourceId: JD_ID })
    expect(source.text).toBe(jdText)
    expect(seenArgs).toEqual([
      { file_id: JD_ID }, { fileId: JD_ID },
      { file_id: JD_ID, mime_type: 'text/plain' }, { fileId: JD_ID, mimeType: 'text/plain' },
    ])
  })

  it('does not retry non-validation errors (auth failures fail fast)', async () => {
    const client = fakeClient({ failWith: new Error('401 Unauthorized: invalid API key') })
    const adapter = adapterWith(client)
    await expect(adapter.readSource({ userId: 'owner-a', connectedAccountId: 'conn_1', sourceId: JD_ID }))
      .rejects.toThrow(/not configured/)
    expect(client.calls.filter(c => c.method === 'execute')).toHaveLength(1)
  })

  it('never fetches a generic page URL (e.g. webViewLink) as if it were document text', async () => {
    const fetchImpl = vi.fn(async () => new Response('<html>drive page</html>'))
    const adapter = adapterWith(fakeClient({
      downloadData: { file: { webViewLink: 'https://drive.google.com/file/view/notes' } },
    }), { fetchImpl })
    await expect(adapter.readSource({ userId: 'owner-a', connectedAccountId: 'conn_1', sourceId: NOTES_ID }))
      .rejects.toThrow(/no readable text/)
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('uses the known-revision fast path without downloading content', async () => {
    const client = fakeClient()
    const adapter = adapterWith(client)
    const source = await adapter.readSource({
      userId: 'owner-a', connectedAccountId: 'conn_1', sourceId: JD_ID, knownRevision: '2026-12-01T00:00:00Z',
    })
    expect(source.unchanged).toBe(true)
    const slugs = client.calls.filter(c => c.method === 'execute').map(c => c.slug)
    expect(slugs).toEqual([DRIVE_READ_ONLY_TOOLS.fileMetadata])
  })

  it('rejects non-text Drive files before any export/download', async () => {
    const adapter = adapterWith(fakeClient())
    await expect(adapter.readSource({ userId: 'owner-a', connectedAccountId: 'conn_1', sourceId: 'binaryFile1' }))
      .rejects.toThrow(/Only Google Docs or plain text/)
  })

  it('verifies ACTIVE ownership and surfaces the Drive account email as label', async () => {
    const adapter = adapterWith(fakeClient())
    const result = await adapter.verifyConnection('owner-a', 'conn_fixture_1')
    expect(result).toMatchObject({ status: 'ACTIVE', label: 'owner@example.com' })
  })

  it('rejects a connection owned by a different MockMate account', async () => {
    const adapter = adapterWith(fakeClient({ owner: 'owner-b' }))
    await expect(adapter.verifyConnection('owner-a', 'conn_fixture_1')).rejects.toMatchObject({ statusCode: 403 })
    await expect(adapter.getConnection('owner-a', 'conn_fixture_1')).rejects.toMatchObject({ statusCode: 403 })
  })

  it('sanitizes SDK errors so keys and raw provider details never leak', async () => {
    const adapter = adapterWith(fakeClient({ failWith: new Error('401 Unauthorized for key sk-secret-fixture') }))
    await expect(adapter.listSources({ userId: 'owner-a', connectedAccountId: 'conn_1' }))
      .rejects.toThrow(/authorization failed/)
    await expect(adapter.listSources({ userId: 'owner-a', connectedAccountId: 'conn_1' })).rejects.not.toThrow(/sk-secret/)
  })

  it('revokes owner-checked connections and tolerates already-missing ones', async () => {
    const client = fakeClient()
    const adapter = adapterWith(client)
    await expect(adapter.revokeConnection('owner-a', 'conn_fixture_1')).resolves.toEqual({ revoked: true })
    expect(client.connectedAccounts.revoke).toHaveBeenCalledWith('conn_fixture_1')
  })
})
