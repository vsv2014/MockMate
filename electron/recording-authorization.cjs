const crypto = require('node:crypto')

const VALID_SCOPE = /^[a-zA-Z0-9._-]{1,160}$/
const tokenFingerprint = token => crypto.createHash('sha256').update(String(token)).digest('hex')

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
    if (!forceRemote && cached && now() - cached.verifiedAt < remoteCacheMs) return cached.identity

    let hostedIdentity = null
    try { hostedIdentity = await verifyRemoteToken(token) } catch {}
    if (!validIdentity(hostedIdentity) || hostedIdentity.scope === 'guest') return null
    const identity = { ...hostedIdentity, kind: 'hosted', fingerprint }
    remoteCache.set(fingerprint, { identity, verifiedAt: now() })
    while (remoteCache.size > 8) remoteCache.delete(remoteCache.keys().next().value)
    return identity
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
