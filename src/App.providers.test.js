import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'

const source = readFileSync(new URL('./App.jsx', import.meta.url), 'utf8')
const callback = source.split('const recheckProviders = useCallback(')[1].split('\n  }, [])')[0] + '\n  }'

function setup() {
  const deps = {
    apiFetch: vi.fn(),
    setNoProviders: vi.fn(),
    providerCheckRef: { current: null },
    activeAccountScope: vi.fn().mockReturnValue('account-a'),
    getAiMode: vi.fn().mockReturnValue('managed'),
  }
  const check = new Function(...Object.keys(deps), `return (${callback})`)(...Object.values(deps))
  const response = (providers, ok = true) => ({ ok, json: async () => ({ providers }) })
  return { ...deps, check, response }
}

describe('workspace provider availability', () => {
  it('confirms an answer provider separately from a successful status response', async () => {
    const h = setup()
    h.apiFetch.mockResolvedValueOnce({ ok: true, json: async () => ({ providers: [], deepgram: true }) })
      .mockResolvedValueOnce(h.response([{ id: 'openai' }]))

    await expect(h.check()).resolves.toBe(false)
    await expect(h.check()).resolves.toBe(true)
    expect(h.setNoProviders.mock.calls).toEqual([[true], [false]])
  })

  it('does not use a slow Managed result after checking BYOK', async () => {
    const h = setup()
    const managed = Promise.withResolvers()
    h.apiFetch.mockReturnValueOnce(managed.promise).mockResolvedValueOnce(h.response(['openai']))
    const earlier = h.check()
    h.getAiMode.mockReturnValue('byok')
    await h.check()
    managed.resolve(h.response([]))
    await earlier
    await new Promise(setImmediate)

    expect(h.setNoProviders.mock.calls).toEqual([[false]])
    expect(h.apiFetch.mock.calls[0][1]?.signal.aborted).toBe(true)
  })

  it('keeps the last verified availability on an HTTP or malformed response', async () => {
    const h = setup()
    h.apiFetch.mockResolvedValueOnce(h.response([], false)).mockResolvedValueOnce(h.response(null))
    await h.check()
    await h.check()
    await new Promise(setImmediate)

    expect(h.setNoProviders).not.toHaveBeenCalled()
  })

  it('ignores a successful provider response after an account switch', async () => {
    const h = setup()
    const pending = Promise.withResolvers()
    h.apiFetch.mockReturnValueOnce(pending.promise)
    const check = h.check()
    h.activeAccountScope.mockReturnValue('account-b')
    pending.resolve(h.response([]))
    await check
    await new Promise(setImmediate)
    expect(h.setNoProviders).not.toHaveBeenCalled()
  })
})
