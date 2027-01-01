import { afterEach, describe, expect, it, vi } from 'vitest'
import express from 'express'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { createTestServer } from '../test-utils/createTestServer.js'
import { registerReactiveResumeRoutes, REACTIVE_RESUME_PATH } from './reactiveResume.js'
import { createPartnerStoreFile } from '../partnerStore.js'
import { decryptConnectorKey } from '../partners/reactiveResume.js'

const dirs = []
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

const secret = 's'.repeat(48)
const auth = (req, res, next) => {
  req.userId = req.get('X-Test-Account')
  if (req.userId) next()
  else res.status(401).jsonResponse({ error: 'Authentication required.' })
}
const headers = account => ({ 'Content-Type': 'application/json', 'X-Test-Account': account })
const jsonResponse = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } })
const resumeData = {
  basics: { name: 'Ada Example', headline: 'Backend Engineer' },
  sections: {
    experience: {
      title: 'Experience',
      items: [{ id: 'e1', position: 'Senior Engineer', company: 'ExampleCo', period: '2024 — Present', description: 'Built APIs.' }],
    },
  },
}

function rig(fetchImpl) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mockmate-rr-'))
  dirs.push(dir)
  const store = createPartnerStoreFile(dir)
  const updateResumeText = vi.fn(async () => true)
  const router = express.Router()
  registerReactiveResumeRoutes(router, {
    requireAuth: auth, connectorStore: store, updateResumeText, secret, fetchImpl,
  })
  return { server: createTestServer('/', router), store, updateResumeText }
}

describe('Reactive Resume connector routes', () => {
  it('links with server-side verification, stores only ciphertext, previews and imports on confirm', async () => {
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(jsonResponse([{ id: 'res-1', name: 'Main', updatedAt: 'v1' }]))
      .mockResolvedValueOnce(jsonResponse({ id: 'res-1', name: 'Main', updatedAt: 'v1', data: resumeData }))
      .mockResolvedValueOnce(jsonResponse({ id: 'res-1', name: 'Main', updatedAt: 'v1', data: resumeData }))
      .mockResolvedValueOnce(jsonResponse({ id: 'res-1', name: 'Main', updatedAt: 'v1', data: resumeData }))
    const { server, store, updateResumeText } = rig(fetchImpl)
    await server(async base => {
      const linked = await fetch(`${base}${REACTIVE_RESUME_PATH}/link`, {
        method: 'POST', headers: headers('user-a'),
        body: JSON.stringify({ apiKey: 'rr_syntheticsecret' }),
      })
      expect(linked.status).toBe(201)
      expect(await linked.json()).toMatchObject({ linked: true, origin: 'https://rxresu.me', resumeCount: 1 })

      const status = await (await fetch(`${base}${REACTIVE_RESUME_PATH}/status`, { headers: headers('user-a') })).json()
      expect(status).toMatchObject({ linked: true })
      expect(JSON.stringify(status)).not.toContain('rr_synthetic')

      const stored = await store.getAccountConnector('user-a', 'reactive-resume')
      expect(stored.encryptedKey).not.toContain('rr_synthetic')
      expect(decryptConnectorKey(secret, stored.encryptedKey)).toBe('rr_syntheticsecret')

      const previewRes = await fetch(`${base}${REACTIVE_RESUME_PATH}/resumes/res-1/preview`, { headers: headers('user-a') })
      const preview = await previewRes.json()
      expect(preview.text).toContain('Senior Engineer')
      expect(updateResumeText).not.toHaveBeenCalled()

      // Stale updatedAt cannot import.
      const stale = await fetch(`${base}${REACTIVE_RESUME_PATH}/resumes/res-1/import`, {
        method: 'POST', headers: headers('user-a'),
        body: JSON.stringify({ expectedUpdatedAt: 'v0' }),
      })
      expect(stale.status).toBe(409)
      await stale.json()
      expect(updateResumeText).not.toHaveBeenCalled()

      const imported = await fetch(`${base}${REACTIVE_RESUME_PATH}/resumes/res-1/import`, {
        method: 'POST', headers: headers('user-a'),
        body: JSON.stringify({ expectedUpdatedAt: preview.updatedAt }),
      })
      expect(imported.status).toBe(200)
      expect(await imported.json()).toMatchObject({ saved: true, resumeId: 'res-1' })
      expect(updateResumeText).toHaveBeenCalledWith('user-a', expect.stringContaining('Senior Engineer'))
    })
    await store.close()
  })

  it('rejects bad keys and origins before storing anything, and unlinks cleanly', async () => {
    const fetchImpl = vi.fn().mockResolvedValueOnce(jsonResponse([{ id: 'r1', name: 'M', updatedAt: 'v1' }]))
    const { server, store } = rig(fetchImpl)
    await server(async base => {
      const badOrigin = await fetch(`${base}${REACTIVE_RESUME_PATH}/link`, {
        method: 'POST', headers: headers('user-a'),
        body: JSON.stringify({ origin: 'https://internal.example', apiKey: 'rr_syntheticsecret' }),
      })
      expect(badOrigin.status).toBe(400)
      await badOrigin.json()
      expect(await store.getAccountConnector('user-a', 'reactive-resume')).toBeNull()

      const badKey = await fetch(`${base}${REACTIVE_RESUME_PATH}/link`, {
        method: 'POST', headers: headers('user-a'),
        body: JSON.stringify({ apiKey: 'hunter2' }),
      })
      expect(badKey.status).toBe(400)
      await badKey.json()
      expect(await store.getAccountConnector('user-a', 'reactive-resume')).toBeNull()

      const ok = await fetch(`${base}${REACTIVE_RESUME_PATH}/link`, {
        method: 'POST', headers: headers('user-a'),
        body: JSON.stringify({ apiKey: 'rr_syntheticsecret' }),
      })
      expect(ok.status).toBe(201)
      await ok.json()

      const removed = await fetch(`${base}${REACTIVE_RESUME_PATH}/link`, { method: 'DELETE', headers: headers('user-a') })
      expect(await removed.json()).toMatchObject({ linked: false, removed: true })
      expect(await store.getAccountConnector('user-a', 'reactive-resume')).toBeNull()

      const missing = await fetch(`${base}${REACTIVE_RESUME_PATH}/resumes`, { headers: headers('user-a') })
      expect(missing.status).toBe(404)
      await missing.json()
    })
    await store.close()
  })
})
