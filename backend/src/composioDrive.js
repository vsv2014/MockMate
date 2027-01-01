// Server-side Composio adapter for read-only Google Drive imports.
//
// The shared Composio project API key (COMPOSIO_API_KEY) and the Google Drive
// auth-config id (COMPOSIO_GOOGLEDRIVE_AUTH_CONFIG_ID) live ONLY in this
// backend's environment. They are never sent to the renderer or shipped in the
// desktop installer. The Electron gateway reaches this adapter over the
// MockMate backend HTTP API with the signed-in user's JWT; the Composio
// `userId` is always that authenticated MockMate account id, never a
// client-supplied value.
//
// Only read-only Drive tools are allowlisted. No other tool slug can be
// executed through this adapter, regardless of caller input.

export const DRIVE_READ_ONLY_TOOLS = Object.freeze({
  findFiles: 'GOOGLEDRIVE_FIND_FILE',
  fileMetadata: 'GOOGLEDRIVE_GET_FILE_METADATA',
  exportFile: 'GOOGLEDRIVE_EXPORT_GOOGLE_WORKSPACE_FILE',
  downloadFile: 'GOOGLEDRIVE_DOWNLOAD_FILE',
  about: 'GOOGLEDRIVE_GET_ABOUT',
})

export const MAX_DRIVE_TEXT_BYTES = 250 * 1024
const DOC_MIME = 'application/vnd.google-apps.document'
const TEXT_MIME = 'text/plain'
const DRIVE_ID_RE = /^[A-Za-z0-9_-]{8,160}$/

