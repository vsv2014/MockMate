// Build-time public web configuration. This is an origin, never an API key,
// URL credential, path or query; only the normalized value is emitted.
export const WEB_AUTH_ENV_KEYS = ['VITE_WEB_AUTH_API_BASE', 'MOCKMATE_WEB_AUTH_API_BASE']
export const WEB_AUTH_CONFIG_ASSET = 'assets/mockmate-web-auth-config.js'

export function normalizeWebAuthOrigin(raw) {
  const value = String(raw || '').trim()
  if (!value) return ''
  // Check the supplied shape before URL normalization (e.g. /.. -> /).
  if (!/^https:\/\/[^/?#@\\\s]+\/?$/i.test(value)) throw new Error('Web auth API base must be a bare HTTPS origin')
  let url
  try { url = new URL(value) } catch { throw new Error('Web auth API base must be a valid HTTPS origin') }
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash
    || /^(?:localhost\.?|.*\.localhost\.?|127\.|0\.0\.0\.0$|\[::1\]$)/i.test(url.hostname)) {
    throw new Error('Web auth API base must be a non-loopback HTTPS origin without userinfo, path, query or fragment')
  }
  return url.origin
}

export function selectWebAuthOrigin(env = {}) {
  const configured = WEB_AUTH_ENV_KEYS.map(key => normalizeWebAuthOrigin(env[key])).filter(Boolean)
  if (new Set(configured).size > 1) throw new Error('VITE_WEB_AUTH_API_BASE and MOCKMATE_WEB_AUTH_API_BASE must not disagree')
  return configured[0] || ''
}

export function webAuthConfigSource(origin) {
  return `window.MOCKMATE_WEB_AUTH_API_BASE = ${JSON.stringify(normalizeWebAuthOrigin(origin))};\n`
}

export function webAuthConfigPlugin(env = {}) {
  const source = webAuthConfigSource(selectWebAuthOrigin(env))
  return {
    name: 'mockmate-web-auth-config',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        if (String(request.url || '').split('?')[0] !== '/' + WEB_AUTH_CONFIG_ASSET) return next()
        response.setHeader('Content-Type', 'application/javascript; charset=utf-8')
        response.setHeader('Cache-Control', 'no-store')
        response.end(source)
      })
    },
    generateBundle() {
      // Vite's public pages are copied byte-for-byte; emit only this generated asset.
      this.emitFile({ type: 'asset', fileName: WEB_AUTH_CONFIG_ASSET, source })
    },
  }
}
