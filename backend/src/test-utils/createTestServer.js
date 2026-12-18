import express from 'express'

/** Start a real ephemeral route server and always close it after the fixture. */
export function createTestServer(mountPath, router, { json = true } = {}) {
  return async function withServer(fn) {
    const app = express()
    if (json) app.use(express.json())
    app.use(mountPath, router)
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