const clean = (value, max = 300) => String(value ?? '').trim().slice(0, max)
function failure(message, statusCode = 502) {
  return Object.assign(new Error(message), { statusCode })
}
function sanitizeError(error) {
  const message = String(error?.message || '')
  if (/COMPOSIO_API_KEY|NoAPIKey|api key/i.test(message)) return failure('Composio connector is not configured on this server', 503)
  if (/401|403|unauthorized|access_token|token expired|revoked/i.test(message))
    return failure('Google Drive authorization failed or expired; reconnect the account', 401)
  if (/429|rate.?limit/i.test(message)) return failure('Google Drive rate limit reached; retry later', 429)
  if (/not found|404/i.test(message)) return failure('Selected Drive source was not found or is not permitted', 404)
  if (/auth.?config/i.test(message)) return failure('Composio Google Drive connection is not configured on this server', 503)
  return failure('Composio Google Drive request failed; retry or reconnect the account')
}
export function normalizeDriveText(value) {
  if (typeof value !== 'string') throw failure('Selected Drive source has no text')
  const text = value.replace(/\r\n?/g, '\n').normalize('NFC')
  if (!text.trim() || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text))
    throw failure('Selected Drive source is empty or unsupported')
  if (Buffer.byteLength(text, 'utf8') > MAX_DRIVE_TEXT_BYTES) throw failure('Selected Drive source exceeds the 250 KiB limit')
  return text
}
function driveQuery(filter) {
  const base = "trashed = false and (mimeType = '" + DOC_MIME + "' or mimeType = '" + TEXT_MIME + "')"
  const q = clean(filter, 140).replace(/['\\]/g, '')
  return q ? base + " and name contains '" + q + "'" : base
}
function asArray(data) {
  if (Array.isArray(data)) return data
  if (!data || typeof data !== 'object') return []
  for (const key of ['files', 'items', 'results', 'data']) {
    if (Array.isArray(data[key])) return data[key]
  }
  return []
}
function pick(obj, ...keys) {
  if (!obj || typeof obj !== 'object') return undefined
  for (const key of keys) if (obj[key] != null && obj[key] !== '') return obj[key]
  return undefined
}
function firstStringDeep(value, keys, depth = 0) {
  if (depth > 4 || value == null) return null
  if (typeof value === 'string') return keys.includes('__self__') ? value : null
  if (Array.isArray(value)) {
    for (const item of value) { const found = firstStringDeep(item, keys, depth + 1); if (found) return found }
    return null
  }
  if (typeof value !== 'object') return null
  for (const key of keys) if (typeof value[key] === 'string' && value[key]) return value[key]
  for (const nested of Object.values(value)) {
    const found = firstStringDeep(nested, keys, depth + 1)
    if (found) return found
  }
  return null
}

export function createComposioDriveAdapter({
  client = null,
  apiKey = process.env.COMPOSIO_API_KEY || '',
  authConfigId = process.env.COMPOSIO_GOOGLEDRIVE_AUTH_CONFIG_ID || '',
  toolkitVersion = process.env.COMPOSIO_GOOGLEDRIVE_TOOLKIT_VERSION || '',
  fetchImpl = fetch,
  timeoutMs = 20000,
} = {}) {
  let sdkClient = client
  async function ensureClient() {
    if (sdkClient) return sdkClient
    if (!apiKey) throw failure('Composio connector is not configured on this server', 503)
    const sdk = await import('@composio/core')
    sdkClient = new sdk.Composio({
      apiKey,
      ...(toolkitVersion ? { toolkitVersions: { googledrive: toolkitVersion } } : {}),
    })
    return sdkClient
  }
  const isConfigured = () => Boolean(client || apiKey)
  function requireAuthConfig() {
    if (!authConfigId) throw failure('Composio Google Drive connection is not configured on this server', 503)
  }
  // Some Composio Drive tools spell arguments file_id, others fileId (and the
  // listing tool accepts q vs query across toolkit versions). These are
  // read-only, idempotent calls, so on a schema-validation rejection we retry
  // once with the alternate casing instead of failing the whole import. Only
  // validation-shaped errors retry — auth/rate/network errors never do.
  const INVALID_ARGS_RE = /invalid.*argument|missing.*required|required.*propert|unknown.*(field|argument|parameter)|unexpected.*(field|argument|parameter)|validation/i
  async function executeTool(slug, { userId, connectedAccountId, args = {}, variantArgs = null } = {}) {
    if (!Object.values(DRIVE_READ_ONLY_TOOLS).includes(slug)) throw failure('Composio tool is not allowlisted for read-only Drive imports')
    const composio = await ensureClient()
    const attempts = variantArgs ? [args, variantArgs] : [args]
    for (let index = 0; index < attempts.length; index += 1) {
      try {
        const response = await composio.tools.execute(slug, {
          userId,
          connectedAccountId,
          arguments: attempts[index],
          ...(toolkitVersion ? { version: toolkitVersion } : { dangerouslySkipVersionCheck: true }),
        }, { signal: AbortSignal.timeout(timeoutMs) })
        if (response?.error) throw new Error(String(response.error))
        if (response && response.successful === false) throw failure('Google Drive read failed; retry or reconnect the account')
        return response?.data ?? response ?? {}
      } catch (error) {
        const isLastAttempt = index === attempts.length - 1
        if (!isLastAttempt && INVALID_ARGS_RE.test(String(error?.message || ''))) continue
        throw sanitizeError(error)
      }
    }
    throw failure('Google Drive read failed; retry or reconnect the account')
  }
  async function fetchTextFromUrl(url) {
    let parsed
    try { parsed = new URL(url) } catch { throw failure('Composio returned an invalid download location') }
    if (parsed.protocol !== 'https:') throw failure('Composio returned an invalid download location')
    let response
    try {
      response = await fetchImpl(parsed.toString(), { signal: AbortSignal.timeout(timeoutMs), redirect: 'error' })
    } catch { throw failure('Could not download the selected Drive document from Composio staging') }
    if (!response.ok) throw failure('Selected Drive document download failed: HTTP ' + response.status)
    const buffer = Buffer.from(await response.arrayBuffer())
    if (buffer.length > MAX_DRIVE_TEXT_BYTES) throw failure('Selected Drive source exceeds the 250 KiB limit')
    return buffer.toString('utf8')
  }
  async function extractText(data) {
    if (typeof data === 'string' && data.trim()) return data
    const inline = firstStringDeep(data, ['content', 'text', 'plain_text', 'plainText'])
    if (inline && inline.length <= MAX_DRIVE_TEXT_BYTES * 4) return inline
    // Only download-specific locations: a generic page URL (e.g. a Drive
    // webViewLink) must never be fetched and mistaken for document text.
    const url = firstStringDeep(data, ['download_url', 'downloadUrl', 'presigned_url', 'presignedUrl', 'download_link'])
      || firstStringDeep(data?.file || {}, ['url'])
    if (url) return fetchTextFromUrl(url)
    throw failure('Selected Drive source has no readable text content')
  }
  function connectionStatus(account) {
    return String(account?.status ?? 'PENDING').toUpperCase()
  }
  async function getConnection(userId, connectionId) {
    const composio = await ensureClient()
    let account
    try {
      account = await composio.connectedAccounts.get(connectionId, { signal: AbortSignal.timeout(timeoutMs) })
    } catch (error) {
      if (/not found|404/i.test(String(error?.message || ''))) return { status: 'PENDING' }
      throw sanitizeError(error)
    }
    const owner = pick(account, 'userId', 'user_id')
    if (owner && String(owner) !== String(userId))
      throw failure('Composio connection belongs to a different MockMate account', 403)
    return {
      status: connectionStatus(account),
      connectedAccountId: pick(account, 'id') || connectionId,
      toolkit: pick(account?.toolkit, 'slug') || null,
    }
  }
  return {
    isConfigured,
    async linkUser(userId) {
      requireAuthConfig()
      const composio = await ensureClient()
      let request
      try {
        request = await composio.connectedAccounts.link(clean(userId, 200), authConfigId, { allowMultiple: true })
      } catch (error) { throw sanitizeError(error) }
      const redirectUrl = pick(request, 'redirectUrl', 'redirect_url')
      const connectionId = pick(request, 'id', 'connectedAccountId')
      if (!redirectUrl || !connectionId) throw failure('Composio did not return an authorization link')
      return { connectionId: String(connectionId), redirectUrl: String(redirectUrl) }
    },
    getConnection,
    async verifyConnection(userId, connectedAccountId) {
      const connection = await getConnection(userId, connectedAccountId)
      if (connection.status !== 'ACTIVE')
        throw failure('Google Drive connection via Composio is not active; reconnect the account', 401)
      let label = null
      try {
        const about = await executeTool(DRIVE_READ_ONLY_TOOLS.about, { userId, connectedAccountId, args: {} })
        label = clean(pick(about?.user, 'emailAddress', 'email') || pick(about, 'emailAddress', 'email'), 180) || null
      } catch { /* identity email is best-effort; ACTIVE status already verified */ }
      return { ...connection, label }
    },
    async listSources({ userId, connectedAccountId, query = '' } = {}) {
      const driveQ = driveQuery(query)
      const data = await executeTool(DRIVE_READ_ONLY_TOOLS.findFiles, {
        userId, connectedAccountId, args: { q: driveQ }, variantArgs: { query: driveQ },
      })
      return asArray(data)
        .map(item => ({
          sourceId: clean(pick(item, 'id', 'file_id', 'fileId'), 200),
          title: clean(pick(item, 'name', 'title'), 180),
          revision: clean(pick(item, 'modifiedTime', 'modified_time', 'modifiedAt', 'updatedAt'), 120),
          mimeType: clean(pick(item, 'mimeType', 'mime_type', 'mimetype'), 110),
        }))
        .filter(item => DRIVE_ID_RE.test(item.sourceId) && item.title
          && [DOC_MIME, TEXT_MIME].includes(item.mimeType))
        .slice(0, 40)
    },
    async readSource({ userId, connectedAccountId, sourceId, knownRevision = null } = {}) {
      const id = clean(sourceId, 200)
      if (!DRIVE_ID_RE.test(id)) throw failure('Invalid Drive file ID', 400)
      const meta = await executeTool(DRIVE_READ_ONLY_TOOLS.fileMetadata, {
        userId, connectedAccountId, args: { file_id: id }, variantArgs: { fileId: id },
      })
      const mimeType = clean(pick(meta, 'mimeType', 'mime_type', 'mimetype'), 110)
      const title = clean(pick(meta, 'name', 'title'), 180) || 'Google Drive document'
      const revision = clean(pick(meta, 'modifiedTime', 'modified_time', 'modifiedAt'), 120)
      if (![DOC_MIME, TEXT_MIME].includes(mimeType)) throw failure('Only Google Docs or plain text files can be imported')
      if (knownRevision && revision && revision === knownRevision)
        return { title, revision, mimeType: TEXT_MIME, unchanged: true }
      const raw = mimeType === DOC_MIME
        ? await executeTool(DRIVE_READ_ONLY_TOOLS.exportFile, {
          userId, connectedAccountId,
          args: { file_id: id, mime_type: TEXT_MIME }, variantArgs: { fileId: id, mimeType: TEXT_MIME },
        })
        : await executeTool(DRIVE_READ_ONLY_TOOLS.downloadFile, {
          userId, connectedAccountId, args: { file_id: id }, variantArgs: { fileId: id },
        })
      const text = normalizeDriveText(await extractText(raw))
      return { title, revision, text, mimeType: TEXT_MIME }
    },
    async revokeConnection(userId, connectedAccountId) {
      // Owner-checked first: a connection belonging to another MockMate
      // account fails closed (403) instead of being revoked by id.
      const connection = await getConnection(userId, connectedAccountId)
      if (connection.status === 'PENDING' && !connection.connectedAccountId) return { revoked: false }
      const composio = await ensureClient()
      try {
        await composio.connectedAccounts.revoke(connectedAccountId)
      } catch (error) {
        if (/not found|404/i.test(String(error?.message || ''))) return { revoked: false }
        try { await composio.connectedAccounts.delete(connectedAccountId) }
        catch (deleteError) {
          if (/not found|404/i.test(String(deleteError?.message || ''))) return { revoked: false }
          throw sanitizeError(deleteError)
        }
      }
      return { revoked: true }
    },
  }
}
