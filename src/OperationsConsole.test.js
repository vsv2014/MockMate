import React from 'react'
import { renderToString } from 'react-dom/server'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { describe, expect, it, vi } from 'vitest'
import OperationsConsole from './OperationsConsole.jsx'

const renderFixture = vi.hoisted(() => ({ snapshot: null }))
vi.mock('react', async importOriginal => {
  const react = await importOriginal()
  return {
    ...react,
    useState(initial) {
      if (initial === null && renderFixture.snapshot) {
        const snapshot = renderFixture.snapshot
        renderFixture.snapshot = null
        return react.useState(snapshot)
      }
      return react.useState(initial)
    },
  }
})

const require = createRequire(import.meta.url)
const { summarizeUsage } = require('../electron/operations.cjs')
const source = readFileSync(new URL('./OperationsConsole.jsx', import.meta.url), 'utf8')

function renderUsage(rows) {
  renderFixture.snapshot = { usage: summarizeUsage(rows) }
  try { return renderToString(React.createElement(OperationsConsole)).replaceAll('<!-- -->', '') }
  finally { renderFixture.snapshot = null }
}

function refreshFixture(apiFetch) {
  const setPolicy = vi.fn()
  const activeAccountScope = () => 'synthetic-account'
  const window = { electronAPI: { readOperationsSummary: vi.fn(async () => ({ ok: true, data: {} })) } }
  const deps = { apiFetch, setPolicy, activeAccountScope, window, flushDiagnostics: vi.fn(), setReport: vi.fn(), setLoading: vi.fn(), setError: vi.fn(), setSnapshot: vi.fn() }
  const refreshSource = source.split('  async function refresh() {')[1].split('\n  useEffect')[0]
  const refresh = new Function(...Object.keys(deps), `return async function refresh() {${refreshSource}`)(...Object.values(deps))
  return { refresh, setPolicy }
}

describe('ARCH operations management UI', () => {
  it('has an explicit trace explorer and honest measured/unknown usage disclaimer', () => {
    const html = renderToString(React.createElement(OperationsConsole))
    expect(html).toContain('ARCH Operations')
    expect(html).toContain('Execution explorer')
    expect(html).toContain('Module consumption ledger')
    expect(html).toContain('Unknown provider token counts')
    expect(html).not.toContain('dangerouslySetInnerHTML')
  })

  it('clears a previously loaded ABL revision when the backend returns an unsuccessful refresh', async () => {
    const revision = { revisionDigest: 'first-revision' }
    const { refresh, setPolicy } = refreshFixture(vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ policyRevision: revision }) })
      .mockResolvedValueOnce({ ok: false, status: 503 }))

    await refresh()
    expect(setPolicy).toHaveBeenLastCalledWith(revision)
    await refresh()
    expect(setPolicy).toHaveBeenLastCalledWith(null)
  })

  it('shows unknown token counts for wholly unmeasured attempts', () => {
    const html = renderUsage([{ event: 'attempt_failed', attemptId: 'synthetic-attempt', provider: 'openai', operation: 'json' }])
    expect(html).toContain('Provider token counts unavailable')
    expect(html).toContain('1 attempts with unknown usage')
    expect(html).not.toContain('Known tokens: 0 input / 0 output')
  })

  it('preserves provider-confirmed zeros and counts partially unmeasured attempts separately', () => {
    const html = renderUsage([
      { event: 'attempt_failed', attemptId: 'synthetic-attempt', provider: 'openai', operation: 'json' },
      { event: 'request_usage', attemptId: 'synthetic-measured', provider: 'openai', operation: 'json', inputTokens: 0, outputTokens: 0 },
    ])
    expect(html).toContain('Known tokens: 0 input / 0 output')
    expect(html).toContain('1 measured provider response(s) · 1 attempts with unknown usage')
  })
})
