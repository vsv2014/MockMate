import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createErrorHandler, httpErrorStatus } from './errorHandler.js'

// logEvent routes over IPC when process.send exists (desktop forks and
// Vitest workers alike); mask it to exercise the hosted stream routing.
const realSend = process.send
beforeEach(() => { process.send = undefined })
afterEach(() => {
  process.send = realSend
  vi.restoreAllMocks()
})

function mockRes() {
  return {
    headersSent: false,
    statusCode: null,
    body: null,
    status(code) { this.statusCode = code; return this },
    json(payload) { this.body = payload; return this },
  }
}
const req = { method: 'GET', path: '/thing' }

describe('httpErrorStatus', () => {
  it('honors valid 4xx/5xx statuses and defaults everything else to 500', () => {
    expect(httpErrorStatus(Object.assign(new Error('x'), { status: 403 }))).toBe(403)
    expect(httpErrorStatus(Object.assign(new Error('x'), { statusCode: 503 }))).toBe(503)
    expect(httpErrorStatus(new Error('x'))).toBe(500)
    expect(httpErrorStatus(Object.assign(new Error('x'), { status: 200 }))).toBe(500)
    expect(httpErrorStatus(undefined)).toBe(500)
  })
})

describe('createErrorHandler', () => {
  it('logs 5xx once to stderr as structured JSON and hides internals', () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    const res = mockRes()
    createErrorHandler()(new Error('db exploded at /secret/path'), req, res, () => {})
    expect(res.statusCode).toBe(500)
    expect(res.body).toEqual({ error: 'Internal Server Error' })
    expect(errSpy).toHaveBeenCalledTimes(1)
    expect(logSpy).not.toHaveBeenCalled()
    expect(JSON.parse(errSpy.mock.calls[0][0])).toMatchObject({
      level: 'error', component: 'http', event: 'unhandled_error', status: 500, method: 'GET', path: '/thing',
    })
  })

  it('passes client-error messages through without an error log (CORS 403 shape)', () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = mockRes()
    const error = Object.assign(new Error('CORS origin is not allowed'), { status: 403 })
    createErrorHandler()(error, req, res, () => {})
    expect(res.statusCode).toBe(403)
    expect(res.body).toEqual({ error: 'CORS origin is not allowed' })
    expect(errSpy).not.toHaveBeenCalled()
  })

  it('delegates to next when headers were already sent', () => {
    const res = mockRes()
    res.headersSent = true
    const error = new Error('late failure')
    const next = vi.fn()
    createErrorHandler()(error, req, res, next)
    expect(next).toHaveBeenCalledWith(error)
    expect(res.statusCode).toBeNull()
  })
})
