// Electron-main connector gateway. No credentials in the renderer, AI service, or installer.
// OAuth is user-initiated; per-account source reads and sync are explicit and bounded.
const fs = require('fs')
const path = require('path')
const http = require('http')
const crypto = require('crypto')
const { cancelResponse, readLimitedResponseBytes } = require('../shared/transport/httpCore.js')

const MAX_BYTES = 250 * 1024
const MODES = new Set(['github', 'googledrive', 'googlecalendar', 'composio'])
const COMPOSIO_SCOPES_LABEL = 'Google Drive via Composio (read-only): list and download individually selected documents only'
const { newSyncRun, beginRun, finishRun, acknowledgeRun, publicSyncRuns } = require('./sync-run.cjs')
const GOOGLE_SCOPES = {
  googledrive: 'openid email profile https://www.googleapis.com/auth/drive.readonly',
  googlecalendar: 'openid email profile https://www.googleapis.com/auth/calendar.events.readonly',
}
const fail = message => { throw new Error(message) }
const clean = (x, max = 500) => String(x ?? '').trim().slice(0, max)
const hash = s => crypto.createHash('sha256').update(s).digest('hex')
const random = () => crypto.randomBytes(32).toString('base64url')
const WAIT_MS = 10 * 60 * 1000
const time = () => Date.now()
const defaultVault = () => ({ version: 1, owners: {} })
function assertOwner(owner) { if (!/^[a-zA-Z0-9._-]{1,160}$/.test(String(owner || ''))) fail('Sign in to a valid MockMate account first'); return owner }
function providerCheck(provider) { if (!MODES.has(provider)) fail('Unsupported connector'); return provider }
function sourceCheck(provider, sourceId) {
  // Reject overlong identifiers instead of silently truncating them into a
  // different, potentially valid source. Approval must bind to the exact ID.
  if (typeof sourceId !== 'string' || sourceId.trim().length > 600) fail('Invalid connector source identifier')
  const id = clean(sourceId, 600)
  if (provider === 'github' && !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+:[A-Za-z0-9_./-]+\.(md|markdown|txt)$/i.test(id)) fail('GitHub source must be owner/repo:path.md (no traversal)')
  if (provider === 'github' && (id.includes('..') || id.includes('//'))) fail('Unsafe GitHub path')
  if ((provider === 'googledrive' || provider === 'composio') && !/^[A-Za-z0-9_-]{8,160}$/.test(id)) fail('Invalid Drive file ID')
  if (provider === 'googlecalendar') {
    const p = id.split('::')
    if (p.length !== 2 || !p[0] || !p[1] || p.some(x => x.length > 180 || /[?#/\\]/.test(x))) fail('Invalid calendar event identifier')
  }
  return id
}
function requestSignal(signal, timeoutMs = 12000) {
  signal?.throwIfAborted()
  const deadline = AbortSignal.timeout(timeoutMs)
  return signal ? AbortSignal.any([signal, deadline]) : deadline
}
async function request(url, { method = 'GET', headers = {}, body, timeoutMs = 12000, fetchImpl = fetch, signal } = {}) {
  const parsed = new URL(url)
  if (parsed.protocol !== 'https:' || ![
    'api.github.com', 'github.com', 'accounts.google.com', 'oauth2.googleapis.com',
    'www.googleapis.com',
  ].includes(parsed.hostname)) fail('Unsafe connector endpoint')
  const deadline = requestSignal(signal, timeoutMs)
  const response = await fetchImpl(url, {
    method, headers: { 'Accept': 'application/json', ...headers },
    ...(body ? { body } : {}),
    signal: deadline,
    redirect: 'error',
  })
  if (!response.ok) {
    await cancelResponse(response)
    if ([401, 403].includes(response.status)) fail('Connector authorization failed (' + response.status + '); reconnect or verify scopes')
    if (response.status === 404) fail('Selected source was not found or is not permitted')
    if (response.status === 429) fail('Connector rate limit reached; retry later')
    fail('Connector request HTTP ' + response.status)
  }
  let bytes
  try { bytes = await readLimitedResponseBytes(response, MAX_BYTES * 4, { signal: deadline }) }
  catch (error) {
    if (error?.code === 'response_too_large') fail('Connector response too large')
    throw error
  }
  const text = new TextDecoder().decode(bytes)
  try { return JSON.parse(text) } catch { fail('Connector response was not JSON') }
}
function normalizedText(text) {
  if (typeof text !== 'string') fail('Selected source has no text')
  const out = text.replace(/\r\n?/g, '\n').normalize('NFC')
  if (!out.trim() || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(out)) fail('Selected source is empty or unsupported')
  if (Buffer.byteLength(out, 'utf8') > MAX_BYTES) fail('Source exceeds 250 KiB limit')
  return out
}
function accountPublic(record) {
  return { id: record.id, provider: record.provider, label: record.label, subject: record.subject,
    scopes: record.scopes || '', connectedAt: record.connectedAt, lastVerifiedAt: record.lastVerifiedAt }
}

function createConnectorGateway({ userData, safeStorage, openExternal, currentOwner, fetchImpl = fetch, now = time, composioAdapter = null } = {}) {
  if (!userData || !safeStorage) fail('Connector gateway requires secure desktop storage')
  const file = path.join(userData, 'connected-accounts.v1.bin')
  const flows = new Map()
  const activeSyncs = new Map()
  const refreshes = new Map()
  let livePaused = false
  function ensureEncryption() {
    if (!safeStorage.isEncryptionAvailable() || safeStorage.getSelectedStorageBackend?.() === 'basic_text') fail('OS credential encryption unavailable. Connections are disabled; no plaintext token fallback.')
  }
  function readVault() {
    ensureEncryption()
    if (!fs.existsSync(file)) return defaultVault()
    try {
      const raw = JSON.parse(safeStorage.decryptString(fs.readFileSync(file)))
      if (raw.version !== 1 || !raw.owners || typeof raw.owners !== 'object') fail('Invalid connector vault version')
      return raw
    } catch { fail('Could not decrypt connector vault; existing credentials have NOT been overwritten') }
  }
  function writeVault(data) {
    ensureEncryption()
    fs.mkdirSync(userData, { recursive: true })
    const temp = file + '.tmp'
    fs.writeFileSync(temp, safeStorage.encryptString(JSON.stringify(data)), { mode: 0o600 })
    try { fs.renameSync(temp, file) } catch (e) { try { fs.rmSync(temp, { force: true }) } catch {}; throw e }
  }
  function accountState(vault, owner) {
    assertOwner(owner)
    if (!vault.owners[owner]) vault.owners[owner] = { accounts: [], active: {}, subscriptions: [] }
    return vault.owners[owner]
  }
  function state(owner) {
    const vault = readVault()
    const row = accountState(vault, owner)
    return {
      accounts: row.accounts.map(accountPublic), active: { ...row.active },
      subscriptions: row.subscriptions.map(s => ({ ...s })),
      syncRuns: publicSyncRuns(row, { active: activeSyncs.has(owner) }),
      paused: livePaused,
    }
  }
  function setActive(owner, provider, accountId) {
    providerCheck(provider)
    const vault = readVault(), row = accountState(vault, owner)
    if (!row.accounts.some(x => x.id === accountId && x.provider === provider)) fail('Connected account not owned by current MockMate user')
    row.active[provider] = accountId
    writeVault(vault)
    return state(owner)
  }
  async function removeAccount(owner, provider, accountId) {
    providerCheck(provider)
    if (provider === 'composio') {
      // Best-effort server-side revoke first (owner-scoped by the account
      // server JWT); local removal always proceeds so Disconnect never traps
      // the user because the network is unavailable.
      try {
        const entry = ownedComposioAccount(owner, accountId)
        await requireComposioAdapter().revokeConnection({ userId: owner, connectedAccountId: entry.subject })
      } catch { /* local disconnect still applies */ }
    }
    const vault = readVault(), row = accountState(vault, owner)
    if (!row.accounts.some(x => x.id === accountId && x.provider === provider)) fail('Connection not found')
    row.accounts = row.accounts.filter(x => x.id !== accountId)
    row.subscriptions = row.subscriptions.filter(x => x.accountId !== accountId)
    if (row.active[provider] === accountId) {
      const next = row.accounts.find(x => x.provider === provider)
      if (next) row.active[provider] = next.id
      else delete row.active[provider]
    }
    writeVault(vault)
    return { ...state(owner), note: 'Local credentials removed; revoke upstream access in your provider account settings if desired.' }
  }
  async function bearer(owner, provider, accountId) {
    if (provider === 'composio') fail('Composio connections do not hold local provider tokens')
    const vault = readVault(), row = accountState(vault, owner)
    const entry = row.accounts.find(x => x.provider === provider && x.id === accountId)
    if (!entry) fail('Connection not found for current MockMate user')
    if (entry.expiresAt && entry.expiresAt < now() + 60000) {
      if (!entry.refreshToken) fail('Provider token expired; reconnect the account')
      const credentialFields = ['credentialRevision', 'subject', 'accessToken', 'refreshToken',
        'clientId', 'clientSecret', 'expiresAt']
      // Share only the same account's same credential generation. A reconnect
      // must start its own refresh rather than join an invalidated request.
      const key = JSON.stringify([owner, provider, accountId,
        hash(JSON.stringify(credentialFields.map(field => entry[field])))])
      if (refreshes.has(key)) return refreshes.get(key)
      const pending = (async () => {
        const params = new URLSearchParams({
          client_id: entry.clientId, grant_type: 'refresh_token', refresh_token: entry.refreshToken,
        })
        if (provider !== 'github' && entry.clientSecret) params.set('client_secret', entry.clientSecret)
        const url = provider === 'github' ? 'https://github.com/login/oauth/access_token' : 'https://oauth2.googleapis.com/token'
        const response = await request(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: params.toString(), fetchImpl })
        if (!response.access_token) fail('Could not refresh connector token; reconnect account')
        // A source read may outlive the MockMate login that initiated it.
        // Revalidate before committing credentials or continuing to the source.
        if (typeof currentOwner === 'function' && await currentOwner() !== owner)
          fail('MockMate account changed during token refresh; retry after signing in')
        // Never commit the snapshot from before the network await: disconnect,
        // reauthorization or another refresh may have invalidated these credentials.
        const latest = readVault()
        const saved = latest.owners[owner]?.accounts.find(x => x.provider === provider && x.id === accountId)
        if (!saved || credentialFields.some(key => saved[key] !== entry[key])) {
          fail('Connected account changed during token refresh; retry or reconnect')
        }
        saved.accessToken = response.access_token
        if (response.refresh_token) saved.refreshToken = response.refresh_token
        saved.expiresAt = now() + (Number(response.expires_in) || 3600) * 1000
        saved.credentialRevision = random()
        writeVault(latest)
        return saved.accessToken
      })()
      refreshes.set(key, pending)
      try { return await pending }
      finally { if (refreshes.get(key) === pending) refreshes.delete(key) }
    }
    return entry.accessToken
  }
  // Explicit, read-only re-verification of a saved account. Never trust a
  // renderer-supplied subject and never replace an account with a different one.
  async function verifyAccount(owner, provider, accountId) {
    providerCheck(provider)
    if (provider === 'composio') {
      const adapter = requireComposioAdapter()
      const entry = ownedComposioAccount(owner, accountId)
      const result = await adapter.verifyConnection({ userId: owner, connectedAccountId: entry.subject })
      if (String(result?.status || '').toUpperCase() !== 'ACTIVE')
        fail('Composio connection is not active; reconnect the account')
      if (typeof currentOwner === 'function' && await currentOwner() !== owner)
        fail('MockMate account changed during verification; retry after signing in')
      const latest = readVault(), currentRow = accountState(latest, owner)
      const saved = currentRow.accounts.find(x => x.id === accountId && x.provider === 'composio')
      if (!saved || saved.subject !== entry.subject) fail('Connected account changed during verification')
      if (result.label) saved.label = clean(result.label, 180)
      saved.lastVerifiedAt = new Date(now()).toISOString()
      writeVault(latest)
      return { ok: true, account: accountPublic(saved) }
    }
    const vault = readVault(), row = accountState(vault, owner)
    const entry = row.accounts.find(x => x.id === accountId && x.provider === provider)
    if (!entry) fail('Connected account not owned by current MockMate user')
    const token = await bearer(owner, provider, accountId)
    const target = provider === 'github'
      ? 'https://api.github.com/user'
      : 'https://www.googleapis.com/oauth2/v3/userinfo'
    const identity = await request(target, {
      headers: { Authorization: 'Bearer ' + token, ...(provider === 'github' ? { 'User-Agent': 'MockMate-Desktop' } : {}) },
      fetchImpl,
    })
    const subject = provider === 'github' ? String(identity.id || '') : String(identity.sub || '')
    if (!subject || subject !== entry.subject) fail('Connector account identity changed; disconnect and reauthorize')
    // Re-read after possible token refresh, retaining the updated encrypted token.
    const latest = readVault(), current = accountState(latest, owner)
    const saved = current.accounts.find(x => x.id === accountId && x.provider === provider)
    if (!saved || saved.subject !== subject) fail('Connected account changed during verification')
    saved.lastVerifiedAt = new Date(now()).toISOString()
    writeVault(latest)
    return { ok: true, account: accountPublic(saved) }
  }

  function saveConnected(owner, provider, metadata, token, opts = {}) {
    providerCheck(provider)
    const vault = readVault(), row = accountState(vault, owner)
    const id = provider + ':' + clean(metadata.subject, 180)
    if (!metadata.subject) fail('Provider did not return a verified account identifier')
    const current = row.accounts.find(x => x.id === id)
    const entry = {
      ...current, id, provider, subject: clean(metadata.subject, 180), label: clean(metadata.label, 180),
      scopes: clean(token.scope || opts.scopes, 1000),
      connectedAt: current?.connectedAt || new Date(now()).toISOString(),
      lastVerifiedAt: new Date(now()).toISOString(),
      accessToken: token.access_token, refreshToken: token.refresh_token || current?.refreshToken || null,
      credentialRevision: random(),
      expiresAt: token.expires_in ? now() + Number(token.expires_in) * 1000 : null,
      clientId: opts.clientId, clientSecret: opts.clientSecret || null,
    }
    row.accounts = [...row.accounts.filter(x => x.id !== id), entry]
    row.active[provider] = id
    writeVault(vault)
    return accountPublic(entry)
  }
  // Composio connections hold NO provider OAuth tokens locally: Composio (via
  // the MockMate account server) owns the upstream grant, keyed by the
  // MockMate owner id. The vault only stores the Composio connected-account
  // id as the subject, so existing per-owner isolation rules apply unchanged.
  function requireComposioAdapter() {
    if (!composioAdapter) fail('Composio connector is not configured on the MockMate account server')
    return composioAdapter
  }
  function ownedComposioAccount(owner, accountId) {
    const vault = readVault(), row = accountState(vault, owner)
    const entry = row.accounts.find(x => x.provider === 'composio' && x.id === accountId)
    if (!entry) fail('Connected account not owned by current MockMate user')
    return entry
  }
  function saveComposioConnected(owner, { connectedAccountId, label } = {}) {
    const subject = clean(connectedAccountId, 180)
    if (!subject) fail('Composio did not return a connected account identifier')
    const vault = readVault(), row = accountState(vault, owner)
    const id = 'composio:' + subject
    const current = row.accounts.find(x => x.id === id)
    const entry = {
      ...current, id, provider: 'composio', subject, label: clean(label, 180) || 'Google Drive via Composio',
      scopes: COMPOSIO_SCOPES_LABEL,
      connectedAt: current?.connectedAt || new Date(now()).toISOString(),
      lastVerifiedAt: new Date(now()).toISOString(),
      accessToken: null, refreshToken: null, credentialRevision: random(), expiresAt: null,
      clientId: null, clientSecret: null,
    }
    row.accounts = [...row.accounts.filter(x => x.id !== id), entry]
    row.active.composio = id
    writeVault(vault)
    return accountPublic(entry)
  }
  function newFlow(owner, provider, extras = {}) {
    assertOwner(owner); providerCheck(provider)
    for (const [key, flow] of flows) {
      if (now() - flow.created > WAIT_MS || flow.status === 'expired') {
        try { flow.server?.close() } catch {}
        flows.delete(key)
      }
    }
    if ([...flows.values()].filter(flow => flow.owner === owner).length >= 3)
      fail('Too many pending authorization attempts. Complete or expire an earlier request.')
    const id = random()
    const flow = { id, owner, provider, status: 'pending', created: now(), ...extras }
    flows.set(id, flow)
    const timer = setTimeout(() => {
      if (flows.get(id) !== flow) return
      flow.status = 'expired'
      try { flow.server?.close() } catch {}
    }, WAIT_MS)
    timer.unref?.()
    return id
  }
  function activeFlow(owner, id) {
    const flow = flows.get(id)
    if (!flow || flow.owner !== owner) fail('Authorization flow not found for this account')
    if (now() - flow.created > WAIT_MS || flow.status === 'expired') {
      try { flow.server?.close() } catch {}
      flows.delete(id)
      fail('Authorization expired; connect again')
    }
    return flow
  }
  function cancelFlow(owner, id) {
    assertOwner(owner)
    const flow = flows.get(id)
    if (!flow) return { cancelled: false }
    if (flow.owner !== owner) fail('Authorization flow not found for this account')
    flows.delete(id)
    if (flow.status === 'success') return { cancelled: false }
    flow.status = 'cancelled'
    flow.server?.close()
    return { cancelled: true }
  }
  async function startGithub(owner, clientId, { privateRepos = false } = {}) {
    ensureEncryption()
    const client = clean(clientId, 160)
    if (!/^[a-zA-Z0-9._-]{10,160}$/.test(client)) fail('A GitHub OAuth App client ID is required')
    const scope = privateRepos === true ? 'read:user repo' : 'read:user'
    const result = await request('https://github.com/login/device/code', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: client, scope }).toString(), fetchImpl,
    })
    if (!result.device_code || !result.user_code) fail('GitHub device authorization was not available; enable device flow in the GitHub OAuth App')
    const id = newFlow(owner, 'github', {
      deviceCode: result.device_code, clientId: client, interval: Math.max(5000, Number(result.interval || 5) * 1000),
      nextPoll: 0, status: 'pending', requestedScopes: scope,
    })
    return { flowId: id, verificationUri: 'https://github.com/login/device', userCode: clean(result.user_code, 24),
      expiresIn: Math.min(Number(result.expires_in || 900), 900), intervalMs: flows.get(id).interval }
  }
  async function startComposio(owner) {
    ensureEncryption()
    const adapter = requireComposioAdapter()
    const link = await adapter.link({ userId: owner })
    // Never silently truncate: a shortened redirect URL or connection id
    // would authorize a different (or broken) connection than the server made.
    const redirectUrl = String(link?.redirectUrl ?? '')
    const connectionId = String(link?.connectionId ?? '')
    if (!redirectUrl || redirectUrl.length > 2000 || !connectionId || connectionId.length > 200)
      fail('Composio did not return a usable authorization link')
    const id = newFlow(owner, 'composio', { status: 'pending', connectionId })
    try {
      await openExternal(redirectUrl)
    } catch (error) {
      flows.delete(id)
      throw error
    }
    return { flowId: id, status: 'pending', message: 'Complete Google authorization in your system browser.' }
  }
  async function pollComposio(owner, id, flow) {
    const adapter = requireComposioAdapter()
    const result = await adapter.getConnection({ userId: owner, connectionId: flow.connectionId })
    const status = String(result?.status || '').toUpperCase()
    if (status === 'ACTIVE') {
      if (typeof currentOwner === 'function' && await currentOwner() !== owner)
        fail('MockMate account changed during external authorization; no credential was stored')
      if (activeFlow(owner, id) !== flow) fail('Authorization flow not found for this account')
      flow.account = saveComposioConnected(owner, {
        connectedAccountId: result.connectedAccountId || flow.connectionId, label: result.label,
      })
      flow.status = 'success'
      flows.delete(id)
      return { status: 'connected', account: flow.account }
    }
    if (['FAILED', 'REVOKED', 'EXPIRED', 'DELETED'].includes(status)) {
      flows.delete(id)
      return { status: 'error', error: 'Composio authorization did not complete; connect again when ready.' }
    }
    return { status: 'pending' }
  }
  async function pollFlow(owner, id) {
    const flow = activeFlow(owner, id)
    if (flow.status === 'success') { flows.delete(id); return { status: 'connected', account: flow.account } }
    if (flow.status === 'error') { flows.delete(id); return { status: 'error', error: flow.error } }
    if (flow.provider === 'composio') {
      if (flow.polling) return { status: 'pending' }
      flow.polling = true
      try {
        const result = await pollComposio(owner, id, flow)
        flow.pollFailures = 0
        return result
      } catch (error) {
        // A transient account-server/network failure must not kill a browser
        // authorization the user may still be completing. Terminal failures
        // (auth, owner change, not configured) end the flow immediately;
        // transient ones are bounded so polling cannot spin forever.
        const message = String(error?.message || '')
        const terminal = /not configured|authorization|account changed|401|403|sign in|different/i.test(message)
        flow.pollFailures = (flow.pollFailures || 0) + 1
        if (!terminal && flow.pollFailures <= 20) return { status: 'pending', retryAfterMs: 5500 }
        flows.delete(id)
        throw error
      } finally { flow.polling = false }
    }
    if (flow.provider !== 'github') return { status: 'pending' }
    // A renderer tick can arrive after the poll interval while the previous
    // token exchange, identity lookup or session check is still in flight.
    if (flow.polling) return { status: 'pending' }
    if (now() < flow.nextPoll) return { status: 'pending', retryAfterMs: flow.nextPoll - now() }
    flow.nextPoll = now() + flow.interval
    flow.polling = true
    try { return await pollGithub(owner, id, flow) }
    catch (error) {
      // The renderer also stops polling when the IPC request rejects.
      flows.delete(id)
      throw error
    } finally { flow.polling = false }
  }
  async function pollGithub(owner, id, flow) {
    const token = await request('https://github.com/login/oauth/access_token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: flow.clientId, device_code: flow.deviceCode,
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code' }).toString(), fetchImpl,
    })
    if (token.error) {
      if (token.error === 'authorization_pending') return { status: 'pending' }
      if (token.error === 'slow_down') {
        flow.interval += 5000
        flow.nextPoll = now() + flow.interval
        return { status: 'pending', retryAfterMs: flow.interval }
      }
      // This poll delivers the terminal result. The renderer stops polling
      // immediately, so release the attempt slot before returning it.
      flows.delete(id)
      return { status: 'error', error: 'GitHub authorization: ' + clean(token.error, 90) }
    }
    if (!token.access_token) fail('GitHub authorization returned no access token')
    const github = await request('https://api.github.com/user', {
      headers: { Authorization: 'Bearer ' + token.access_token, 'User-Agent': 'MockMate-Desktop' }, fetchImpl,
    })
    // The session can change while the device-token/identity requests are in
    // flight. Revalidate immediately before persisting, as Google OAuth does.
    // Consume failed attempts so they cannot be resumed after signing back in.
    if (typeof currentOwner === 'function' && await currentOwner() !== owner)
      fail('MockMate account changed during external authorization; no credential was stored')
    // Purge, shutdown, or expiry can invalidate this attempt while either
    // the provider or session verification is pending. Do not revive it.
    if (activeFlow(owner, id) !== flow) fail('Authorization flow not found for this account')
    flow.account = saveConnected(owner, 'github',
      { subject: github.id, label: github.login || github.name || 'GitHub account' },
      token, { clientId: flow.clientId, scopes: flow.requestedScopes })
    flow.status = 'success'
    flows.delete(id)
    return { status: 'connected', account: flow.account }
  }
  async function startGoogle(owner, provider, clientId, clientSecret = '') {
    ensureEncryption()
    if (!GOOGLE_SCOPES[provider]) fail('Choose Google Drive or Google Calendar')
    const client = clean(clientId, 256)
    if (!/^[0-9]+-[A-Za-z0-9_.-]+\.apps\.googleusercontent\.com$/.test(client)) fail('Use a Google Desktop OAuth client ID')
    const secret = clean(clientSecret, 300)
    const verifier = random() + random()
    const challenge = crypto.createHash('sha256').update(verifier).digest('base64url')
    const stateValue = random()
    const id = newFlow(owner, provider, { status: 'pending' })
    const flow = flows.get(id)
    const server = http.createServer(async (req, res) => {
      const remote = req.socket.remoteAddress
      if (!['127.0.0.1', '::ffff:127.0.0.1'].includes(remote)) { res.writeHead(403); res.end('Forbidden'); return }
      let u
      try { u = new URL(req.url, 'http://127.0.0.1') } catch { res.writeHead(400); res.end('Invalid request'); return }
      if (u.pathname !== '/oauth/callback') { res.writeHead(404); res.end('Not found'); return }
      if (req.method !== 'GET') {
        res.writeHead(405, { Allow: 'GET', 'Cache-Control': 'no-store' })
        res.end('Method not allowed')
        return
      }
      const code = u.searchParams.get('code')
      const returnedState = u.searchParams.get('state') || ''
      // timingSafeEqual requires equal byte lengths, not JavaScript string
      // lengths. Reject malformed Unicode states without throwing in this
      // asynchronous HTTP handler or consuming the pending authorization.
      const returnedStateBytes = Buffer.from(returnedState, 'utf8')
      const expectedStateBytes = Buffer.from(stateValue, 'utf8')
      if (returnedStateBytes.length !== expectedStateBytes.length || !crypto.timingSafeEqual(returnedStateBytes, expectedStateBytes)) {
        res.writeHead(400); res.end('Invalid OAuth state'); return
      }
      if (flow.status !== 'pending') { res.writeHead(400); res.end('No pending authorization'); return }
      // Consent denial is a terminal callback too. Authenticate it with state
      // first and never reflect provider-controlled error descriptions.
      if (u.searchParams.has('error')) {
        flow.status = 'error'
        flow.error = u.searchParams.get('error') === 'access_denied'
          ? 'Google authorization was declined. Connect again when ready.'
          : 'Google authorization failed. Please connect again.'
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' })
        res.end(flow.error)
        server.close()
        return
      }
      if (!code) { res.writeHead(400); res.end('No pending authorization'); return }
      flow.status = 'processing'
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' })
      res.end('MockMate received your authorization. You can close this page and return to the app.')
      server.close()
      try {
        const params = new URLSearchParams({ code, client_id: client, redirect_uri: flow.redirectUri,
          grant_type: 'authorization_code', code_verifier: verifier })
        if (secret) params.set('client_secret', secret)
        const token = await request('https://oauth2.googleapis.com/token', {
          method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: params.toString(), fetchImpl,
        })
        if (!token.access_token) fail('Google authorization returned no access token')
        const user = await request('https://www.googleapis.com/oauth2/v3/userinfo', {
          headers: { Authorization: 'Bearer ' + token.access_token }, fetchImpl,
        })
        if (!user.sub || !user.email) fail('Google did not return a verified identity')
        if (typeof currentOwner === 'function' && await currentOwner() !== owner)
          fail('MockMate account changed during external authorization; no credential was stored')
        // A callback already being processed must still belong to a live flow.
        if (activeFlow(owner, id) !== flow) fail('Authorization flow not found for this account')
        flow.account = saveConnected(owner, provider, { subject: user.sub, label: user.email },
          token, { clientId: client, clientSecret: secret, scopes: GOOGLE_SCOPES[provider] })
        flow.status = 'success'
      } catch (error) { flow.status = 'error'; flow.error = error.message }
    })
    flow.server = server
    try {
      await new Promise((resolve, reject) => {
        server.once('error', reject)
        server.listen(0, '127.0.0.1', resolve)
      })
      const address = server.address()
      flow.redirectUri = 'http://127.0.0.1:' + address.port + '/oauth/callback'
      const url = new URL('https://accounts.google.com/o/oauth2/v2/auth')
      for (const [key, val] of Object.entries({
        client_id: client, redirect_uri: flow.redirectUri, response_type: 'code',
        scope: GOOGLE_SCOPES[provider], state: stateValue,
        code_challenge: challenge, code_challenge_method: 'S256',
        access_type: 'offline', prompt: 'consent',
      })) url.searchParams.set(key, val)
      await openExternal(url.toString())
      return { flowId: id, status: 'pending', message: 'Complete Google consent in your system browser.' }
    } catch (error) {
      flows.delete(id)
      try { server.close() } catch {}
      throw error
    }
  }
  async function authorized(owner, provider, accountId, endpoint, signal) {
    signal?.throwIfAborted()
    const accessToken = await bearer(owner, provider, accountId)
    return request(endpoint, { headers: {
      Authorization: 'Bearer ' + accessToken, ...(provider === 'github' ? { 'User-Agent': 'MockMate-Desktop',
        'X-GitHub-Api-Version': '2022-11-28' } : {}),
    }, fetchImpl, signal })
  }
  async function listSources(owner, provider, accountId, query = '', cursor = null) {
    providerCheck(provider)
    const q = clean(query, 140)
    // The cursor is only a provider-supplied opaque pageToken, not a URL.
    // URLSearchParams does the escaping. Never treat it as an endpoint.
    if (cursor != null && (typeof cursor !== 'string' || cursor.length > 2048 ||
      !/^[\x21-\x7e]+$/.test(cursor))) fail('Invalid source browsing cursor')
    if (cursor && provider === 'github') fail('GitHub tree listing does not support page tokens')
    if (provider === 'composio') {
      const adapter = requireComposioAdapter()
      const entry = ownedComposioAccount(owner, accountId)
      const listed = await adapter.listSources({ userId: owner, connectedAccountId: entry.subject, query: q })
      const valid = []
      for (const item of Array.isArray(listed) ? listed : []) {
        try {
          valid.push({ sourceId: sourceCheck(provider, item?.sourceId), title: clean(item?.title, 180), revision: clean(item?.revision, 120) })
        } catch { /* server returned an unusable source id; skip it */ }
      }
      return { sources: valid.filter(item => item.title).slice(0, 40), nextCursor: null, partial: false }
    }
    let raw, sources = [], nextCursor = null, partial = false
    if (provider === 'github') {
      if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(q)) fail('Enter a selected GitHub owner/repository')
      const repoInfo = await authorized(owner, provider, accountId, 'https://api.github.com/repos/' + q)
      const ref = encodeURIComponent(String(repoInfo.default_branch || 'main'))
      raw = await authorized(owner, provider, accountId,
        'https://api.github.com/repos/' + q + '/git/trees/' + ref + '?recursive=1')
      sources = (raw.tree || []).filter(x => x.type === 'blob' && /\.(md|markdown|txt)$/i.test(x.path)
        && x.size <= MAX_BYTES && !x.path.includes('..')).slice(0, 100)
        .map(x => ({ sourceId: q + ':' + x.path, title: x.path, revision: x.sha }))
      partial = raw.truncated === true || (raw.tree || []).filter(x => x.type === 'blob' &&
        /\.(md|markdown|txt)$/i.test(x.path) && x.size <= MAX_BYTES && !x.path.includes('..')).length > 100
    } else if (provider === 'googledrive') {
      const queryFilter = "trashed = false and (mimeType = 'application/vnd.google-apps.document' or mimeType = 'text/plain')"
      const params = new URLSearchParams({ pageSize: '40',
        fields: 'nextPageToken,files(id,name,mimeType,modifiedTime,size)',
        q: queryFilter + (q ? " and name contains '" + q.replace(/['\\]/g, '') + "'" : ''),
        orderBy: 'modifiedTime desc' })
      if (cursor) params.set('pageToken', cursor)
      raw = await authorized(owner, provider, accountId, 'https://www.googleapis.com/drive/v3/files?' + params)
      sources = (raw.files || []).slice(0, 40).map(x => ({ sourceId: x.id, title: x.name, revision: x.modifiedTime, mimeType: x.mimeType }))
      nextCursor = raw.nextPageToken || null
    } else {
      const params = new URLSearchParams({ maxResults: '40', singleEvents: 'true', orderBy: 'startTime',
        timeMin: new Date(now() - 24 * 3600 * 1000).toISOString(),
        timeMax: new Date(now() + 100 * 24 * 3600 * 1000).toISOString() })
      if (q) params.set('q', q)
      if (cursor) params.set('pageToken', cursor)
      raw = await authorized(owner, provider, accountId, 'https://www.googleapis.com/calendar/v3/calendars/primary/events?' + params)
      sources = (raw.items || []).filter(x => x.status !== 'cancelled' && x.id)
        .slice(0, 40).map(x => ({ sourceId: 'primary::' + x.id, title: x.summary || 'Untitled event', revision: x.updated }))
      nextCursor = raw.nextPageToken || null
    }
    if (nextCursor && (typeof nextCursor !== 'string' || nextCursor.length > 2048 ||
      !/^[\x21-\x7e]+$/.test(nextCursor))) fail('Provider returned invalid pagination data')
    return { sources, nextCursor, partial }
  }
  async function readSource(owner, provider, accountId, sourceId, { knownRevision = null, signal } = {}) {
    providerCheck(provider)
    const id = sourceCheck(provider, sourceId)
    if (provider === 'composio') {
      signal?.throwIfAborted()
      const adapter = requireComposioAdapter()
      const entry = ownedComposioAccount(owner, accountId)
      const raw = await adapter.readSource({
        userId: owner, connectedAccountId: entry.subject, sourceId: id, knownRevision,
      })
      signal?.throwIfAborted()
      const rev = clean(raw?.revision, 120)
      if (raw?.unchanged === true && knownRevision && rev === knownRevision)
        return { provider, accountId, sourceId: id, title: clean(raw?.title, 180), revision: rev, unchanged: true }
      const text = normalizedText(raw?.text)
      return { provider, accountId, sourceId: id, title: clean(raw?.title, 180) || 'Google Drive document',
        revision: rev, text, sha256: hash(text), sizeBytes: Buffer.byteLength(text, 'utf8'),
        selectedByUser: true, mimeType: 'text/plain' }
    }
    let title, revision, text
    if (provider === 'github') {
      const at = id.indexOf(':')
      const repo = id.slice(0, at), filePath = id.slice(at + 1)
      const raw = await authorized(owner, provider, accountId,
        'https://api.github.com/repos/' + repo + '/contents/' + filePath.split('/').map(encodeURIComponent).join('/'), signal)
      if (raw.type !== 'file' || raw.encoding !== 'base64' || raw.size > MAX_BYTES) fail('Selected GitHub source must be a small text file')
      title = raw.name; revision = raw.sha
      if (knownRevision && revision === knownRevision)
        return { provider, accountId, sourceId: id, title, revision, unchanged: true }
      text = Buffer.from(String(raw.content || '').replace(/\s/g, ''), 'base64').toString('utf8')
    } else if (provider === 'googledrive') {
      const raw = await authorized(owner, provider, accountId,
        'https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(id) + '?fields=id,name,mimeType,modifiedTime,size', signal)
      if (raw.size && Number(raw.size) > MAX_BYTES) fail('Selected Drive file is too large')
      if (!['application/vnd.google-apps.document', 'text/plain'].includes(raw.mimeType)) fail('Only Google Docs or plain text are supported')
      title = raw.name; revision = raw.modifiedTime
      if (knownRevision && revision && revision === knownRevision)
        return { provider, accountId, sourceId: id, title, revision, unchanged: true }
      const target = raw.mimeType === 'text/plain'
        ? 'https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(id) + '?alt=media'
        : 'https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(id) + '/export?mimeType=text%2Fplain'
      signal?.throwIfAborted()
      const accessToken = await bearer(owner, provider, accountId)
      const deadline = requestSignal(signal)
      const response = await fetchImpl(target, {
        headers: { Authorization: 'Bearer ' + accessToken }, signal: deadline, redirect: 'error',
      })
      if (!response.ok) {
        await cancelResponse(response)
        fail('Selected Drive document download failed: HTTP ' + response.status)
      }
      let bytes
      try { bytes = await readLimitedResponseBytes(response, MAX_BYTES, { signal: deadline }) }
      catch (error) {
        if (error?.code === 'response_too_large') fail('Selected Drive document exceeds 250 KiB')
        throw error
      }
      text = Buffer.from(bytes).toString('utf8')
    } else {
      const [calendarId, eventId] = id.split('::')
      const raw = await authorized(owner, provider, accountId,
        'https://www.googleapis.com/calendar/v3/calendars/' + encodeURIComponent(calendarId)
        + '/events/' + encodeURIComponent(eventId), signal)
      title = raw.summary || 'Untitled event'; revision = raw.updated || raw.etag
      if (knownRevision && revision && revision === knownRevision)
        return { provider, accountId, sourceId: id, title, revision, unchanged: true }
      text = [
        'Title: ' + title,
        'Start: ' + (raw.start?.dateTime || raw.start?.date || 'Unknown'),
        'End: ' + (raw.end?.dateTime || raw.end?.date || 'Unknown'),
        'Location: ' + (raw.location || ''),
        'Description: ' + (raw.description || ''),
      ].join('\n')
    }
    const normalized = normalizedText(text)
    return { provider, accountId, sourceId: id, title: clean(title, 180), revision: clean(revision, 120),
      text: normalized, sha256: hash(normalized), sizeBytes: Buffer.byteLength(normalized, 'utf8'),
      selectedByUser: true, mimeType: provider === 'github' ? 'text/markdown'
        : provider === 'googledrive' ? 'text/plain' : 'text/calendar-event' }
  }
  function subscribe(owner, { importId, provider, accountId, sourceId, sha256, autoSync = true } = {}) {
    providerCheck(provider)
    const id = sourceCheck(provider, sourceId)
    const vault = readVault(), row = accountState(vault, owner)
    if (!row.accounts.some(x => x.id === accountId && x.provider === provider)) fail('Account does not belong to this MockMate user')
    if (!/^imp_[a-z0-9_]+$/.test(String(importId || '')) || !/^[a-f0-9]{64}$/.test(String(sha256 || '')))
      fail('Approved import ID and content hash required')
    const current = row.subscriptions.find(s => s.importId === importId)
    if (current) {
      if (current.provider !== provider || current.accountId !== accountId || current.sourceId !== id)
        fail('Approved import already belongs to a different connection or source')
      // An approval can explicitly enable sync. Only the dedicated toggle
      // disables it. An exact reimport preserves checkpoints and pending work.
      const enable = autoSync === true && !current.autoSync
      if (!enable && current.appliedSha === sha256) return state(owner)
      if (enable) current.autoSync = true
      if (current.appliedSha !== sha256) {
        if (current.pendingSha === sha256) {
          acknowledgeRun(row, current.pendingRunId, { at: now() })
        } else {
          supersedePendingRun(row, current)
        }
        Object.assign(current, {
          appliedSha: sha256, pendingSha: null, pendingRunId: null, sourceRevision: null,
          pendingPredecessors: [],
          lastSyncedAt: new Date(now()).toISOString(), lastError: null, lastErrorCode: null,
          consecutiveFailures: 0, nextRetryAt: null, tombstone: false, indexStatus: 'rebuild_on_retrieval',
        })
      }
    } else {
      row.subscriptions.push({
        importId, provider, accountId, sourceId: id, appliedSha: sha256, autoSync: autoSync === true,
        connectedAt: new Date(now()).toISOString(), lastSyncedAt: null, lastError: null,
      })
    }
    writeVault(vault)
    return state(owner)
  }
  function supersedePendingRun(row, subscription) {
    const previous = row.syncRuns?.find(item => item.id === subscription.pendingRunId)
    if (previous && previous.pending > 0) {
      previous.pending -= 1
      previous.status = 'superseded'
      previous.finishedAt = new Date(now()).toISOString()
    }
  }
  function setSync(owner, importId, enabled) {
    const vault = readVault(), row = accountState(vault, owner)
    const entry = row.subscriptions.find(s => s.importId === importId)
    if (!entry) fail('Subscription not found')
    entry.autoSync = enabled === true
    writeVault(vault)
    return state(owner)
  }
  function unsubscribe(owner, importId) {
    const vault = readVault(), row = accountState(vault, owner)
    row.subscriptions = row.subscriptions.filter(s => s.importId !== importId)
    writeVault(vault)
    return state(owner)
  }
  function classifySyncFailure(error) {
    const message = String(error?.message || '')
    if (/authorization|token expired|reauthoriz|401|403|scope/i.test(message))
      return { code: 'auth_required', error: 'Connector access expired or was denied. Verify or reconnect this account.' }
    if (/rate limit|429|too many/i.test(message))
      return { code: 'rate_limited', error: 'Provider rate limit reached. Retry after its allowance resets.' }
    if (/not found|not permitted|404/i.test(message))
      return { code: 'source_unavailable', error: 'Approved source is missing or access has been revoked.' }
    return { code: 'fetch_failed', error: 'Could not refresh this approved source. Retry synchronization.' }
  }
  async function syncNow(owner, { manual = false, importId = null } = {}) {
    assertOwner(owner)
    if (livePaused) return { paused: true, updates: [], failures: [], checked: 0, deferred: 0 }
    if (activeSyncs.has(owner)) return { busy: true, updates: [], failures: [], checked: 0, deferred: 0 }
    const controller = new AbortController()
    const { signal } = controller
    activeSyncs.set(owner, controller)
    try {
      const snapshot = readVault().owners[owner]
      // Manual checks are an explicit user action and must work for an approved
      // source even when automatic sync is disabled. Scheduled checks retain the
      // opt-in restriction. Both are blocked during Live.
      const eligible = (snapshot?.subscriptions || []).filter(s => manual || s.autoSync)
      if (importId && !eligible.some(s => s.importId === importId))
        fail('Selected source is not connected to this account')
      // A targeted check doesn't move the background cursor or scan other data.
      const selected = importId ? eligible.filter(s => s.importId === importId) : eligible
      const cursorKey = manual ? 'manualSyncCursor' : 'syncCursor'
      const start = importId ? 0 : (selected.length && Number.isSafeInteger(snapshot?.[cursorKey])
        ? Math.max(0, snapshot[cursorKey]) % selected.length : 0)
      const batch = Array.from({ length: Math.min(30, selected.length) },
        (_, index) => selected[(start + index) % selected.length])
      // Persist the checking state BEFORE any provider I/O. A crash leaves a
      // visible interrupted run, not a false successful or absent operation.
      const run = newSyncRun({ now: now(), manual, selected: batch.length, targeted: !!importId })
      const beginVault = readVault()
      beginRun(accountState(beginVault, owner), run)
      writeVault(beginVault)
      const updates = [], failures = [], checkedStatus = []
      let deferredByBackoff = 0
      for (const sub of batch) {
        if (signal.aborted) break
        // Persisted nextRetryAt survives restarts. Manual refresh intentionally
        // bypasses this cooldown so an operator can repair access immediately.
        if (!manual && sub.nextRetryAt && Date.parse(sub.nextRetryAt) > now()) {
          deferredByBackoff += 1
          continue
        }
        const checkedAt = new Date(now()).toISOString()
        try {
          // Source-version fast path avoids re-downloading an unchanged Google
          // Drive document. Force a full reconciliation at least daily, on
          // manual checks and while any pending local revision needs recovery.
          const lastFull = Date.parse(sub.lastFullCheckedAt || '') || 0
          const revisionCheck = !manual && !sub.pendingSha && !sub.lastError &&
            sub.sourceRevision && (now() - lastFull < 24 * 60 * 60 * 1000)
          const source = await readSource(owner, sub.provider, sub.accountId, sub.sourceId,
            { knownRevision: revisionCheck ? sub.sourceRevision : null, signal })
          if (signal.aborted) break
          // If the previous delivery was never acknowledged, even a revert
          // to the acknowledged hash must reconcile what the renderer saved.
          const changed = !source.unchanged && (source.sha256 !== sub.appliedSha || !!sub.pendingSha)
          // Keep the acknowledged base and a bounded history of previously
          // delivered hashes. A renderer may have saved one before its ack
          // was lost or superseded by this pass.
          const predecessors = [...new Set([...(sub.pendingPredecessors || []), sub.pendingSha]
            .filter(sha => sha && sha !== sub.appliedSha))].slice(-8)
          if (changed) updates.push({ ...source, importId: sub.importId,
            expectedPreviousShas: [sub.appliedSha, ...predecessors] })
          checkedStatus.push({
            importId: sub.importId, provider: sub.provider, accountId: sub.accountId, sourceId: sub.sourceId,
            appliedSha: sub.appliedSha,
            lastCheckedAt: checkedAt, lastError: null, lastErrorCode: null,
            sourceRevision: source.revision, pendingSha: changed ? source.sha256 : null,
            pendingPredecessors: changed ? predecessors : [],
            unchanged: !changed, consecutiveFailures: 0, nextRetryAt: null,
            tombstone: false,
            lastFullCheckedAt: source.unchanged ? sub.lastFullCheckedAt : checkedAt,
          })
        } catch (error) {
          if (signal.aborted) break
          const failure = classifySyncFailure(error)
          const failuresSoFar = Math.min(10, (Number(sub.consecutiveFailures) || 0) + 1)
          // 30s, 60s, 120s ... capped at 15 min. Access-denied and
          // tombstone states are displayed; remote data is NEVER auto-deleted.
          const delayMs = Math.min(15 * 60_000, 30_000 * 2 ** (failuresSoFar - 1))
          const nextRetryAt = new Date(now() + delayMs).toISOString()
          failures.push({ importId: sub.importId, ...failure, nextRetryAt })
          checkedStatus.push({
            importId: sub.importId, provider: sub.provider, accountId: sub.accountId, sourceId: sub.sourceId,
            appliedSha: sub.appliedSha,
            lastCheckedAt: checkedAt, lastError: failure.error, lastErrorCode: failure.code,
            consecutiveFailures: failuresSoFar, nextRetryAt,
            tombstone: failure.code === 'source_unavailable',
          })
        }
      }
      // A paused run leaves its subscriptions untouched for the next pass,
      // including when the network completed after cancellation.
      const paused = signal.aborted
      if (paused) {
        updates.length = 0
        failures.length = 0
        checkedStatus.length = 0
      }
      // readSource may refresh and persist OAuth credentials. Re-read the vault
      // before saving sync metadata to avoid overwriting freshly rotated tokens.
      const latest = readVault()
      const row = latest.owners[owner]
      let approvedUpdates = []
      let runStatus = 'interrupted'
      if (row) {
        const deliverySequences = new Map()
        for (const status of checkedStatus) {
          const sub = row.subscriptions.find(item =>
            item.importId === status.importId && item.provider === status.provider &&
            item.accountId === status.accountId && item.sourceId === status.sourceId)
          // Local approval, toggle or disconnect can change while the provider
          // read is in flight. Do not publish work for the old subscription.
          if (!sub || sub.appliedSha !== status.appliedSha || (!manual && !sub.autoSync)) continue
          sub.lastCheckedAt = status.lastCheckedAt
          sub.lastError = status.lastError
          sub.lastErrorCode = status.lastErrorCode
          sub.consecutiveFailures = status.consecutiveFailures
          sub.nextRetryAt = status.nextRetryAt
          sub.tombstone = status.tombstone
          if (!status.lastError) {
            sub.sourceRevision = status.sourceRevision
            sub.lastFullCheckedAt = status.lastFullCheckedAt
            // A newer check can supersede an old pending source revision; keep
            // the prior run in history but do not claim it was applied.
            if (sub.pendingRunId && sub.pendingRunId !== run.id) {
              supersedePendingRun(row, sub)
            }
            if (status.pendingSha) {
              row.deliverySequence = (Number.isSafeInteger(row.deliverySequence) ? row.deliverySequence : 0) + 1
              deliverySequences.set(sub.importId, row.deliverySequence)
            }
            sub.pendingSha = status.pendingSha
            sub.pendingRunId = status.pendingSha ? run.id : null
            sub.pendingPredecessors = status.pendingPredecessors
            if (status.unchanged) sub.lastSyncedAt = status.lastCheckedAt
          }
        }
        // Disconnected sources cannot be delivered to the renderer based on
        // an earlier snapshot. Each apply must still pass local approval checks.
        approvedUpdates = updates.filter(update => deliverySequences.has(update.importId))
          .map(update => ({ ...update, deliverySequence: deliverySequences.get(update.importId) }))
        const currentRun = row.syncRuns?.find(item => item.id === run.id)
        if (currentRun) {
          finishRun(currentRun, {
            checked: checkedStatus.length, changed: approvedUpdates.length,
            failures: failures.length, paused, at: now(),
          })
          runStatus = currentRun.status
        }
        if (!importId && !paused) row[cursorKey] = selected.length ? (start + checkedStatus.length) % selected.length : 0
        writeVault(latest)
      }
      return {
        runId: run.id, runStatus, paused, updates: approvedUpdates,
        failures, checked: checkedStatus.length,
        deferred: Math.max(0, selected.length - checkedStatus.length),
        retryDeferred: deferredByBackoff,
      }
    } finally { activeSyncs.delete(owner) }
  }
  function acknowledgeSync(owner, importId, sha256) {
    const vault = readVault(), row = accountState(vault, owner)
    const sub = row.subscriptions.find(s => s.importId === importId)
    if (!sub) fail('Subscription not found')
    if (!/^[a-f0-9]{64}$/.test(sha256)) fail('Invalid sync fingerprint')
    // Acknowledging an unverified/unscheduled revision would create false
    // "synchronized" state. Only the latest pending fingerprint is eligible.
    if (!sub.pendingSha || sub.pendingSha !== sha256)
      fail('Sync acknowledgement has no matching pending source revision')
    const pendingRunId = sub.pendingRunId
    sub.appliedSha = sha256
    sub.pendingSha = null
    sub.pendingRunId = null
    sub.pendingPredecessors = []
    acknowledgeRun(row, pendingRunId, { at: now() })
    sub.lastSyncedAt = new Date(now()).toISOString()
    // The local document is updated and its old vector cache invalidated.
    // This is NOT proof that retrieval indexing has completed.
    sub.indexStatus = 'rebuild_on_retrieval'
    sub.lastError = null
    sub.lastErrorCode = null
    sub.consecutiveFailures = 0
    sub.nextRetryAt = null
    sub.tombstone = false
    writeVault(vault)
    return { ok: true, indexStatus: sub.indexStatus }
  }
  function reportApplyFailure(owner, importId, sha256) {
    // The renderer may report that a local document/index update failed, but
    // never supply the raw error: source text and credentials must stay out of
    // the encrypted status/read-model and the diagnostic log.
    const vault = readVault(), row = accountState(vault, owner)
    const sub = row.subscriptions.find(s => s.importId === importId)
    if (!sub) fail('Selected source not found')
    if (sha256 != null && sub.pendingSha !== sha256) return state(owner)
    sub.lastErrorCode = 'local_apply_failed'
    sub.lastError = 'Source was fetched, but local persistence failed. Retry this source.'
    acknowledgeRun(row, sub.pendingRunId, { failed: true, at: now() })
    sub.lastCheckedAt = new Date(now()).toISOString()
    writeVault(vault)
    return state(owner)
  }
  function purgeOwner(owner) {
    assertOwner(owner)
    activeSyncs.get(owner)?.abort()
    const vault = readVault()
    delete vault.owners[owner]
    for (const [flowId, flow] of flows) {
      if (flow.owner === owner) {
        try { flow.server?.close() } catch {}
        flows.delete(flowId)
      }
    }
    writeVault(vault)
    return { ok: true }
  }
  function setLivePaused(value) {
    livePaused = value === true
    if (livePaused) for (const controller of activeSyncs.values()) controller.abort()
  }
  function close() {
    for (const controller of activeSyncs.values()) controller.abort()
    for (const flow of flows.values()) { try { flow.server?.close() } catch {} }
    flows.clear()
  }
  return { state, setActive, removeAccount, verifyAccount, startGithub, startGoogle, startComposio, pollFlow, cancelFlow, listSources, readSource,
    subscribe, setSync, unsubscribe, syncNow, acknowledgeSync, reportApplyFailure, purgeOwner, setLivePaused, close,
    _forTests: { saveConnected, readVault, sourceCheck } }
}
module.exports = { createConnectorGateway, normalizedText, sourceCheck, MAX_BYTES }
