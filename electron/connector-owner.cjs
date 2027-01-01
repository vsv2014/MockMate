// Resolves the MockMate account id that owns connector operations.
//
// Two token kinds exist:
//  1. Local-fork tokens, signed with the local HS256 secret. These are
//     verified locally, then re-checked against the account service so a
//     revoked (password-reset) token cannot keep using connectors.
//  2. Hosted-managed tokens, signed by the hosted backend with a different
//     secret. Local verification cannot work for them, so identity is taken
//     from the account server's /auth/me response — which that server only
//     returns after validating the signature and token version itself. The
//     client therefore never trusts an unverified `sub` claim.
//
// In both paths the token file is re-read after every await and compared to
// the starting snapshot: a sign-out/account switch mid-flight fails closed.
const OWNER_RE = /^[a-zA-Z0-9._-]{1,160}$/

function fail(message) { throw new Error(message) }

function createConnectorOwnerResolver({ readSnapshot, verifyLocal, fetchIdentity } = {}) {
  if (typeof readSnapshot !== 'function' || typeof verifyLocal !== 'function' || typeof fetchIdentity !== 'function')
    fail('Connector owner resolver requires token, verification, and identity dependencies')

  function readOrFail(message) {
    try { return readSnapshot() } catch { fail(message) }
  }
  function ensureCurrent(snapshot) {
    const now = readOrFail('MockMate account session changed; sign in again')
    const before = snapshot?.bytes ? Buffer.from(snapshot.bytes) : null
    const after = now?.bytes ? Buffer.from(now.bytes) : null
    if (!before || !after || !before.equals(after))
      fail('MockMate account session changed; retry the connector action')
  }
  function identityId(identity) {
    return String(identity?.user?.id || identity?.user?._id || '')
  }

  return async function connectorOwner() {
    const snapshot = readOrFail('MockMate account session changed; sign in again')
    if (!snapshot?.token) fail('MockMate account session changed; sign in again')

    let localSub = null
    try { localSub = verifyLocal(snapshot.token) } catch { localSub = null }

    if (localSub) {
      const identity = await fetchIdentity(snapshot.token)
      if (!identity) fail('MockMate account session is not active; sign in again')
      if (identityId(identity) !== String(localSub)) fail('Signed account identity mismatch')
      ensureCurrent(snapshot)
      return String(localSub)
    }

    const identity = await fetchIdentity(snapshot.token)
    if (!identity) fail('MockMate account session is not active; sign in again')
    const hostedId = identityId(identity)
    if (!OWNER_RE.test(hostedId)) fail('Invalid signed account identity')
    ensureCurrent(snapshot)
    return hostedId
  }
}

module.exports = { createConnectorOwnerResolver, OWNER_RE }
