// Desktop-side transport for the Composio Google Drive connector.
//
// The shared Composio API key never reaches the desktop: this adapter only
// calls the MockMate account server (API_BASE/connectors/composio) with the
// signed-in user's JWT. The server derives the Composio userId from that JWT
// and executes allowlisted read-only Drive tools with its own server-side key.
// The `userId` argument is accepted for interface symmetry with the gateway
// but is deliberately NEVER sent — a client-supplied userId must not be able
// to select another MockMate account's Composio connections.
const MAX_BYTES = 1024 * 1024

function fail(message) { throw new Error(message) }

function createComposioBackendAdapter({ baseUrl, getToken, fetchImpl = fetch, timeoutMs = 20000 } = {}) {
  if (!baseUrl) fail('Composio connector server URL is unavailable')
  if (typeof getToken !== 'function') fail('Composio connector requires the signed-in MockMate session')
  const base = String(baseUrl).replace(/\/+$/, '')
  async function request(path, { method = 'GET', body } = {}) {
    let token = null
    try { token = await getToken() } catch { token = null }
    if (!token) fail('Sign in to a MockMate account before using Composio connectors')
    const response = await fetchImpl(base + path, {
      method,
      headers: {
        Accept: 'application/json',
        Authorization: 'Bearer ' + token,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(timeoutMs),
      redirect: 'error',
    })
    const text = await response.text()
    if (Buffer.byteLength(text) > MAX_BYTES) fail('Composio connector response too large')
    let data = null
    try { data = text ? JSON.parse(text) : null } catch { fail('Composio connector response was not JSON') }
    if (!response.ok) fail(data?.error || ('Composio connector request failed (HTTP ' + response.status + ')'))
    return data || {}
  }
  return {
    async link() {
      return request('/connectors/composio/link', { method: 'POST', body: {} })
    },
    async getConnection({ connectionId }) {
      return request('/connectors/composio/status?connectionId=' + encodeURIComponent(connectionId || ''))
    },
    async verifyConnection({ connectedAccountId }) {
      return request('/connectors/composio/verify', { method: 'POST', body: { connectedAccountId } })
    },
    async listSources({ connectedAccountId, query = '' }) {
      const data = await request('/connectors/composio/sources?connectedAccountId='
        + encodeURIComponent(connectedAccountId || '') + '&q=' + encodeURIComponent(query || ''))
      return Array.isArray(data.sources) ? data.sources : []
    },
    async readSource({ connectedAccountId, sourceId, knownRevision = null }) {
      return request('/connectors/composio/sources/read?connectedAccountId='
        + encodeURIComponent(connectedAccountId || '')
        + '&sourceId=' + encodeURIComponent(sourceId || '')
        + (knownRevision ? '&knownRevision=' + encodeURIComponent(knownRevision) : ''))
    },
    async revokeConnection({ connectedAccountId }) {
      return request('/connectors/composio/accounts/' + encodeURIComponent(connectedAccountId || ''), { method: 'DELETE' })
    },
  }
}

module.exports = { createComposioBackendAdapter }
