import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CODE_RUNNER_WORKER_CSP } from './codeRunnerPolicy.js'

describe('code runner and hosted CSP', () => {
  it('denies dynamic evaluation and network access in the inert worker', () => {
    expect(CODE_RUNNER_WORKER_CSP).toContain("script-src 'self'")
    expect(CODE_RUNNER_WORKER_CSP).not.toContain('unsafe-eval')
    expect(CODE_RUNNER_WORKER_CSP).toContain("connect-src 'none'")
    expect(CODE_RUNNER_WORKER_CSP).toContain("default-src 'none'")
  })

  it('enforces hosted CSP instead of merely reporting violations', () => {
    const config = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'))
    const headers = config.headers.flatMap(entry => entry.headers)
    const csp = headers.find(header => header.key === 'Content-Security-Policy')
    expect(csp).toBeDefined()
    expect(csp.value).not.toContain('unsafe-eval')
    expect(headers.some(header => header.key === 'Content-Security-Policy-Report-Only')).toBe(false)
  })
})
