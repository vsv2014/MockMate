import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { Router } from 'express'
import { createTestServer } from '../test-utils/createTestServer.js'
import {
  EXPORT_LIMIT_MAX,
  EXPORT_LIMIT_MESSAGE,
  EXPORT_LIMIT_WINDOW_MS,
  createExportLimiter,
} from './exportLimit.js'

const exportRouter = () => {
  const router = Router()
  router.get('/export', (_req, res) => res.json({ ok: true }))
  return router
}

const withExports = (limiter) => createTestServer('/me', limiter ? [limiter, exportRouter()] : exportRouter())

describe('account export rate limit', () => {
  it('blocks requests past the budget with the documented JSON error', async () => {
    const limiter = createExportLimiter({ max: 3 })
    await withExports(limiter)(async (base) => {
      for (let i = 0; i < 3; i += 1) {
        const response = await fetch(`${base}/me/export`)
        expect(response.status).toBe(200)
      }
      const blocked = await fetch(`${base}/me/export`)
      expect(blocked.status).toBe(429)
      expect(await blocked.json()).toEqual(EXPORT_LIMIT_MESSAGE)
      expect(blocked.headers.get('ratelimit-limit')).toBe('3')
    })
  })

  it('is a separate budget per deployment, so a page of results is not a denial', async () => {
    const first = createExportLimiter({ max: 2 })
    const second = createExportLimiter({ max: 2 })
    await withExports(first)(async (base) => {
      await fetch(`${base}/me/export`)
      await fetch(`${base}/me/export`)
      expect((await fetch(`${base}/me/export`)).status).toBe(429)
    })
    await withExports(second)(async (base) => {
      expect((await fetch(`${base}/me/export`)).status).toBe(200)
    })
  })

  it('publishes the production budget a real export run needs', () => {
    // 200 rows per page x 30 pages/minute keeps a multi-thousand-row account
    // exportable by a person while capping automated draining.
    expect(EXPORT_LIMIT_WINDOW_MS).toBe(60_000)
    expect(EXPORT_LIMIT_MAX).toBe(30)
  })

  it('is mounted in front of the export router by the server', () => {
    const source = readFileSync(new URL('../../server.js', import.meta.url), 'utf8')
    expect(source).toMatch(/app\.use\('\/me', exportLimiter, meExportRoutes\)/)
    expect(source).toMatch(/const exportLimiter = createExportLimiter\(\)/)
  })
})
