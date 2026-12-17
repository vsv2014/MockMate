const crypto = require('node:crypto')

const VALID_SCOPE = /^[a-zA-Z0-9._-]{1,160}$/
const DEFAULT_OFFLINE_GRACE_MS = 5 * 60_000
const TRANSIENT_REMOTE_FAILURES = new Set([
  'recording_auth_network_unavailable',
  'recording_auth_service_unavailable',
])
const tokenFingerprint = token => crypto.createHash('sha256').update(String(token)).digest('hex')

function tokenExpiresAt(token) {
  try {
    const payload = String(token).split('.')[1]
    if (!payload) return null
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
    const expiry = Number(claims?.exp)
    return Number.isFinite(expiry) && expiry > 0 ? expiry * 1000 : null
  } catch { return null }
}

function validIdentity(identity) {
  return identity && typeof identity.scope === 'string' && VALID_SCOPE.test(identity.scope)
}

function createRecordingAuthorizer({
  readSnapshot,
  verifyLocalToken,
  verifyRemoteToken,
  getRevision = () => 0,
  onIdentity = () => {},
  now = Date.now,
  remoteCacheMs = 20_000,
  offlineGraceMs = DEFAULT_OFFLINE_GRACE_MS,
} = {}) {
  if (typeof readSnapshot !== 'function' || typeof verifyLocalToken !== 'function'
    || typeof verifyRemoteToken !== 'function') throw new Error('recording_authorizer_configuration_invalid')

  const remoteCache = new Map()

  async function resolveSnapshot(snapshot, { forceRemote = false } = {}) {
    const token = snapshot?.token
    if (token == null) return { scope: 'guest', kind: 'guest', fingerprint: null }
    if (typeof token !== 'string' || !token.trim()) return null
    const fingerprint = tokenFingerprint(token)

    let localIdentity = null
    try { localIdentity = verifyLocalToken(token) } catch {}
    if (validIdentity(localIdentity) && localIdentity.scope !== 'guest') return { ...localIdentity, kind: 'local', fingerprint }

    const cached = remoteCache.get(fingerprint)
    const currentTime = Number(now())
    if (!forceRemote && cached && currentTime >= cached.verifiedAt
      && currentTime - cached.verifiedAt < remoteCacheMs
      && (cached.tokenExpiry == null || currentTime < cached.tokenExpiry)) return cached.identity

    let hostedIdentity = null
    let remoteFailure = null
    try { hostedIdentity = await verifyRemoteToken(token) }
    catch (error) { remoteFailure = error }
    if (validIdentity(hostedIdentity) && hostedIdentity.scope !== 'guest') {
      const identity = { ...hostedIdentity, kind: 'hosted', fingerprint }
      const verifiedAt = Number(now())
      const tokenExpiry = tokenExpiresAt(token)
      const graceExpiry = verifiedAt + Math.max(0, Number(offlineGraceMs) || 0)
      const offlineUntil = tokenExpiry == null ? graceExpiry : Math.min(graceExpiry, tokenExpiry)
      remoteCache.set(fingerprint, { identity, verifiedAt, tokenExpiry, offlineUntil })
      while (remoteCache.size > 8) remoteCache.delete(remoteCache.keys().next().value)
      return identity
    }

    if (remoteFailure && TRANSIENT_REMOTE_FAILURES.has(remoteFailure.code)) {
      // A recent successful server check may bridge a brief network/service
      // outage, but only for the same exact token, in this process, and never
      // beyond its JWT expiry or the short offline grace period.
      const fallbackTime = Number(now())
      if (!forceRemote && cached && fallbackTime < cached.offlineUntil) return cached.identity
      return null
    }

    // A definitive rejection or malformed identity invalidates the cached
    // grant immediately; an outage must not make a revoked token usable.
    remoteCache.delete(fingerprint)
    return null
  }

  async function resolveToken(token, options) {
    return resolveSnapshot({ token: token == null ? null : String(token) }, options)
  }

  async function authorize(scope) {
    if (typeof scope !== 'string' || !VALID_SCOPE.test(scope)) return null
    const revision = getRevision()
    let snapshot
    try { snapshot = readSnapshot() } catch { return null }
    const identity = await resolveSnapshot(snapshot)
    if (!validIdentity(identity) || identity.scope !== scope) return null
    let current
    try { current = readSnapshot() } catch { return null }
    if (revision !== getRevision() || current?.token !== snapshot?.token) return null
    try { onIdentity(identity) } catch {}

    return {
      scope,
      revision,
      kind: identity.kind,
      async isCurrent() {
        if (revision !== getRevision()) return false
        let latest
        try { latest = readSnapshot() } catch { return false }
        const currentIdentity = await resolveSnapshot(latest)
        if (!validIdentity(currentIdentity) || currentIdentity.scope !== scope) return false
        let after
        try { after = readSnapshot() } catch { return false }
        if (revision !== getRevision() || after?.token !== latest?.token) return false
        try { onIdentity(currentIdentity) } catch {}
        return true
      },
    }
  }

  return { authorize, resolveSnapshot, resolveToken, clearCache: () => remoteCache.clear() }
}

module.exports = { createRecordingAuthorizer, tokenFingerprint, validIdentity }
