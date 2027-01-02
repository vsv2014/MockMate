import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createTestServer } from '../test-utils/createTestServer.js'
import { encodeCursor } from '../../../shared/pagination.js'

const { storeMock, sessionModel, documentModel, companionModel, mode } = vi.hoisted(() => ({
  storeMock: { findUserById: vi.fn(), listCommercialRecords: vi.fn(), getUsage: vi.fn() },
  sessionModel: { countDocuments: vi.fn(), find: vi.fn() },
  documentModel: { countDocuments: vi.fn(), find: vi.fn() },
  companionModel: { countDocuments: vi.fn(), find: vi.fn() },
  mode: { value: 'mongo' },
}))

vi.mock('../store.js', () => ({
  store: () => storeMock,
  storeMode: () => mode.value,
  toSafeUser: value => ({ id: value.id, email: value.email, plan: value.plan, preferences: value.preferences }),
}))
vi.mock('../middleware/auth.js', () => ({
  requireAuth: (req, _res, next) => { req.userId = '64f000000000000000000001'; next() },
}))
vi.mock('../models/Session.js', () => ({ Session: sessionModel }))
vi.mock('../models/Document.js', () => ({ Document: documentModel }))
vi.mock('../models/LiveCompanion.js', () => ({ LiveCompanion: companionModel }))

import router from './me.export.js'

const userId = '64f000000000000000000001'
const withServer = createTestServer('/me', router)

const queryChain = rows => {
  const chain = { sort: () => chain, limit: () => chain, lean: async () => rows }
  return chain
}

const stamped = count => Array.from({ length: count }, (_, i) => ({
  _id: `0000000000000000000000${String(i).padStart(2, '0')}`,
  createdAt: new Date(Date.UTC(2026, 11, 31, 23, 59, i)).toISOString(),
}))

beforeEach(() => {
  mode.value = 'mongo'
  for (const fn of [storeMock.findUserById, storeMock.listCommercialRecords, storeMock.getUsage,
    sessionModel.countDocuments, sessionModel.find, documentModel.countDocuments, documentModel.find,
    companionModel.countDocuments, companionModel.find]) fn.mockReset()
  storeMock.findUserById.mockResolvedValue({
    id: userId, email: 'owner@example.test', plan: 'pro', preferences: {},
    resume: 'My résumé text', passwordHash: 'SECRET_HASH', resetTokenHash: 'SECRET_RESET',
    verifyTokenHash: 'SECRET_VERIFY',
  })
  sessionModel.countDocuments.mockResolvedValue(2)
  documentModel.countDocuments.mockResolvedValue(1)
  companionModel.countDocuments.mockResolvedValue(0)
})
afterEach(() => vi.restoreAllMocks())

describe('GET /me/export', () => {
  it('returns the profile, the section list and what the export cannot cover', async () => {
    await withServer(async base => {
      const res = await fetch(`${base}/me/export`)
      expect(res.status).toBe(200)
      expect(res.headers.get('cache-control')).toBe('no-store')
      const body = await res.json()
      expect(body.version).toBe(1)
      expect(body.hosted).toBe(true)
      expect(body.profile.resume).toBe('My résumé text')
      expect(body.counts).toEqual({ sessions: 2, documents: 1, companion: 0 })
      expect(body.sections.map(section => section.name).sort())
        .toEqual(['commercial', 'companion', 'documents', 'sessions', 'usage'])
      expect(body.sections.every(section => section.path?.startsWith('/me/export/'))).toBe(true)
      // The export must not be mistaken for the whole account.
      expect(body.localOnly).toEqual(expect.arrayContaining([
        'sessionHistory.desktopWeb', 'savedJobs', 'liveCheckpoints', 'byokProviderKeys', 'localRecordings',
      ]))
    })
  })

  it('never exports a credential field', async () => {
    await withServer(async base => {
      const response = await fetch(`${base}/me/export`)
      const text = await response.text()
      expect(text).not.toContain('SECRET_HASH')
      expect(text).not.toContain('SECRET_RESET')
      expect(text).not.toContain('SECRET_VERIFY')
      expect(text).not.toContain('passwordHash')
    })
  })

  it('404s for an account that no longer exists', async () => {
    storeMock.findUserById.mockResolvedValue(null)
    await withServer(async base => {
      expect((await fetch(`${base}/me/export`)).status).toBe(404)
    })
  })

  it('marks hosted sections unavailable on a file deployment', async () => {
    mode.value = 'file'
    await withServer(async base => {
      const body = await (await fetch(`${base}/me/export`)).json()
      expect(body.hosted).toBe(false)
      expect(body.sections.every(section => section.available === false)).toBe(true)
      const res = await fetch(`${base}/me/export/sessions`)
      expect(res.status).toBe(503)
      expect(await res.json()).toMatchObject({ code: 'export_store_unavailable' })
    })
  })

  it('fails closed with 503 when the store throws', async () => {
    storeMock.findUserById.mockRejectedValue(new Error('mongo down'))
    await withServer(async base => {
      expect((await fetch(`${base}/me/export`)).status).toBe(503)
    })
  })
})

