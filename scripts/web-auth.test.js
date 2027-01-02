import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { describe, expect, it, vi } from 'vitest'
import { normalizeWebAuthOrigin, selectWebAuthOrigin, webAuthConfigPlugin, WEB_AUTH_CONFIG_ASSET } from './web-auth-config.mjs'

const webAuthSource = readFileSync(new URL('../public/auth-web.js', import.meta.url), 'utf8')
function browser({ origin = 'https://mockmate.test', configuredBase, legacyBase, metaBase } = {}) {
  const location = new URL(origin)
  const values = new Map()
  const sessionStorage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: key => values.delete(key),
  }
  const history = {
    replaceState: vi.fn((_state, _title, url) => {
      const next = new URL(url, location)
      location.pathname = next.pathname
      location.search = next.search
      location.hash = next.hash
    }),
  }
  const window = {
    location, history, MOCKMATE_WEB_AUTH_API_BASE: configuredBase, MOCKMATE_API_BASE: legacyBase,
    document: { querySelector: () => metaBase ? { content: metaBase } : null },
  }
  const fetch = vi.fn(async () => Response.json({ ok: true }))
  vm.runInNewContext(webAuthSource, { window, document: window.document, sessionStorage, URL, URLSearchParams, fetch, Error, Object })
  return { auth: window.MMAuth, fetch, values, history, location }
}

