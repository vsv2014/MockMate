import { describe, it, expect } from 'vitest'
import { createHealthRouter } from './health.js'
import { createTestServer, routerFactory } from './test-utils/createTestServer.js'

/**
 * The three health signals must stay genuinely separate:
 *
 *   /livez   liveness  — process up. Independent of the datastore.
 *   /health  combined  — process up AND store ready.
 *   /ready   readiness — store ready and process up.
 *
 * The separation matters operationally: the container healthcheck uses /livez,
 * so a slow or briefly unavailable Mongo must not cause an orchestrator to
 * restart a healthy process. If /livez ever starts depending on the store,
 * that guarantee is gone — so it is asserted here.
 */
const build = ({ ready, processReady, store = 'mongo', hosted = false }) => createHealthRouter({
  isReady: () => ready,
  isProcessReady: () => processReady,
  storeMode: () => store,
  isHosted: () => hosted,
  pid: () => 4242,
})

/**
 * Serve a health router on an ephemeral port for the duration of the fixture.
 * The router is supplied per call so each case can vary the readiness signals.
 */
const serve = createTestServer('/', routerFactory(() => null), { json: false })

describe('health endpoints', () => {
  it('reports 200 on /livez when the process is up but the store is not ready', async () => {
    await serve(async base => {
      const res = await fetch(`${base}/livez`)
      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body.ok).toBe(true)
      expect(body.service).toBe('mockmate-backend')
    }, build({ ready: false, processReady: true, store: 'starting' }))
  })

  it('reports 503 on /livez before the process is ready', async () => {
    await serve(async base => {
      const res = await fetch(`${base}/livez`)
      expect(res.status).toBe(503)
    }, build({ ready: false, processReady: false }))
  })

  it('reports 503 on /health while the store is not ready', async () => {
    await serve(async base => {
      const res = await fetch(`${base}/health`)
      expect(res.status).toBe(503)
      expect((await res.json()).ok).toBe(false)
    }, build({ ready: false, processReady: true, store: 'starting' }))
  })

  it('reports 200 on /health only when both the process and the store are ready', async () => {
    await serve(async base => {
      const res = await fetch(`${base}/health`)
      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body.ok).toBe(true)
      expect(body.service).toBe('mockmate-backend')
    }, build({ ready: true, processReady: true }))
  })

  it('reports the store mode on /ready', async () => {
    await serve(async base => {
      const res = await fetch(`${base}/ready`)
      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body.store).toBe('mongo')
      expect(body.hosted).toBe(true)
    }, build({ ready: true, processReady: true, store: 'mongo', hosted: true }))
  })

  it('reports "starting" rather than an empty store mode', async () => {
    await serve(async base => {
      const body = await (await fetch(`${base}/ready`)).json()
      expect(body.store).toBe('starting')
    }, build({ ready: false, processReady: true, store: '' }))
  })

  it('exposes the pid only off-host', async () => {
    await serve(async base => {
      const body = await (await fetch(`${base}/health`)).json()
      expect(body.pid).toBe(4242)
    }, build({ ready: true, processReady: true, hosted: false }))
    await serve(async base => {
      const body = await (await fetch(`${base}/health`)).json()
      expect(body.pid).toBeUndefined()
    }, build({ ready: true, processReady: true, hosted: true }))
  })
})
