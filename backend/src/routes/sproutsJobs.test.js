import { describe, it, expect, vi } from 'vitest'
import express from 'express'
import { createTestServer } from '../test-utils/createTestServer.js'
import { registerSproutsJobsRoutes } from './sproutsJobs.js'
import { SPROUTS_JOB_PILOT_PATH as path } from '../../../shared/sproutsDataContract.js'

function testServer(service) {
  const router = express.Router()
  registerSproutsJobsRoutes(router, { service, requireAuth(req, res, next) {
    req.userId = req.get('X-Test-Account')
    if (req.userId) next()
    else res.status(401).json({ error: 'Authentication required.' })
  } })
  return createTestServer('/', router)
}
const request = (base, account, body) => fetch(base + path, {
  ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
  headers: { 'Content-Type': 'application/json', ...(account ? { 'X-Test-Account': account } : {}) },
})

describe('SproutsData pilot hosted routes', () => {
  it('requires auth even for the capability query and leaves default spend disabled', async () => {
    await testServer()(async base => {
      for (const body of [null, { publicRole: 'Engineer', consent: true }]) {
        const anon = await request(base, '', body)
        expect(anon.status).toBe(401)
        expect(anon.headers.get('cache-control')).toBe('no-store')
        await anon.json()
      }
      const disabled = await request(base, 'fixture-account')
      expect(await disabled.json()).toEqual({ available: false })
      const search = await request(base, 'fixture-account', { publicRole: 'Engineer', consent: true })
      expect(search.status).toBe(503)
      await search.json()
    })
  })

  it('binds a search to authenticated account and strips service diagnostics', async () => {
    const service = {
      availability: vi.fn(async () => ({ available: true })),
      search: vi.fn(async () => { throw new Error('private provider diagnostic') }),
    }
    await testServer(service)(async base => {
      const data = { publicRole: 'Engineer', consent: true }
      const response = await request(base, 'fixture-a', data)
      expect(response.status).toBe(503)
      expect(JSON.stringify(await response.json())).not.toContain('private provider')
      expect(service.search).toHaveBeenCalledWith('fixture-a', data, { signal: expect.any(AbortSignal) })
      expect(response.headers.get('cache-control')).toBe('no-store')
    })
  })
})
