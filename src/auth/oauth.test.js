import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const storage = new Map()
const fetchMock = vi.fn()

function browserWindow(code = 'one-time-code') {
  const location = { search: code ? `?code=${encodeURIComponent(code)}&next=%2Faccount` : '', pathname: '/', hash: '' }
  const history = {
    replaceState: vi.fn((_state, _title, url) => {
      location.search = url.includes('?') ? url.slice(url.indexOf('?')) : ''
    }),
  }
  return { location, history }
}

async function loadApi(window) {
  vi.resetModules()
  vi.stubGlobal('window', window)
  vi.stubGlobal('fetch', fetchMock)
  vi.stubGlobal('sessionStorage', {
    getItem: key => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, String(value)),
    removeItem: key => storage.delete(key),
  })
  return import('./api.js')
}

describe('Google redirect handoff', () => {
  beforeEach(() => { fetchMock.mockReset(); storage.clear() })
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

  it('scrubs the code before exchange and verifies the candidate before storing it', async () => {
    const window = browserWindow()
    const events = []
    window.history.replaceState.mockImplementation((_state, _title, url) => {
      events.push(['scrub', url])
      window.location.search = url.includes('?') ? url.slice(url.indexOf('?')) : ''
    })
    fetchMock.mockImplementation(async (url, options) => {
      events.push([String(url), options?.headers?.Authorization])
      if (String(url).endsWith('/auth/google/exchange')) {
        return Response.json({ token: 'google-token', user: { id: 'account-a' } })
      }
      if (String(url).endsWith('/auth/me')) return Response.json({ user: { id: 'account-a' } })
      throw new Error(`Unexpected ${url}`)
    })
    const api = await loadApi(window)

    await expect(api.consumeOAuthRedirectToken()).resolves.toBe('google-token')
    expect(events[0]).toEqual(['scrub', '/?next=%2Faccount'])
    expect(events[1][0]).toMatch(/\/auth\/google\/exchange$/)
    expect(events[2]).toEqual([expect.stringMatching(/\/auth\/me$/), 'Bearer google-token'])
    expect(window.location.search).toBe('?next=%2Faccount')
    expect(await api.getToken()).toBe('google-token')
    expect(events[0][1]).not.toContain('google-token')
  })

  it('does not replace a current session when candidate verification fails', async () => {
    const window = browserWindow()
    fetchMock.mockImplementation(async url => {
      if (String(url).endsWith('/auth/google/exchange')) return Response.json({ token: 'candidate-token', user: { id: 'account-b' } })
      if (String(url).endsWith('/auth/me')) return Response.json({ error: 'invalid' }, { status: 401 })
      throw new Error(`Unexpected ${url}`)
    })
    const api = await loadApi(window)
    await api.setToken('current-token')

    await expect(api.consumeOAuthRedirectToken()).resolves.toBeNull()
    expect(await api.getToken()).toBe('current-token')
  })

  it('does not publish a callback after its attempt is no longer current', async () => {
    const window = browserWindow()
    let current = true
    fetchMock.mockImplementation(async url => {
      if (String(url).endsWith('/auth/google/exchange')) return Response.json({ token: 'stale-token', user: { id: 'account-a' } })
      if (String(url).endsWith('/auth/me')) {
        current = false
        return Response.json({ user: { id: 'account-a' } })
      }
      throw new Error(`Unexpected ${url}`)
    })
    const api = await loadApi(window)

    await expect(api.consumeOAuthRedirectToken({ canCommit: () => current })).resolves.toBeNull()
    expect(await api.getToken()).toBeNull()
  })

  it('does not exchange a code when the address bar cannot be scrubbed', async () => {
    const window = browserWindow()
    window.history.replaceState = undefined
    const api = await loadApi(window)

    await expect(api.consumeOAuthRedirectToken()).resolves.toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(await api.getToken()).toBeNull()
  })
})