describe('static web auth backend configuration', () => {
  it('does not send credentials to an unconfigured production web origin', async () => {
    const { auth, fetch } = browser()
    expect(auth.available).toBe(false)
    await expect(auth.api('/auth/login', { method: 'POST', body: { password: 'synthetic' } }))
      .rejects.toMatchObject({ code: 'auth_not_configured' })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('uses the generated HTTPS origin and rejects redirects with credentials', async () => {
    const { auth, fetch } = browser({ configuredBase: 'https://api.mockmate.test/' })
    expect(auth.available).toBe(true)
    await auth.api('/auth/login', { method: 'POST', body: { password: 'synthetic' } })
    expect(fetch).toHaveBeenCalledExactlyOnceWith('https://api.mockmate.test/auth/login',
      expect.objectContaining({ method: 'POST', redirect: 'error', referrerPolicy: 'no-referrer' }))
  })

  it('preserves explicit safe global or meta configuration', () => {
    expect(browser({ legacyBase: 'https://legacy.mockmate.test' }).auth.API).toBe('https://legacy.mockmate.test')
    expect(browser({ metaBase: 'https://staging.mockmate.test:8443/' }).auth.API).toBe('https://staging.mockmate.test:8443')
  })

  it.each(['https://user:secret@host.test', 'https://host.test/auth', 'https://host.test/?q=secret',
    'https://host.test/#x', 'http://host.test', 'https://localhost', 'https://127.0.0.2',
    'https://host.test/..', 'javascript:alert(1)', 'https://host.test\\path'])('rejects unsafe or non-origin config %s', async base => {
    for (const input of [{ legacyBase: base }, { metaBase: base }, { configuredBase: base }]) {
      const { auth, fetch } = browser(input)
      expect(auth.available).toBe(false)
      await expect(auth.api('/auth/signup', { method: 'POST', body: { password: 'synthetic' } })).rejects.toMatchObject({ code: 'auth_not_configured' })
      expect(fetch).not.toHaveBeenCalled()
    }
  })

  it('keeps unconfigured and generated-config local pages on the device-local backend', () => {
    expect(browser({ origin: 'http://localhost:5174' }).auth.API).toBe('http://localhost:4000')
    expect(browser({ origin: 'http://127.0.0.1:3002', configuredBase: 'https://api.mockmate.test' }).auth.API).toBe('http://127.0.0.1:4000')
  })

  it('does not silently send an existing token to a different backend origin', async () => {
    const { auth, fetch, values } = browser({ configuredBase: 'https://api-b.mockmate.test' })
    values.set('mm-jwt', 'old-token')
    values.set('mm-jwt-origin', 'https://api-a.mockmate.test')
    expect(auth.token()).toBeNull()
    await auth.api('/auth/me', { auth: true })
    expect(fetch.mock.calls[0][1].headers.Authorization).toBeUndefined()
    auth.setToken('new-token')
    expect(auth.token()).toBe('new-token')
    expect(values.get('mm-jwt-origin')).toBe('https://api-b.mockmate.test')
    auth.clearToken()
    expect(auth.token()).toBeNull()
  })

  it('reports backend failure accurately without replacing a current session on candidate rejection', async () => {
    const { auth, fetch } = browser({ configuredBase: 'https://api.mockmate.test' })
    auth.setToken('current-token')
    fetch.mockResolvedValueOnce(Response.json({ error: 'Invalid token' }, { status: 401 }))
    await expect(auth.verifySession('candidate-token')).rejects.toMatchObject({ status: 401 })
    expect(auth.token()).toBe('current-token')
    fetch.mockResolvedValueOnce(new Response('Not found', { status: 404 }))
    await expect(auth.api('/auth/login', { method: 'POST' })).rejects.toMatchObject({ status: 404, message: expect.stringMatching(/account service could not be found/) })
  })

  it('exchanges and verifies a Google code after removing it from the URL', async () => {
    const { auth, fetch, history, location } = browser({ origin: 'https://mockmate.test/landing.html?code=one-time&next=%2Faccount', configuredBase: 'https://api.mockmate.test' })
    fetch.mockImplementation(async url => {
      if (String(url).endsWith('/auth/google/exchange')) return Response.json({ token: 'google-token', user: { id: 'account-a' } })
      if (String(url).endsWith('/auth/me')) return Response.json({ user: { id: 'account-a' } })
      throw new Error(`Unexpected ${url}`)
    })
    await expect(auth.consumeOAuthRedirectToken()).resolves.toMatchObject({ user: { id: 'account-a' } })
    expect(auth.token()).toBe('google-token')
    expect(location.search).toBe('?next=%2Faccount')
    expect(history.replaceState).toHaveBeenCalledBefore(fetch)
    expect(fetch.mock.calls[1][1].headers.Authorization).toBe('Bearer google-token')
  })

  it('keeps an existing browser session when Google candidate verification fails', async () => {
    const { auth, fetch } = browser({ origin: 'https://mockmate.test/landing.html?code=one-time', configuredBase: 'https://api.mockmate.test' })
    auth.setToken('current-token')
    fetch.mockImplementation(async url => String(url).endsWith('/auth/google/exchange')
      ? Response.json({ token: 'candidate-token', user: { id: 'account-b' } })
      : Response.json({ error: 'invalid' }, { status: 401 }))
    await expect(auth.consumeOAuthRedirectToken()).rejects.toMatchObject({ status: 401 })
    expect(auth.token()).toBe('current-token')
  })

  it('does not publish a callback after a newer browser auth attempt wins', async () => {
    const { auth, fetch } = browser({ origin: 'https://mockmate.test/landing.html?code=one-time', configuredBase: 'https://api.mockmate.test' })
    auth.setToken('current-token')
    const verification = Promise.withResolvers()
    let current = true
    fetch.mockImplementation(async url => {
      if (String(url).endsWith('/auth/google/exchange')) return Response.json({ token: 'stale-token' })
      if (String(url).endsWith('/auth/me')) return verification.promise
      throw new Error(`Unexpected ${url}`)
    })
    const pending = auth.consumeOAuthRedirectToken({ canCommit: () => current })
    await Promise.resolve()
    await Promise.resolve()
    current = false
    verification.resolve(Response.json({ user: { id: 'account-a' } }))
    await expect(pending).resolves.toBeNull()
    expect(auth.token()).toBe('current-token')
  })

  it('refuses to exchange when the browser cannot scrub the callback URL', async () => {
    const { auth, fetch, history } = browser({ origin: 'https://mockmate.test/landing.html?code=one-time', configuredBase: 'https://api.mockmate.test' })
    history.replaceState = undefined
    await expect(auth.consumeOAuthRedirectToken()).rejects.toThrow(/could not remove/)
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe('web callback consumers', () => {
  it('uses the verified handoff on both existing account surfaces', () => {
    for (const name of ['landing.html', 'dashboard.html']) {
      const html = readFileSync(new URL('../public/' + name, import.meta.url), 'utf8')
      expect(html).toContain('MMAuth.consumeOAuthRedirectToken')
    }
  })
})

describe('build-time web auth configuration', () => {
  it.each(['https://user:secret@host.test', 'https://host.test/auth', 'https://host.test/?q=secret', 'https://host.test/#x',
    'https://host.test/..', 'http://host.test', 'https://localhost', 'https://127.0.0.2',
    'javascript:alert(1)', 'https://host.test\\path'])('rejects %s without including it in the error', value => {
    expect(() => normalizeWebAuthOrigin(value)).toThrow(/Web auth API base must/)
  })
  it('accepts either build env alias, requires agreement, and emits only the normalized public origin', () => {
    expect(selectWebAuthOrigin({})).toBe('')
    expect(selectWebAuthOrigin({ MOCKMATE_WEB_AUTH_API_BASE: 'https://api.mockmate.test/' })).toBe('https://api.mockmate.test')
    expect(selectWebAuthOrigin({ VITE_WEB_AUTH_API_BASE: 'https://api.mockmate.test' })).toBe('https://api.mockmate.test')
    expect(() => selectWebAuthOrigin({ VITE_WEB_AUTH_API_BASE: 'https://a.test', MOCKMATE_WEB_AUTH_API_BASE: 'https://b.test' })).toThrow(/must not disagree/)
    const emitFile = vi.fn()
    webAuthConfigPlugin({ VITE_WEB_AUTH_API_BASE: 'https://api.mockmate.test/', JWT_SECRET: 'not-public' }).generateBundle.call({ emitFile })
    expect(emitFile).toHaveBeenCalledExactlyOnceWith({
      type: 'asset', fileName: WEB_AUTH_CONFIG_ASSET,
      source: 'window.MOCKMATE_WEB_AUTH_API_BASE = "https://api.mockmate.test";\n',
    })
  })
  it('loads the generated configuration before MMAuth on all static auth pages', () => {
    for (const name of ['landing.html', 'dashboard.html', 'reset.html', 'verify.html']) {
      const html = readFileSync(new URL('../public/' + name, import.meta.url), 'utf8')
      expect(html.indexOf('src="/' + WEB_AUTH_CONFIG_ASSET + '"')).toBeGreaterThanOrEqual(0)
      expect(html.indexOf('src="/' + WEB_AUTH_CONFIG_ASSET + '"')).toBeLessThan(html.indexOf('src="auth-web.js"'))
    }
  })
})
