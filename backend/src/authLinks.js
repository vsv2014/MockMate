// URL construction for credentials sent through email and OAuth redirects.
// Keep this separate from the route handlers so query/fragment handling and
// unsafe URL rejection are covered by deterministic tests.

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1'])

export function appendQueryParameter(raw, name, value) {
  const url = new URL(String(raw))
  url.searchParams.set(String(name), String(value))
  return url.toString()
}

export function makeAuthEmailLink(raw, parameter, token, { requireHttps = false, allowLoopbackHttp = true } = {}) {
  const url = new URL(String(raw))
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw Object.assign(new Error('Auth link base must be an HTTP(S) URL without credentials'), { code: 'AUTH_LINK_INVALID' })
  }
  // Hosted configuration permits loopback HTTP for local staging, but never
  // permits an insecure non-loopback email link. The caller can tighten this
  // further for a production deployment.
  const loopback = LOOPBACK_HOSTS.has(url.hostname)
  if (requireHttps && (loopback ? !allowLoopbackHttp : url.protocol !== 'https:')) {
    throw Object.assign(new Error('Auth link base must use HTTPS and disallow loopback when required'), { code: 'AUTH_LINK_INVALID' })
  }
  return appendQueryParameter(url, parameter, token)
}