describe('GET /me/export sections', () => {
  it('scopes sessions to the caller and pages only on a full page', async () => {
    const rows = stamped(100).map((row, i) => ({ ...row, mode: 'solo', transcript: [{ role: 'candidate', text: `a${i}` }] }))
    sessionModel.find.mockReturnValue(queryChain(rows))
    await withServer(async base => {
      const body = await (await fetch(`${base}/me/export/sessions`)).json()
      expect(sessionModel.find).toHaveBeenCalledWith({ user: userId })
      expect(body.sessions).toHaveLength(100)
      expect(body.sessions[0].id).toBe(rows[0]._id)
      expect(body.sessions[0]._id).toBeUndefined()
      expect(body.nextBefore).toBe(encodeCursor(rows[99]))
    })
    sessionModel.find.mockReturnValue(queryChain(stamped(3)))
    await withServer(async base => {
      const body = await (await fetch(`${base}/me/export/sessions`)).json()
      expect(body.nextBefore).toBeNull()
    })
  })

  it('applies the compound before cursor and rejects a malformed one', async () => {
    sessionModel.find.mockReturnValue(queryChain([]))
    const row = { _id: '64f000000000000000000010', createdAt: '2026-06-01T00:00:00.000Z' }
    const cursor = encodeCursor(row)
    await withServer(async base => {
      const response = await fetch(`${base}/me/export/sessions?before=${encodeURIComponent(cursor)}`)
      expect(response.status).toBe(200)
      expect(sessionModel.find.mock.calls[0][0]).toEqual({
        user: userId,
        $or: [
          { createdAt: { $lt: new Date(row.createdAt) } },
          { createdAt: new Date(row.createdAt), _id: { $lt: row._id } },
        ],
      })
      const malformed = await fetch(`${base}/me/export/sessions?before=not-a-cursor`)
      expect(malformed.status).toBe(400)
      expect(await malformed.json()).toMatchObject({ code: 'invalid_export_cursor' })
      expect(sessionModel.find).toHaveBeenCalledOnce()
    })
  })

  it('exports document text for the owning account only', async () => {
    documentModel.find.mockReturnValue(queryChain([{
      _id: 'd1', name: 'Resume', type: 'resume', chars: 4, text: 'text', createdAt: 'c', updatedAt: 'u',
    }]))
    await withServer(async base => {
      const body = await (await fetch(`${base}/me/export/documents`)).json()
      expect(documentModel.find).toHaveBeenCalledWith({ user: userId })
      expect(body.documents).toEqual([{
        id: 'd1', name: 'Resume', type: 'resume', chars: 4, text: 'text', createdAt: 'c', updatedAt: 'u',
      }])
      expect(body.nextBefore).toBeNull()
    })
  })

  it('never exports the companion pairing-code hash', async () => {
    companionModel.find.mockReturnValue(queryChain([{
      _id: 'c1', owner: userId, status: 'paired', pairedAt: 'p', snapshotRevision: 3,
      snapshot: { question: 'Q?', status: 'committed', updatedAt: 't' }, expiresAt: 'e', createdAt: 'c',
      codeHash: 'SECRET_CODE_HASH',
    }]))
    await withServer(async base => {
      const body = await (await fetch(`${base}/me/export/companion`)).json()
      expect(companionModel.find).toHaveBeenCalledWith({ owner: userId })
      expect(body.companion[0].snapshot.question).toBe('Q?')
      const text = JSON.stringify(body)
      expect(text).not.toContain('SECRET_CODE_HASH')
      expect(text).not.toContain('codeHash')
    })
  })

  it('pages commercial records through the store', async () => {
    storeMock.listCommercialRecords.mockResolvedValue(stamped(100).map(row => ({
      id: row._id, kind: 'signup', data: { source: 'landing' }, createdAt: row.createdAt,
    })))
    await withServer(async base => {
      const body = await (await fetch(`${base}/me/export/commercial`)).json()
      expect(storeMock.listCommercialRecords).toHaveBeenCalledWith({ userId, limit: 100 })
      expect(body.commercial).toHaveLength(100)
      expect(body.nextBefore).toBe(encodeCursor({ id: body.commercial[99].id, createdAt: body.commercial[99].createdAt }, 'id'))
    })
  })

  it('exports metered usage and ignores malformed periods', async () => {
    storeMock.getUsage.mockResolvedValue({ llmCalls: 3, sttSeconds: 40 })
    await withServer(async base => {
      const body = await (await fetch(`${base}/me/export/usage?periods=2026-12,bogus,2026-11`)).json()
      expect(body.usage).toEqual([
        { period: '2026-12', llmCalls: 3, sttSeconds: 40 },
        { period: '2026-11', llmCalls: 3, sttSeconds: 40 },
      ])
      expect(storeMock.getUsage).toHaveBeenLastCalledWith(userId, '2026-11')
    })
  })
})

describe('packaged export contract', () => {
  it('matches the route list the packaged Mongo smoke asserts inside the app archive', () => {
    const source = readFileSync(new URL('../../../scripts/packaged-mongo-routes-smoke.mjs', import.meta.url), 'utf8')
    const block = source.match(/const EXPORT_ROUTES = \[([\s\S]*?)\]/)
    expect(block, 'packaged smoke must declare EXPORT_ROUTES').toBeTruthy()
    const asserted = [...block[1].matchAll(/'GET (\/[^']+)'/g)].map((match) => `GET ${match[1]}`)
    const served = router.stack
      .filter((layer) => layer.route)
      .map((layer) => `${Object.keys(layer.route.methods)[0].toUpperCase()} ${layer.route.path}`)
    expect([...asserted].sort()).toEqual([...served].sort())
    expect(asserted.length).toBe(6)
  })
})
