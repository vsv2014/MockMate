import express from 'express'

/**
 * Mark a value as a router *factory* — a function that receives the app and
 * returns a router. Express routers are themselves functions, so a plain
 * `typeof === 'function'` check cannot tell a router from a factory.
 * @param {(app: import('express').Express) => unknown} factory
 */
export function routerFactory(factory) {
  Object.defineProperty(factory, '__routerFactory', { value: true })
  return factory
}

/**
 * Start a real ephemeral route server and always close it after the fixture.
 *
 * `router` may be a router instance or a factory (see `routerFactory`) so a
 * test can vary the routes per invocation without duplicating the server
 * boilerplate. `withServer` also accepts a router as its second argument,
 * which takes precedence over the one given at creation time.
 */
export function createTestServer(mountPath, router, { json = true } = {}) {
  return async function withServer(fn, routerOverride) {
    const app = express()
    if (json) app.use(express.json())
    const chosen = routerOverride !== undefined ? routerOverride : router
    const mounted = chosen && chosen.__routerFactory ? chosen(app) : chosen
    if (mounted) app.use(mountPath, mounted)
    const server = await new Promise((resolve, reject) => {
      const instance = app.listen(0, '127.0.0.1')
      instance.once('error', reject)
      instance.once('listening', () => resolve(instance))
    })
    try {
      return await fn(`http://127.0.0.1:${server.address().port}`)
    } finally {
      await new Promise(resolve => server.close(resolve))
    }
  }
}
