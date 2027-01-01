/**
 * Health, readiness and liveness endpoints.
 *
 * These are separate signals on purpose:
 *
 *   /livez   liveness  — the process is up and can serve requests.
 *                       Independent of the datastore on purpose: a slow or
 *                       briefly unavailable Mongo must not make an orchestrator
 *                       restart a healthy process.
 *   /health  combined  — the process is up AND the store is ready.
 *   /ready   readiness — the store is ready and the process is up.
 *
 * The container healthcheck uses /livez; the deployment readiness gate uses
 * /ready. See backend/Dockerfile, railway.toml and docs/DEPLOY_BACKEND.md.
 */
import express from 'express'

/**
 * Build the health router.
 *
 * @param {object} deps
 * @param {() => boolean} deps.isReady          Combined readiness (process + store).
 * @param {() => boolean} deps.isProcessReady    Process liveness only.
 * @param {() => string}  deps.storeMode         'mongo' | 'file' | 'starting'.
 * @param {() => boolean} [deps.isHosted]        Hosted deployment flag.
 * @param {() => number}  [deps.pid]             Process id, exposed only off-host.
 * @returns {import('express').Router}
 */
export function createHealthRouter({ isReady, isProcessReady, storeMode, isHosted = () => false, pid = () => process.pid }) {
  const router = express.Router()

  router.get('/livez', (req, res) => {
    const ok = isProcessReady() === true
    res.status(ok ? 200 : 503).json({ ok, service: 'mockmate-backend' })
  })

  router.get('/health', (req, res) => {
    const ok = isReady() === true
    res.status(ok ? 200 : 503).json({
      ok,
      service: 'mockmate-backend',
      // Expose an identity for the Electron-owned loopback probe, not on hosted
      // deployments: a public endpoint must not disclose the process id.
      ...(!isHosted() ? { pid: pid() } : {}),
    })
  })

  router.get('/ready', (req, res) => {
    const ok = isReady() === true
    res.status(ok ? 200 : 503).json({
      ok,
      store: storeMode() || 'starting',
      hosted: isHosted() === true,
    })
  })

  return router
}
