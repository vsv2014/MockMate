import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { withRequestTrace, currentRequestTrace, requestTraceId, logEvent, rerouteConsoleWarn } from './traceContext.js'

describe('request trace isolation', () => {
  it('accepts only opaque safe identifiers', () => {
    expect(requestTraceId({ headers: { 'x-mockmate-request-id': 'api_test_123' } })).toBe('api_test_123')
    expect(requestTraceId({ headers: { 'x-mockmate-request-id': 'Bearer secret /\\ user@example.com' } })).toMatch(/^req_[a-f0-9]{32}$/)
  })
  it('isolates concurrent async provider requests without leaking context', async () => {
    const events = await Promise.all(['first', 'second'].map(id => withRequestTrace({
      headers: { 'x-mockmate-request-id': id },
    }, async () => {
      await new Promise(resolve => setTimeout(resolve, id === 'first' ? 12 : 1))
      return currentRequestTrace().requestId
    })))
    expect(events).toEqual(['first', 'second'])
    expect(currentRequestTrace()).toBeNull()
  })
})

// logEvent must keep warn/info off stderr (hosted collectors such as Railway
// tag stderr lines as errors) while genuine errors stay on stderr. Vitest
// fork workers expose process.send (the desktop IPC branch), so mask it to
// exercise the hosted/local stream routing.
describe('logEvent stream routing', () => {
  const realSend = process.send
  const realWarn = console.warn
  beforeEach(() => { process.send = undefined })
  afterEach(() => {
    process.send = realSend
    console.warn = realWarn
    vi.restoreAllMocks()
  })

  it('sends warn/info to stdout and error to stderr as structured JSON', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    logEvent('warn', 'backend', 'managed_mode_notice', { message: 'careful' })
    logEvent('info', 'backend', 'booted')
    logEvent('error', 'backend', 'fatal_thing', { message: 'boom' })
    expect(log).toHaveBeenCalledTimes(2)
    expect(err).toHaveBeenCalledTimes(1)
    expect(JSON.parse(log.mock.calls[0][0])).toMatchObject({ level: 'warn', component: 'backend', event: 'managed_mode_notice', message: 'careful' })
    expect(JSON.parse(err.mock.calls[0][0])).toMatchObject({ level: 'error', component: 'backend', event: 'fatal_thing', message: 'boom' })
  })

  it('includes the request id inside a traced request', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    await withRequestTrace({ headers: { 'x-mockmate-request-id': 'req_test_1' } }, async () => {
      logEvent('info', 'svc', 'evt')
    })
    expect(JSON.parse(log.mock.calls[0][0]).requestId).toBe('req_test_1')
  })

  it('reroutes library warn calls to structured stdout (idempotent)', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    rerouteConsoleWarn()
    const rerouted = console.warn
    rerouteConsoleWarn()
    expect(console.warn).toBe(rerouted)
    console.warn('slow down', new Error('kaput'))
    const row = JSON.parse(log.mock.calls[0][0])
    expect(row).toMatchObject({ level: 'warn', component: 'console', event: 'library_warning' })
    expect(row.message).toContain('slow down')
    expect(row.message).toContain('kaput')
  })
})
