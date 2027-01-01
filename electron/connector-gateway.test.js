import { describe, it, beforeEach } from 'vitest'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const assert = require('node:assert/strict')
const { mkdtempSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { createHash } = require('node:crypto')
const path = require('node:path')
const { createConnectorGateway, normalizedText, sourceCheck } = require('./connector-gateway.cjs')
let dir, gateway, requests
function fakeResponse(object, status = 200) {
  return new Response(JSON.stringify(object), { status, headers: { 'content-type': 'application/json' } })
}
function init(storageBackend) {
  dir = mkdtempSync(path.join(tmpdir(), 'mockmate-connectors-'))
  requests = []
  const safeStorage = { isEncryptionAvailable: () => true,
    ...(storageBackend ? { getSelectedStorageBackend: () => storageBackend } : {}),
    encryptString: s => Buffer.from('encrypted:' + s),
    decryptString: buf => { const text = buf.toString(); if (!text.startsWith('encrypted:')) throw Error('corrupted'); return text.slice(10) },
  }
  gateway = createConnectorGateway({
    userData: dir, safeStorage, openExternal: async () => {},
    fetchImpl: async (url, options) => {
      requests.push({ url, options })
      if (url.includes('/login/device/code')) return fakeResponse({
        device_code: 'dc', user_code: 'ABC-123', expires_in: 900, interval: 5,
      })
      if (url.includes('/login/oauth/access_token')) return fakeResponse({
        access_token: 'secret-example', token_type: 'bearer', scope: 'read:user',
      })
      if (url === 'https://api.github.com/user') return fakeResponse({ id: 1234, login: 'dev' })
      if (url === 'https://api.github.com/repos/acme/repo') return fakeResponse({ default_branch: 'main' })
      if (url.includes('/repos/acme/repo/git/trees/main')) return fakeResponse({
        tree: [{ path: 'README.md', type: 'blob', sha: 'sha1', size: 100 },
          { path: 'secrets.env', type: 'blob', size: 100 }, { path: 'huge.md', type: 'blob', size: 300000 }],
      })
      if (url.includes('/repos/acme/repo/contents/deleted.md')) return fakeResponse({ message: 'Not Found' }, 404)
      if (url.includes('/repos/acme/repo/contents/README.md')) return fakeResponse({
        type: 'file', name: 'README.md', size: 70, sha: 'sha1', encoding: 'base64',
        content: Buffer.from('This is a test description of backend architecture.').toString('base64'),
      })
      throw new Error('Unexpected endpoint: ' + url)
    },
  })
}
describe('native connected account security and sync', () => {
  beforeEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); init() })
  it.each(['json-length', 'json-stream', 'json-error', 'media-length', 'media-stream', 'media-error'])(
    'cancels an oversized or rejected connector body before buffering the full response (%s)', async kind => {
      const media = kind.startsWith('media')
      const cap = media ? 250 * 1024 : 1000 * 1024
      const overLimitHeader = kind.endsWith('length')
      const providerError = kind.endsWith('error')
      let reads = 0, cancelled = false
      const oversized = new Response(new ReadableStream({
        pull(controller) {
          reads += 1
          if (reads > 10) controller.close()
          else controller.enqueue(new Uint8Array(cap / 2))
        },
        cancel() { cancelled = true },
      }), {
        status: providerError ? 429 : 200,
        headers: overLimitHeader ? { 'content-length': String(cap + 1) } : {},
      })
      const scoped = createConnectorGateway({
        userData: dir,
        safeStorage: { isEncryptionAvailable: () => true,
          encryptString: text => Buffer.from(text), decryptString: buffer => buffer.toString() },
        fetchImpl: async url => url.includes('?fields=') && media
          ? fakeResponse({ id: 'testFileA1', name: 'Notes.txt', mimeType: 'text/plain', modifiedTime: 'rev1' })
          : oversized,
      })
      try {
        const account = scoped._forTests.saveConnected('account-a', 'googledrive',
          { subject: 'google-subject', label: 'Test user' }, { access_token: 'test-token' })
        const pending = media
          ? scoped.readSource('account-a', 'googledrive', account.id, 'testFileA1')
          : scoped.listSources('account-a', 'googledrive', account.id)
        await assert.rejects(pending, providerError ? /429|rate limit/i : /too large|exceeds/i)
        assert.equal(cancelled, true, 'abandoned request body must be cancelled')
        assert.ok(reads <= (overLimitHeader || providerError ? 1 : 4), 'buffering must stop at the byte cap')
      } finally { scoped.close() }
    },
  )

  it('never accepts unsafe source paths or unsupported formats', () => {
    assert.throws(() => sourceCheck('github', 'acme/repo:../../env.txt'))
    assert.throws(() => sourceCheck('googledrive', 'bad/../id'))
    assert.throws(() => sourceCheck('googlecalendar', 'bad:event:other'))
    assert.throws(() => normalizedText('x\0y'))
  })
  it.each([undefined, 'gnome_libsecret'])('authorizes and imports with secure or legacy storage (%s)', async storageBackend => {
    if (storageBackend) { gateway.close(); rmSync(dir, { recursive: true, force: true }); init(storageBackend) }
    const { flowId, userCode } = await gateway.startGithub('account-a', 'Iv1abcdef12345')
    assert.equal(userCode, 'ABC-123')
    const result = await gateway.pollFlow('account-a', flowId)
    assert.equal(result.status, 'connected')
    assert.equal(result.account.label, 'dev')
    assert.equal(JSON.stringify(gateway.state('account-a')).includes('secret-example'), false)
    assert.deepEqual(gateway.state('account-b').accounts, [])
    const accountId = result.account.id
    assert.throws(() => gateway.setActive('account-b', 'github', accountId))
    await assert.rejects(gateway.verifyAccount('account-b', 'github', accountId), /not owned/)
    const verified = await gateway.verifyAccount('account-a', 'github', accountId)
    assert.equal(verified.ok, true)
    assert.equal(verified.account.subject, '1234')
    assert.equal(JSON.stringify(verified).includes('secret-example'), false)
    const listed = await gateway.listSources('account-a', 'github', accountId, 'acme/repo')
    assert.deepEqual(listed.sources.map(x => x.title), ['README.md'])
    const item = await gateway.readSource('account-a', 'github', accountId, listed.sources[0].sourceId)
    assert.match(item.text, /backend architecture/)
    gateway.subscribe('account-a', { importId: 'imp_123abc', provider: 'github', accountId,
      sourceId: item.sourceId, sha256: 'a'.repeat(64) })
    const sync = await gateway.syncNow('account-a')
    assert.equal(sync.updates.length, 1)
    gateway.acknowledgeSync('account-a', 'imp_123abc', sync.updates[0].sha256)
    assert.equal((await gateway.syncNow('account-a')).updates.length, 0)
    gateway.setLivePaused(true)
    assert.equal((await gateway.syncNow('account-a')).paused, true)
    gateway.setLivePaused(false)
    gateway.removeAccount('account-a', 'github', accountId)
    assert.deepEqual(gateway.state('account-a').subscriptions, [])
    gateway.purgeOwner('account-a')
    assert.deepEqual(gateway.state('account-a').accounts, [])
  })
  it.each([
    'access_denied', 'expired_token', 'token HTTP error', 'identity HTTP error',
  ])('releases the GitHub retry slot after %s', async failure => {
    let starts = 0
    let exchanges = 0
    const scoped = createConnectorGateway({
      userData: dir,
      safeStorage: { isEncryptionAvailable: () => true,
        encryptString: value => Buffer.from(value),
        decryptString: value => value.toString() },
      fetchImpl: async url => {
        if (url.endsWith('/login/device/code')) {
          starts += 1
          return fakeResponse({ device_code: 'code-' + starts, user_code: 'CODE' })
        }
        if (url.endsWith('/login/oauth/access_token')) {
          exchanges += 1
          if (exchanges <= 3) {
            if (failure === 'token HTTP error') return fakeResponse({}, 503)
            if (failure !== 'identity HTTP error') return fakeResponse({ error: failure })
          }
          return fakeResponse({ access_token: 'fixture-token' })
        }
        if (url === 'https://api.github.com/user') {
          if (exchanges <= 3 && failure === 'identity HTTP error') return fakeResponse({}, 503)
          return fakeResponse({ id: 1234, login: 'dev' })
        }
        throw new Error('Unexpected endpoint')
      },
    })
    try {
      const clientId = 'Iv1abcdef12345'
      for (let attempt = 0; attempt < 3; attempt++) {
        const { flowId } = await scoped.startGithub('account-a', clientId)
        // The renderer consumes the terminal result and stops polling this ID.
        if (failure.endsWith('HTTP error')) {
          await assert.rejects(scoped.pollFlow('account-a', flowId), /Connector request HTTP 503/)
        } else {
          assert.deepEqual(await scoped.pollFlow('account-a', flowId), {
            status: 'error', error: 'GitHub authorization: ' + failure,
          })
        }
      }
      assert.deepEqual(scoped.state('account-a').accounts, [])
      const retry = await scoped.startGithub('account-a', clientId)
      assert.equal((await scoped.pollFlow('account-a', retry.flowId)).status, 'connected')
      assert.equal(exchanges, 4)
      assert.equal(scoped.state('account-a').accounts.length, 1)
    } finally { scoped.close() }
  })

  it.each(['token', 'identity', 'pending'])('serializes GitHub device polling during a slow %s response', async phase => {
    let clock = 1000
    let exchanges = 0
    let identities = 0
    const started = Promise.withResolvers()
    const release = Promise.withResolvers()
    const scoped = createConnectorGateway({
      userData: dir, now: () => clock, currentOwner: async () => 'account-a',
      safeStorage: { isEncryptionAvailable: () => true,
        encryptString: value => Buffer.from('encrypted:' + value),
        decryptString: value => value.toString().slice(10) },
      fetchImpl: async url => {
        if (url.endsWith('/login/device/code')) return fakeResponse({ device_code: 'dc', user_code: 'CODE', interval: 5 })
        if (url.endsWith('/login/oauth/access_token')) {
          exchanges += 1
          if (exchanges === 1 && phase !== 'identity') {
            started.resolve()
            await release.promise
            if (phase === 'pending') return fakeResponse({ error: 'authorization_pending' })
          }
          if (exchanges > 1 && !releaseFinished) return fakeResponse({ error: 'expired_token' })
          return fakeResponse({ access_token: 'PRIVATE_TOKEN' })
        }
        if (url === 'https://api.github.com/user') {
          identities += 1
          if (phase === 'identity') { started.resolve(); await release.promise }
          return fakeResponse({ id: 1234, login: 'dev' })
        }
        throw new Error('Unexpected endpoint')
      },
    })
    let releaseFinished = false
    try {
      const { flowId } = await scoped.startGithub('account-a', 'Iv1abcdef12345')
      const first = scoped.pollFlow('account-a', flowId)
      await started.promise
      clock += 5500
      const overlap = await scoped.pollFlow('account-a', flowId)
      const exchangesBeforeRelease = exchanges
      releaseFinished = true
      release.resolve()
      let result = await first
      assert.equal(overlap.status, 'pending')
      assert.equal(exchangesBeforeRelease, 1)
      if (phase === 'pending') {
        assert.equal(result.status, 'pending')
        result = await scoped.pollFlow('account-a', flowId)
        assert.equal(exchanges, 2)
      }
      assert.equal(result.status, 'connected')
      assert.equal(identities, 1)
      assert.equal(scoped.state('account-a').accounts.length, 1)
      assert.deepEqual(scoped.state('account-b').accounts, [])
    } finally { release.resolve(); scoped.close() }
  })
  it.each(['account-a', 'account-b', null, 'revoked'])('rechecks the session after GitHub identity resolves: %s', async nextOwner => {
    let owner = 'account-a', releaseIdentity, identityStarted
    const started = new Promise(resolve => { identityStarted = resolve })
    const identity = new Promise(resolve => { releaseIdentity = resolve })
    const scoped = createConnectorGateway({
      userData: dir,
      safeStorage: { isEncryptionAvailable: () => true,
        encryptString: value => Buffer.from('encrypted:' + value),
        decryptString: value => value.toString().slice(10) },
      currentOwner: async () => {
        if (owner === 'revoked') throw new Error('Session revoked')
        return owner
      },
      fetchImpl: async url => {
        if (url.endsWith('/login/device/code')) return fakeResponse({ device_code: 'dc', user_code: 'CODE' })
        if (url.endsWith('/login/oauth/access_token')) return fakeResponse({ access_token: 'PRIVATE_TOKEN' })
        if (url === 'https://api.github.com/user') { identityStarted(); return identity }
        throw new Error('Unexpected endpoint')
      },
    })
    try {
      const { flowId } = await scoped.startGithub('account-a', 'Iv1abcdef12345')
      const pending = scoped.pollFlow('account-a', flowId)
      await started
      owner = nextOwner
      releaseIdentity(fakeResponse({ id: 1234, login: 'dev' }))
      if (nextOwner === 'account-a') {
        assert.equal((await pending).status, 'connected')
        assert.equal(scoped.state('account-a').accounts.length, 1)
      } else {
        await assert.rejects(pending, /account changed|Session revoked/)
        assert.deepEqual(scoped.state('account-a').accounts, [])
        assert.equal(require('node:fs').existsSync(path.join(dir, 'connected-accounts.v1.bin')), false)
      }
      assert.deepEqual(scoped.state('account-b').accounts, [])
      await assert.rejects(scoped.pollFlow('account-a', flowId), /not found/)
    } finally { scoped.close() }
  })
  it.each(['identity', 'owner'].flatMap(phase =>
    ['purge', 'close', 'expire', 'cancel', 'unchanged'].map(action => [phase, action])))
  ('rejects invalidated GitHub authorization during %s: %s', async (phase, action) => {
    let release, signalStarted, clock = 1000
    const started = new Promise(resolve => { signalStarted = resolve })
    const barrier = new Promise(resolve => { release = resolve })
    const scoped = createConnectorGateway({
      userData: dir, now: () => clock,
      safeStorage: { isEncryptionAvailable: () => true,
        encryptString: value => Buffer.from('encrypted:' + value),
        decryptString: value => value.toString().slice(10) },
      currentOwner: async () => {
        if (phase === 'owner') { signalStarted(); await barrier }
        return 'account-a'
      },
      fetchImpl: async url => {
        if (url.endsWith('/login/device/code')) return fakeResponse({ device_code: 'dc', user_code: 'CODE' })
        if (url.endsWith('/login/oauth/access_token')) return fakeResponse({ access_token: 'PRIVATE_TOKEN' })
        if (url === 'https://api.github.com/user') {
          if (phase === 'identity') { signalStarted(); await barrier }
          return fakeResponse({ id: 1234, login: 'dev' })
        }
        throw new Error('Unexpected endpoint')
      },
    })
    try {
      const { flowId } = await scoped.startGithub('account-a', 'Iv1abcdef12345')
      const pending = scoped.pollFlow('account-a', flowId)
      await started
      if (action === 'purge') scoped.purgeOwner('account-a')
      if (action === 'close') scoped.close()
      if (action === 'cancel') assert.deepEqual(scoped.cancelFlow('account-a', flowId), { cancelled: true })
      if (action === 'expire') clock += 10 * 60 * 1000 + 1
      release()
      if (action === 'unchanged') {
        assert.equal((await pending).status, 'connected')
        assert.equal(scoped.state('account-a').accounts.length, 1)
      } else {
        await assert.rejects(pending, /not found|expired/)
        assert.deepEqual(scoped.state('account-a').accounts, [])
        assert.equal(JSON.stringify(scoped._forTests.readVault()).includes('PRIVATE_TOKEN'), false)
      }
      await assert.rejects(scoped.pollFlow('account-a', flowId), /not found/)
    } finally { scoped.close() }
  })
  it('paginates only explicitly browsed Drive and Calendar sources without broad imports', async () => {
    const pages = []
    const scoped = createConnectorGateway({
      userData: dir,
      safeStorage: { isEncryptionAvailable: () => true,
        encryptString: value => Buffer.from('encrypted:' + value),
        decryptString: value => value.toString().slice(10) },
      fetchImpl: async url => {
        const u = new URL(String(url))
        pages.push(u)
        if (u.pathname === '/drive/v3/files')
          return fakeResponse(u.searchParams.get('pageToken') === 'next-drive'
            ? { files: [{ id: 'd2', name: 'Second.txt', mimeType: 'text/plain' }] }
            : { nextPageToken: 'next-drive', files: [{ id: 'd1', name: 'First.txt', mimeType: 'text/plain' }] })
        if (u.pathname.endsWith('/calendars/primary/events'))
          return fakeResponse(u.searchParams.get('pageToken') === 'next-cal'
            ? { items: [{ id: 'c2', summary: 'Second event' }] }
            : { nextPageToken: 'next-cal', items: [{ id: 'c1', summary: 'First event' }] })
        throw new Error('Unrecognized scoped provider request')
      },
    })
    try {
      const drive = scoped._forTests.saveConnected('account-a', 'googledrive',
        { subject: 'owner', label: 'user@example.test' }, { access_token: 'fake' })
      const calendar = scoped._forTests.saveConnected('account-a', 'googlecalendar',
        { subject: 'owner', label: 'user@example.test' }, { access_token: 'fake' })
      const first = await scoped.listSources('account-a', 'googledrive', drive.id, 'Notes')
      assert.equal(first.sources[0].sourceId, 'd1')
      assert.equal(first.nextCursor, 'next-drive')
      const second = await scoped.listSources('account-a', 'googledrive', drive.id, 'Notes', first.nextCursor)
      assert.deepEqual(second.sources.map(item => item.sourceId), ['d2'])
      assert.equal(second.nextCursor, null)
      assert.equal(pages[0].searchParams.get('pageSize'), '40')
      assert.equal(pages[1].searchParams.get('pageToken'), 'next-drive')
      const cal = await scoped.listSources('account-a', 'googlecalendar', calendar.id, 'Interview')
      assert.equal(cal.nextCursor, 'next-cal')
      const calPage2 = await scoped.listSources('account-a', 'googlecalendar', calendar.id, 'Interview', cal.nextCursor)
      assert.deepEqual(calPage2.sources.map(item => item.sourceId), ['primary::c2'])
      assert.equal(pages[2].searchParams.get('q'), 'Interview')
      await assert.rejects(scoped.listSources('account-b', 'googledrive', drive.id), /not found|owned|belong|account/i)
      await assert.rejects(scoped.listSources('account-a', 'googledrive', drive.id, '', '\r\n'), /Invalid source browsing cursor/)
      assert.equal(scoped.state('account-a').subscriptions.length, 0,
        'Browsing and pagination must never subscribe or import sources')
    } finally { scoped.close() }
  })

  it.each(['success', 'failure-retry', 'remove', 'purge', 'reconnect', 'reconnect-browse', 'other-account', 'other-owner'])
  ('shares an expired account refresh between simultaneous browsers: %s', async action => {
    const clock = 1_750_000_000_000
    let releaseRefresh, signalRefresh, released = false, refreshCalls = 0
    const started = new Promise(resolve => { signalRefresh = resolve })
    const response = new Promise(resolve => { releaseRefresh = resolve })
    const sourceTokens = []
    const scoped = createConnectorGateway({
      userData: dir, now: () => clock,
      safeStorage: { isEncryptionAvailable: () => true,
        encryptString: value => Buffer.from('encrypted:' + value),
        decryptString: value => value.toString().slice(10) },
      fetchImpl: async (url, options) => {
        if (url === 'https://oauth2.googleapis.com/token') {
          refreshCalls++
          const token = new URLSearchParams(options.body).get('refresh_token')
          if (token === 'OTHER_REFRESH') return fakeResponse({ access_token: 'OTHER_ACCESS', expires_in: 3600 })
          if (refreshCalls === 1) { signalRefresh(); return response }
          if (['other-owner', 'reconnect-browse'].includes(action) && refreshCalls === 2) return fakeResponse({ access_token: 'OTHER_ACCESS', expires_in: 3600 })
          if (!released) return fakeResponse({ error: 'invalid_grant' }, 400)
          return fakeResponse({ access_token: 'RETRIED_ACCESS', refresh_token: 'RETRIED_REFRESH', expires_in: 3600 })
        }
        if (String(url).startsWith('https://www.googleapis.com/drive/v3/files?')) {
          sourceTokens.push(options.headers.Authorization)
          return fakeResponse({ files: [{ id: 'testFileA1', name: 'Notes.txt', mimeType: 'text/plain' }] })
        }
        throw new Error('Unexpected mocked endpoint')
      },
    })
    const connect = (subject = 'owner-a', refresh = 'OLD_REFRESH', owner = 'account-a') => scoped._forTests.saveConnected(
      owner, 'googledrive', { subject, label: subject + '@example.test' },
      { access_token: 'OLD_ACCESS', refresh_token: refresh, expires_in: 1 }, { clientId: 'test-client' })
    try {
      const account = connect()
      if (action === 'other-owner') {
        const other = connect('owner-a', 'OLD_REFRESH', 'account-b')
        assert.equal(other.id, account.id)
        // Legacy credentials can be identical across owners, including no revision.
        const legacy = scoped._forTests.readVault()
        for (const owner of ['account-a', 'account-b']) delete legacy.owners[owner].accounts[0].credentialRevision
        require('node:fs').writeFileSync(path.join(dir, 'connected-accounts.v1.bin'),
          Buffer.from('encrypted:' + JSON.stringify(legacy)))
      }
      const browse = () => scoped.listSources('account-a', 'googledrive', account.id)
      const pending = Promise.allSettled([browse(), browse()])
      await started
      if (action === 'remove') scoped.removeAccount('account-a', 'googledrive', account.id)
      if (action === 'purge') scoped.purgeOwner('account-a')
      if (action === 'reconnect') connect()
      if (action === 'reconnect-browse') {
        connect() // Even identical replacement credentials have a new authorization revision.
        assert.equal((await browse()).sources[0].sourceId, 'testFileA1',
          'a new authorization must refresh without joining the stale request')
      }
      if (action === 'other-owner') {
        const otherResult = await scoped.listSources('account-b', 'googledrive', account.id)
        assert.equal(otherResult.sources[0].sourceId, 'testFileA1',
          'identical account IDs in another owner must refresh independently')
      }
      if (action === 'other-account') {
        const other = connect('owner-b', 'OTHER_REFRESH')
        const otherResult = await scoped.listSources('account-a', 'googledrive', other.id)
        assert.equal(otherResult.sources[0].sourceId, 'testFileA1',
          'another account must refresh without waiting for the first account')
      }
      const before = scoped._forTests.readVault()
      released = true
      releaseRefresh(action === 'failure-retry' ? fakeResponse({ error: 'invalid_grant' }, 400)
        : fakeResponse({ access_token: 'REFRESHED_ACCESS', refresh_token: 'ROTATED_REFRESH', expires_in: 3600 }))
      const outcomes = await pending
      assert.equal(refreshCalls, ['other-account', 'other-owner', 'reconnect-browse'].includes(action) ? 2 : 1,
        'simultaneous requests must consume each account refresh token only once')
      if (['remove', 'purge', 'reconnect', 'reconnect-browse', 'failure-retry'].includes(action)) {
        assert.deepEqual(outcomes.map(outcome => outcome.status), ['rejected', 'rejected'])
        assert.deepEqual(sourceTokens, action === 'reconnect-browse' ? ['Bearer OTHER_ACCESS'] : [],
          'failed or invalidated shared refresh must not fetch sources')
        assert.deepEqual(scoped._forTests.readVault(), before)
        if (action === 'failure-retry') {
          assert.equal((await browse()).sources[0].sourceId, 'testFileA1')
          assert.equal(refreshCalls, 2, 'a failed shared refresh must allow a later retry')
          assert.deepEqual(sourceTokens, ['Bearer RETRIED_ACCESS'])
        }
      } else {
        for (const outcome of outcomes) {
          assert.equal(outcome.status, 'fulfilled')
          assert.equal(outcome.value.sources[0].sourceId, 'testFileA1')
        }
        assert.equal(sourceTokens.filter(token => token === 'Bearer REFRESHED_ACCESS').length, 2)
        const saved = scoped._forTests.readVault().owners['account-a'].accounts.find(row => row.id === account.id)
        assert.equal(saved.accessToken, 'REFRESHED_ACCESS')
        assert.equal(saved.refreshToken, 'ROTATED_REFRESH')
      }
    } finally { scoped.close() }
  })

  it.each(['unchanged', 'remove', 'purge', 'other-owner', 'reconnect', 'newer-refresh',
    'legacy-unchanged', 'legacy-other-owner', 'session-switch', 'signed-out', 'owner-error', 'owner-check-purge', 'owner-check-reconnect'])
  ('preserves current credentials and vault changes during deferred refresh: %s', async action => {
    const clock = 1_750_000_000_000
    let releaseRefresh, signalRefresh, sessionOwner = 'account-a', ownerError = false
    let signalOwner, releaseOwner
    const ownerStarted = new Promise(resolve => { signalOwner = resolve })
    const ownerResponse = new Promise(resolve => { releaseOwner = resolve })
    const started = new Promise(resolve => { signalRefresh = resolve })
    const response = new Promise(resolve => { releaseRefresh = resolve })
    let refreshCalls = 0
    const sourceTokens = []
    const gatewayOptions = {
      userData: dir, now: () => clock,
      currentOwner: async () => {
        if (ownerError) throw new Error('Session unavailable')
        if (action.startsWith('owner-check-')) { signalOwner(); await ownerResponse }
        return sessionOwner
      },
      safeStorage: { isEncryptionAvailable: () => true,
        encryptString: value => Buffer.from('encrypted:' + value),
        decryptString: value => value.toString().slice(10) },
      fetchImpl: async (url, options) => {
        if (url === 'https://oauth2.googleapis.com/token') {
          refreshCalls++
          if (refreshCalls === 1) { signalRefresh(); return response }
          return fakeResponse({ access_token: 'NEWER_ACCESS', refresh_token: 'NEWER_REFRESH', expires_in: 7200 })
        }
        if (String(url).startsWith('https://www.googleapis.com/drive/v3/files?')) {
          sourceTokens.push(options.headers.Authorization)
          return fakeResponse({ files: [{ id: 'testFileA1', name: 'Notes.txt', mimeType: 'text/plain' }] })
        }
        throw new Error('Unexpected mocked endpoint')
      },
    }
    const scoped = createConnectorGateway(gatewayOptions)
    const connect = () => scoped._forTests.saveConnected('account-a', 'googledrive',
      { subject: 'owner-a', label: 'a@example.test' },
      { access_token: 'OLD_ACCESS', refresh_token: 'OLD_REFRESH', expires_in: 1 },
      { clientId: 'test-client' })
    try {
      const account = connect()
      const other = scoped._forTests.saveConnected('account-b', 'github',
        { subject: 'other-old', label: 'old' }, { access_token: 'OTHER_OLD' })
      scoped.subscribe('account-a', { importId: 'imp_refresh', provider: 'googledrive',
        accountId: account.id, sourceId: 'testFileA1', sha256: 'a'.repeat(64) })
      if (action.startsWith('legacy-')) {
        const legacy = scoped._forTests.readVault()
        delete legacy.owners['account-a'].accounts[0].credentialRevision
        require('node:fs').writeFileSync(path.join(dir, 'connected-accounts.v1.bin'),
          Buffer.from('encrypted:' + JSON.stringify(legacy)))
      }
      const pending = scoped.listSources('account-a', 'googledrive', account.id)
        .then(value => ({ value }), error => ({ error }))
      await started
      if (action === 'remove') scoped.removeAccount('account-a', 'googledrive', account.id)
      if (action === 'purge') scoped.purgeOwner('account-a')
      if (action === 'reconnect') connect() // Same subject, clock and credentials: a new authorization still wins.
      if (action === 'other-owner' || action === 'legacy-other-owner') {
        scoped.removeAccount('account-b', 'github', other.id)
        scoped._forTests.saveConnected('account-b', 'github',
          { subject: 'other-new', label: 'new' }, { access_token: 'OTHER_NEW' })
      }
      if (action === 'newer-refresh') {
        const otherGateway = createConnectorGateway(gatewayOptions)
        try {
          const newer = await otherGateway.listSources('account-a', 'googledrive', account.id)
          assert.equal(newer.sources[0].sourceId, 'testFileA1')
        } finally { otherGateway.close() }
      }
      if (action === 'session-switch') sessionOwner = 'account-b'
      if (action === 'signed-out') sessionOwner = null
      if (action === 'owner-error') ownerError = true
      let current = scoped._forTests.readVault()
      releaseRefresh(fakeResponse({ access_token: 'REFRESHED_ACCESS', refresh_token: 'ROTATED_REFRESH', expires_in: 3600 }))
      if (action.startsWith('owner-check-')) {
        await ownerStarted
        if (action === 'owner-check-purge') scoped.purgeOwner('account-a')
        else connect()
        current = scoped._forTests.readVault()
        releaseOwner()
      }
      const outcome = await pending
      const saved = scoped._forTests.readVault()
      if (['remove', 'purge', 'reconnect', 'newer-refresh', 'session-switch', 'signed-out', 'owner-error', 'owner-check-purge', 'owner-check-reconnect'].includes(action)) {
        assert.deepEqual(saved, current, 'stale refresh must not restore or replace any persisted state')
        assert.ok(outcome.error, 'invalidated refresh must reject before fetching source data')
        assert.equal(sourceTokens.includes('Bearer REFRESHED_ACCESS'), false)
      } else {
        assert.ifError(outcome.error)
        assert.equal(outcome.value.sources[0].sourceId, 'testFileA1')
        assert.deepEqual(saved.owners['account-b'], current.owners['account-b'],
          'refresh must preserve unrelated owner mutations')
        const refreshed = saved.owners['account-a'].accounts.find(row => row.id === account.id)
        assert.equal(refreshed.accessToken, 'REFRESHED_ACCESS')
        assert.equal(refreshed.refreshToken, 'ROTATED_REFRESH')
        assert.equal(refreshed.expiresAt, clock + 3600_000)
        assert.deepEqual(saved.owners['account-a'].subscriptions, current.owners['account-a'].subscriptions)
        assert.deepEqual(sourceTokens, ['Bearer REFRESHED_ACCESS'])
      }
    } finally { scoped.close() }
  })

  it('exposes persistent sync run phases and only finishes when local revision is acknowledged', async () => {
    const { flowId } = await gateway.startGithub('account-a', 'Iv1abcdef12345')
    const connected = await gateway.pollFlow('account-a', flowId)
    gateway.subscribe('account-a', {
      importId: 'imp_run_test', provider: 'github', accountId: connected.account.id,
      sourceId: 'acme/repo:README.md', sha256: 'a'.repeat(64),
    })
    const first = await gateway.syncNow('account-a')
    assert.match(first.runId, /^sync_[a-z0-9]+_[a-f0-9]{8}$/)
    assert.equal(first.runStatus, 'awaiting_apply')
    const during = gateway.state('account-a')
    assert.equal(during.syncRuns[0].status, 'awaiting_apply')
    assert.equal(during.syncRuns[0].pending, 1)
    assert.equal(during.syncRuns[0].finishedAt, null)
    assert.equal(during.subscriptions[0].pendingRunId, first.runId)
    gateway.acknowledgeSync('account-a', 'imp_run_test', first.updates[0].sha256)
    const after = gateway.state('account-a')
    assert.equal(after.syncRuns[0].status, 'completed')
    assert.equal(after.syncRuns[0].pending, 0)
    assert.equal(after.syncRuns[0].applied, 1)
    assert.ok(after.syncRuns[0].finishedAt)
    assert.equal(after.subscriptions[0].pendingRunId, null)
    assert.equal(gateway.state('account-b').syncRuns.length, 0)
  })

  it('records a failed local apply as needs-attention instead of a successful run', async () => {
    const { flowId } = await gateway.startGithub('account-a', 'Iv1abcdef12345')
    const connected = await gateway.pollFlow('account-a', flowId)
    gateway.subscribe('account-a', { importId: 'imp_savefail', provider: 'github',
      accountId: connected.account.id, sourceId: 'acme/repo:README.md',
      sha256: 'a'.repeat(64), autoSync: true })
    await gateway.syncNow('account-a')
    gateway.reportApplyFailure('account-a', 'imp_savefail')
    const status = gateway.state('account-a')
    assert.equal(status.syncRuns[0].status, 'needs_attention')
    assert.equal(status.syncRuns[0].pending, 1)
    assert.equal(status.syncRuns[0].finishedAt, null)
  })

  it('fairly rotates more than 30 approved subscriptions and persists sync progress', async () => {
    const { flowId } = await gateway.startGithub('account-a', 'Iv1abcdef12345')
    const connected = await gateway.pollFlow('account-a', flowId)
    const accountId = connected.account.id
    for (let i = 0; i < 35; i++) {
      gateway.subscribe('account-a', {
        importId: 'imp_batch_' + i, provider: 'github', accountId,
        sourceId: 'acme/repo:README.md', sha256: 'a'.repeat(64),
      })
    }
    const first = await gateway.syncNow('account-a')
    assert.equal(first.checked, 30)
    assert.equal(first.deferred, 5)
    assert.equal(first.updates.length, 30)
    const second = await gateway.syncNow('account-a')
    assert.equal(second.checked, 30)
    assert.equal(second.deferred, 5)
    const visited = new Set([...first.updates, ...second.updates].map(x => x.importId))
    assert.equal(visited.size, 35, 'sources outside the initial batch must not starve')
    const subscription = gateway.state('account-a').subscriptions.find(s => s.importId === 'imp_batch_34')
    assert.ok(subscription.lastCheckedAt)
    assert.equal(subscription.lastError, null)
    assert.ok(subscription.pendingSha)
    assert.throws(() => gateway.acknowledgeSync('account-a', 'imp_batch_34', 'b'.repeat(64)),
      /no matching pending source revision/)
    gateway.acknowledgeSync('account-a', 'imp_batch_34', subscription.pendingSha)
    const applied = gateway.state('account-a').subscriptions.find(s => s.importId === 'imp_batch_34')
    assert.ok(applied.lastSyncedAt)
    assert.equal(applied.indexStatus, 'rebuild_on_retrieval')
    assert.equal(applied.pendingSha, null)
  })

  it('persists a source-specific, safe failure status instead of reporting a successful sync', async () => {
    const { flowId } = await gateway.startGithub('account-a', 'Iv1abcdef12345')
    const connected = await gateway.pollFlow('account-a', flowId)
    gateway.subscribe('account-a', {
      importId: 'imp_missing', provider: 'github', accountId: connected.account.id,
      sourceId: 'acme/repo:missing.md', sha256: 'a'.repeat(64),
    })
    const result = await gateway.syncNow('account-a')
    assert.equal(result.checked, 1)
    assert.equal(result.failures.length, 1)
    assert.equal(result.failures[0].code, 'fetch_failed')
    const sub = gateway.state('account-a').subscriptions[0]
    assert.equal(sub.lastErrorCode, 'fetch_failed')
    assert.ok(sub.lastCheckedAt)
    assert.equal(sub.lastSyncedAt, null)
    assert.equal(sub.pendingSha, undefined)
  })

  it('manually refreshes an auto-sync-disabled source without opting it into background polling', async () => {
    const { flowId } = await gateway.startGithub('account-a', 'Iv1abcdef12345')
    const connected = await gateway.pollFlow('account-a', flowId)
    const accountId = connected.account.id
    gateway.subscribe('account-a', { importId: 'imp_disabled', provider: 'github', accountId,
      sourceId: 'acme/repo:README.md', sha256: 'a'.repeat(64), autoSync: false })
    assert.equal((await gateway.syncNow('account-a')).checked, 0)
    const checked = await gateway.syncNow('account-a', { manual: true, importId: 'imp_disabled' })
    assert.equal(checked.checked, 1)
    assert.equal(checked.updates.length, 1)
    assert.equal(gateway.state('account-a').subscriptions[0].autoSync, false)
    assert.throws(() => gateway.acknowledgeSync('account-a', 'imp_disabled', 'a'.repeat(64)), /no matching pending/)
    gateway.acknowledgeSync('account-a', 'imp_disabled', checked.updates[0].sha256)
    assert.equal((await gateway.syncNow('account-a', { manual: true, importId: 'imp_disabled' })).updates.length, 0)
  })

  it('limits targeted refresh and cannot inspect another account or nonexistent import', async () => {
    const { flowId } = await gateway.startGithub('account-a', 'Iv1abcdef12345')
    const connected = await gateway.pollFlow('account-a', flowId)
    for (const id of ['imp_one', 'imp_two']) gateway.subscribe('account-a', {
      importId: id, provider: 'github', accountId: connected.account.id,
      sourceId: 'acme/repo:README.md', sha256: 'a'.repeat(64), autoSync: false })
    const baseline = requests.length
    const result = await gateway.syncNow('account-a', { manual: true, importId: 'imp_two' })
    assert.deepEqual(result.updates.map(x => x.importId), ['imp_two'])
    assert.equal(requests.length - baseline, 1)
    await assert.rejects(gateway.syncNow('account-b', { manual: true, importId: 'imp_two' }), /not connected/)
    await assert.rejects(gateway.syncNow('account-a', { manual: true, importId: 'imp_unknown' }), /not connected/)
  })

  it('persists local apply failure without storing raw exception or clearing the pending update', async () => {
    const { flowId } = await gateway.startGithub('account-a', 'Iv1abcdef12345')
    const connected = await gateway.pollFlow('account-a', flowId)
    gateway.subscribe('account-a', { importId: 'imp_apply', provider: 'github',
      accountId: connected.account.id, sourceId: 'acme/repo:README.md', sha256: 'a'.repeat(64) })
    await gateway.syncNow('account-a')
    const before = gateway.state('account-a').subscriptions[0]
    assert.ok(before.pendingSha)
    gateway.reportApplyFailure('account-a', 'imp_apply')
    const after = gateway.state('account-a').subscriptions[0]
    assert.equal(after.lastErrorCode, 'local_apply_failed')
    assert.match(after.lastError, /persistence failed/i)
    assert.equal(after.pendingSha, before.pendingSha)
    assert.equal(after.lastSyncedAt, null)
    assert.throws(() => gateway.reportApplyFailure('account-b', 'imp_apply'), /not found/)
  })

  it('records a durable non-destructive tombstone, exponential retry window and manual recovery attempts', async () => {
    const { flowId } = await gateway.startGithub('account-a', 'Iv1abcdef12345')
    const connected = await gateway.pollFlow('account-a', flowId)
    gateway.subscribe('account-a', { importId: 'imp_deleted', provider: 'github',
      accountId: connected.account.id, sourceId: 'acme/repo:deleted.md',
      sha256: 'a'.repeat(64), autoSync: true })
    const first = await gateway.syncNow('account-a')
    assert.equal(first.failures[0].code, 'source_unavailable')
    let sub = gateway.state('account-a').subscriptions[0]
    assert.equal(sub.tombstone, true)
    assert.equal(sub.consecutiveFailures, 1)
    assert.equal(sub.appliedSha, 'a'.repeat(64), 'never delete the approved local revision')
    assert.ok(Date.parse(sub.nextRetryAt) > Date.now())
    const calls = requests.length
    const scheduled = await gateway.syncNow('account-a')
    assert.equal(scheduled.checked, 0)
    assert.equal(scheduled.retryDeferred, 1)
    assert.equal(requests.length, calls, 'backoff must avoid another network call')
    await gateway.syncNow('account-a', { manual: true, importId: 'imp_deleted' })
    sub = gateway.state('account-a').subscriptions[0]
    assert.equal(sub.consecutiveFailures, 2)
    assert.equal(sub.lastErrorCode, 'source_unavailable')
    assert.equal(sub.appliedSha, 'a'.repeat(64))
  })

  it('skips unchanged Google Drive media downloads with durable revision checkpoint and reconciles manually', async () => {
    const state = { now: 1_750_000_000_000, metadata: 0, media: 0 }
    const content = 'Read-only approved external source text.'
    const safeStorage = { isEncryptionAvailable: () => true,
      encryptString: value => Buffer.from('test:' + value),
      decryptString: buf => buf.toString().slice(5),
    }
    const alternate = createConnectorGateway({ userData: dir, safeStorage,
      now: () => state.now, fetchImpl: async url => {
        if (String(url).includes('?alt=media')) {
          state.media++
          return new Response(content, { status: 200 })
        }
        if (String(url).includes('/drive/v3/files/testFileA1')) {
          state.metadata++
          return fakeResponse({ id: 'testFileA1', name: 'Notes.txt',
            mimeType: 'text/plain', modifiedTime: '2026-11-10T07:00:00Z',
            size: content.length })
        }
        throw new Error('Unexpected endpoint ' + url)
      } })
    try {
      const connected = alternate._forTests.saveConnected('account-a', 'googledrive',
        { subject: 'owner123', label: 'user@example.test' }, { access_token: 'unit-key' })
      const sha256 = createHash('sha256').update(content).digest('hex')
      alternate.subscribe('account-a', { importId: 'imp_google', provider: 'googledrive',
        accountId: connected.id, sourceId: 'testFileA1', sha256 })
      const first = await alternate.syncNow('account-a')
      assert.equal(first.checked, 1)
      assert.equal(state.media, 1)
      assert.equal(first.updates.length, 0)
      const second = await alternate.syncNow('account-a')
      assert.equal(second.checked, 1)
      assert.equal(state.media, 1, 'unchanged source should not be downloaded again')
      await alternate.syncNow('account-a', { manual: true, importId: 'imp_google' })
      assert.equal(state.media, 2, 'manual refresh performs full read')
      state.now += 25 * 3600_000
      await alternate.syncNow('account-a')
      assert.equal(state.media, 3, 'daily reconciliation performs full read')
    } finally { alternate.close() }
  })

  it.each(['metadata', 'media'])('discards a Drive sync paused during %s when Live starts', async stage => {
    const started = Promise.withResolvers()
    const release = Promise.withResolvers()
    const content = 'Updated project notes from the approved document.'
    const calls = []
    let heldSignal
    const alternate = createConnectorGateway({
      userData: dir,
      safeStorage: {
        isEncryptionAvailable: () => true,
        encryptString: value => Buffer.from(value),
        decryptString: value => value.toString(),
      },
      fetchImpl: async (url, { signal }) => {
        const kind = url.endsWith('?alt=media') ? 'media' : 'metadata'
        calls.push(kind)
        if (!heldSignal && kind === stage) {
          heldSignal = signal
          started.resolve()
          // Simulate a provider response that has already raced with cancellation.
          await release.promise
        }
        return kind === 'media' ? new Response(content) : fakeResponse({
          id: 'testFileA1', name: 'Notes.txt', mimeType: 'text/plain', modifiedTime: 'rev2',
        })
      },
    })
    const owner = 'account-a'
    const initialSha = 'a'.repeat(64)
    try {
      const account = alternate._forTests.saveConnected(owner, 'googledrive',
        { subject: 'owner123', label: 'fixture@example.test' }, { access_token: 'unit-key' })
      alternate.subscribe(owner, { importId: 'imp_google', provider: 'googledrive',
        accountId: account.id, sourceId: 'testFileA1', sha256: initialSha })
      const pass = alternate.syncNow(owner)
      await started.promise
      alternate.setLivePaused(true)
      const duringLive = await alternate.syncNow(owner)
      // The original pass must stay cancelled even if Live has already ended.
      alternate.setLivePaused(false)
      release.resolve()
      const interrupted = await pass

      assert.deepEqual(calls, stage === 'media' ? ['metadata', 'media'] : ['metadata'])
      assert.equal(heldSignal.aborted, true)
      assert.equal(duringLive.paused, true)
      assert.equal(interrupted.runStatus, 'paused')
      assert.deepEqual(interrupted.updates, [])
      assert.deepEqual(interrupted.failures, [])
      const [subscription] = alternate.state(owner).subscriptions
      assert.equal(subscription.appliedSha, initialSha)
      assert.equal(subscription.pendingSha, undefined)
      assert.equal(subscription.nextRetryAt, undefined)

      const resumed = await alternate.syncNow(owner)
      assert.equal(resumed.updates.length, 1)
      assert.equal(resumed.updates[0].text, content)
      alternate.acknowledgeSync(owner, 'imp_google', resumed.updates[0].sha256)
      assert.deepEqual((await alternate.syncNow(owner)).updates, [])
    } finally {
      release.resolve()
      alternate.close()
    }
  })

  it('pauses source sync without cancelling a refresh shared with account verification', async () => {
    const refreshStarted = Promise.withResolvers()
    const refreshResponse = Promise.withResolvers()
    const owner = 'account-a'
    const tokenUrl = 'https://oauth2.googleapis.com/token'
    const identityUrl = 'https://www.googleapis.com/oauth2/v3/userinfo'
    const fileUrl = 'https://www.googleapis.com/drive/v3/files/testFileA1'
    const calls = []
    const scoped = createConnectorGateway({
      userData: dir,
      safeStorage: {
        isEncryptionAvailable: () => true,
        encryptString: value => Buffer.from('sealed:' + value),
        decryptString: value => value.toString().slice(7),
      },
      fetchImpl: async (url, options) => {
        calls.push(url)
        if (url === tokenUrl) {
          refreshStarted.resolve(options.signal)
          return refreshResponse.promise
        }
        assert.equal(options.headers.Authorization, 'Bearer new-access')
        if (url === identityUrl) return fakeResponse({ sub: 'drive-subject' })
        if (url.startsWith(fileUrl + '?fields=')) return fakeResponse({
          name: 'Notes.txt', mimeType: 'text/plain', modifiedTime: 'rev2',
        })
        if (url === fileUrl + '?alt=media') return new Response('Updated project notes.')
        throw new Error('Unexpected fixture endpoint')
      },
    })
    try {
      const account = scoped._forTests.saveConnected(owner, 'googledrive',
        { subject: 'drive-subject', label: 'fixture@example.test' },
        { access_token: 'old-access', refresh_token: 'old-refresh', expires_in: 1 },
        { clientId: 'fixture-client' })
      scoped.subscribe(owner, { importId: 'imp_refresh', provider: 'googledrive',
        accountId: account.id, sourceId: 'testFileA1', sha256: 'a'.repeat(64) })

      const sync = scoped.syncNow(owner)
      const signal = await refreshStarted.promise
      const verification = scoped.verifyAccount(owner, 'googledrive', account.id)
      scoped.setLivePaused(true)
      const whileLive = await scoped.syncNow(owner)
      scoped.setLivePaused(false)
      refreshResponse.resolve(fakeResponse({
        access_token: 'new-access', refresh_token: 'new-refresh', expires_in: 3600,
      }))
      const [paused, verified] = await Promise.all([sync, verification])

      assert.deepEqual(calls, [tokenUrl, identityUrl], 'the paused sync must not read source metadata')
      assert.equal(signal.aborted, false, 'the foreground verification still needs the shared refresh')
      assert.equal(whileLive.paused, true)
      assert.equal(verified.ok, true)
      assert.equal(paused.runStatus, 'paused')
      assert.deepEqual(paused.updates, [])
      assert.deepEqual(paused.failures, [])
      assert.equal(scoped.state(owner).subscriptions[0].pendingSha, undefined)

      const resumed = await scoped.syncNow(owner)
      assert.equal(resumed.updates[0].text, 'Updated project notes.')
      assert.equal(calls.filter(url => url === tokenUrl).length, 1,
        'retry should reuse the persisted refreshed credential')
    } finally { scoped.close() }
  })

  it.each(['purge', 'close'])('aborts an active Drive sync on %s without reviving or mutating owner state', async action => {
    const started = Promise.withResolvers()
    const release = Promise.withResolvers()
    let heldSignal
    const calls = []
    const scoped = createConnectorGateway({
      userData: dir,
      safeStorage: {
        isEncryptionAvailable: () => true,
        encryptString: value => Buffer.from(value),
        decryptString: value => value.toString(),
      },
      fetchImpl: async (url, { signal }) => {
        calls.push(url)
        heldSignal = signal
        started.resolve()
        await release.promise
        return fakeResponse({ id: 'testFileA1', name: 'Notes.txt', mimeType: 'text/plain', modifiedTime: 'rev2' })
      },
    })
    const owner = 'account-a'
    try {
      const account = scoped._forTests.saveConnected(owner, 'googledrive',
        { subject: 'owner123', label: 'fixture@example.test' }, { access_token: 'unit-key' })
      scoped.subscribe(owner, { importId: 'imp_abort', provider: 'googledrive',
        accountId: account.id, sourceId: 'testFileA1', sha256: 'a'.repeat(64) })
      const pass = scoped.syncNow(owner)
      await started.promise
      if (action === 'purge') scoped.purgeOwner(owner)
      else scoped.close()
      assert.equal(heldSignal.aborted, true)
      release.resolve()
      const result = await pass
      assert.equal(calls.length, 1, 'aborted sync must not fetch media after metadata')
      assert.deepEqual(result.updates, [])
      assert.deepEqual(result.failures, [])
      assert.equal(result.paused, true)
      if (action === 'purge') {
        assert.equal(scoped._forTests.readVault().owners[owner], undefined)
      } else {
        assert.equal(scoped.state(owner).subscriptions[0].pendingSha, undefined)
      }
    } finally {
      release.resolve()
      scoped.close()
    }
  })
  it('recovers a pending approved-source revision after process restart without duplicate writes', async () => {
    const safeStorage = { isEncryptionAvailable: () => true,
      encryptString: value => Buffer.from('sealed:' + value),
      decryptString: buffer => buffer.toString().replace(/^sealed:/, ''),
    }
    const content = 'Durable approved source content.'
    const fetchImpl = async url => {
      if (String(url).includes('/repos/acme/repo/contents/README.md'))
        return fakeResponse({ type: 'file', name: 'README.md', size: content.length, sha: 'rev1',
          encoding: 'base64', content: Buffer.from(content).toString('base64') })
      throw Error('Unexpected request')
    }
    const create = () => createConnectorGateway({ userData: dir, safeStorage, fetchImpl })
    const initial = create()
    const account = initial._forTests.saveConnected('account-a', 'github', { subject: '55', label: 'dev' },
      { access_token: 'unit-key' })
    initial.subscribe('account-a', { importId: 'imp_crash', provider: 'github', accountId: account.id,
      sourceId: 'acme/repo:README.md', sha256: 'a'.repeat(64) })
    const pending = await initial.syncNow('account-a')
    assert.equal(pending.updates.length, 1)
    const savedSha = pending.updates[0].sha256
    initial.close() // Simulated crash before renderer persists/acknowledges update.
    const recovered = create()
    try {
      assert.equal(recovered.state('account-a').subscriptions[0].pendingSha, savedSha)
      const replay = await recovered.syncNow('account-a')
      assert.equal(replay.updates.length, 1)
      assert.equal(replay.updates[0].sha256, savedSha)
      recovered.acknowledgeSync('account-a', 'imp_crash', savedSha)
      assert.equal((await recovered.syncNow('account-a')).updates.length, 0)
    } finally { recovered.close() }
  })

  it('completes Google Desktop PKCE callback with state verification and encrypted identity', async () => {
    const opened = []
    const externalRequests = []
    const safeStorage = {
      isEncryptionAvailable: () => true,
      encryptString: value => Buffer.from('safe:' + value),
      decryptString: buf => buf.toString().slice(5),
    }
    const google = createConnectorGateway({
      userData: dir, safeStorage,
      openExternal: async url => { opened.push(url) },
      fetchImpl: async url => {
        externalRequests.push(url)
        if (url === 'https://oauth2.googleapis.com/token') return fakeResponse({
          access_token: 'GOOGLE_PRIVATE_ACCESS_TOKEN', refresh_token: 'GOOGLE_PRIVATE_REFRESH',
          expires_in: 3600, scope: 'openid email profile',
        })
        if (url === 'https://www.googleapis.com/oauth2/v3/userinfo') return fakeResponse({
          sub: 'google-sub-123', email: 'dev@example.test',
        })
        throw Error('Unexpected external URL ' + url)
      },
    })
    try {
      const flow = await google.startGoogle('account-a', 'googledrive', '123456-mockmate.apps.googleusercontent.com')
      assert.equal(flow.status, 'pending')
      assert.equal(opened.length, 1)
      const auth = new URL(opened[0])
      assert.equal(auth.searchParams.get('code_challenge_method'), 'S256')
      assert.match(auth.searchParams.get('scope'), /drive.readonly/)
      const redirect = auth.searchParams.get('redirect_uri')
      assert.match(redirect, /^http:\/\/127\.0\.0\.1:[0-9]+\/oauth\/callback$/)
      const invalid = await fetch(redirect + '?state=wrong&code=invalid')
      assert.equal(invalid.status, 400)
      const expectedState = auth.searchParams.get('state')
      const wrongAscii = (expectedState[0] === 'a' ? 'b' : 'a') + expectedState.slice(1)
      // Same JS length is not the same UTF-8 byte length. Exercise the actual
      // HTTP callback instead of mocking timingSafeEqual or the receiver.
      for (const malformed of [wrongAscii, 'é' + expectedState.slice(1), '😀' + expectedState.slice(2)]) {
        assert.equal(malformed.length, expectedState.length)
        const rejected = await fetch(redirect + '?state=' + encodeURIComponent(malformed) + '&code=invalid', {
          signal: AbortSignal.timeout(1000),
        })
        assert.equal(rejected.status, 400)
        assert.equal(await rejected.text(), 'Invalid OAuth state')
      }
      assert.equal(externalRequests.length, 0, 'invalid state must not exchange a code or fetch identity')
      assert.equal((await google.pollFlow('account-a', flow.flowId)).status, 'pending')
      const good = await fetch(redirect + '?state=' + encodeURIComponent(auth.searchParams.get('state')) + '&code=authorized')
      assert.equal(good.status, 200)
      let result
      for (let i = 0; i < 25; i++) {
        result = await google.pollFlow('account-a', flow.flowId)
        if (result.status === 'connected') break
        await new Promise(resolve => setTimeout(resolve, 10))
      }
      assert.equal(result.status, 'connected')
      assert.equal(result.account.label, 'dev@example.test')
      const verified = await google.verifyAccount('account-a', 'googledrive', result.account.id)
      assert.equal(verified.account.subject, 'google-sub-123')
      assert.equal(JSON.stringify(verified).includes('GOOGLE_PRIVATE'), false)
      assert.deepEqual(google.state('account-b').accounts, [])
      assert.equal(JSON.stringify(google.state('account-a')).includes('GOOGLE_PRIVATE'), false)
    } finally { google.close() }
  })

  it.each(['purge', 'close', 'expire', 'cancel', 'unchanged'])
  ('does not revive Google authorization invalidated during owner verification: %s', async action => {
    let opened, releaseOwner, ownerStarted, clock = 1000
    const started = new Promise(resolve => { ownerStarted = resolve })
    const owner = new Promise(resolve => { releaseOwner = resolve })
    const google = createConnectorGateway({
      userData: dir, now: () => clock,
      safeStorage: { isEncryptionAvailable: () => true,
        encryptString: value => Buffer.from('safe:' + value),
        decryptString: value => value.toString().slice(5) },
      openExternal: async url => { opened = new URL(url) },
      currentOwner: async () => { ownerStarted(); return owner },
      fetchImpl: async url => {
        if (url === 'https://oauth2.googleapis.com/token') return fakeResponse({ access_token: 'GOOGLE_PRIVATE_TOKEN' })
        if (url === 'https://www.googleapis.com/oauth2/v3/userinfo') return fakeResponse({ sub: '123', email: 'dev@example.test' })
        throw new Error('Unexpected endpoint')
      },
    })
    try {
      const { flowId } = await google.startGoogle('account-a', 'googledrive', '123456-mockmate.apps.googleusercontent.com')
      const response = await fetch(opened.searchParams.get('redirect_uri') + '?state=' +
        encodeURIComponent(opened.searchParams.get('state')) + '&code=authorized')
      assert.equal(response.status, 200)
      await response.text()
      await started
      if (action === 'purge') google.purgeOwner('account-a')
      if (action === 'close') google.close()
      if (action === 'cancel') assert.deepEqual(google.cancelFlow('account-a', flowId), { cancelled: true })
      if (action === 'expire') clock += 10 * 60 * 1000 + 1
      releaseOwner('account-a')
      // Drain the callback continuation after the deferred ownership check.
      await new Promise(resolve => setImmediate(resolve))
      if (action === 'unchanged') {
        assert.equal((await google.pollFlow('account-a', flowId)).status, 'connected')
        assert.equal(google.state('account-a').accounts.length, 1)
      } else {
        assert.deepEqual(google.state('account-a').accounts, [])
        assert.equal(JSON.stringify(google._forTests.readVault()).includes('GOOGLE_PRIVATE_TOKEN'), false)
        await assert.rejects(google.pollFlow('account-a', flowId), /not found|expired/)
      }
    } finally { google.close() }
  })

  it('releases stopped Google authorizations and closes their loopback receivers', async () => {
    const opened = []
    const google = createConnectorGateway({
      userData: dir,
      safeStorage: { isEncryptionAvailable: () => true },
      openExternal: async url => opened.push(new URL(url)),
      fetchImpl: async () => { throw Error('Unexpected provider request') },
    })
    try {
      const start = () => google.startGoogle('account-a', 'googledrive', '123456-mockmate.apps.googleusercontent.com')
      const stopped = []
      for (let i = 0; i < 3; i++) {
        const { flowId } = await start()
        assert.deepEqual(google.cancelFlow('account-a', flowId), { cancelled: true })
        assert.deepEqual(google.cancelFlow('account-a', flowId), { cancelled: false })
        stopped.push(flowId)
      }
      const next = await start()
      for (const [i, flowId] of stopped.entries()) {
        const auth = opened[i]
        const callback = new URL(auth.searchParams.get('redirect_uri'))
        callback.search = new URLSearchParams({ state: auth.searchParams.get('state'), code: 'fixture' })
        await assert.rejects(fetch(callback, { signal: AbortSignal.timeout(1000) }),
          error => error.cause?.code === 'ECONNREFUSED')
        await assert.rejects(google.pollFlow('account-a', flowId), /not found/)
      }
      assert.throws(() => google.cancelFlow('account-b', next.flowId), /not found/)
      assert.equal((await google.pollFlow('account-a', next.flowId)).status, 'pending')
      assert.deepEqual(google.state('account-a').accounts, [])
    } finally { google.close() }
  })

  it.each(['access_denied', 'server_error'])('finishes Google consent error %s without provider calls or untrusted details', async error => {
    const opened = []
    let providerCalls = 0
    const google = createConnectorGateway({
      userData: dir,
      safeStorage: { isEncryptionAvailable: () => true,
        encryptString: () => { throw Error('Denial must not store credentials') },
        decryptString: () => { throw Error('Denial must not read credentials') } },
      openExternal: async url => opened.push(url),
      fetchImpl: async () => { providerCalls++; throw Error('Unexpected provider request') },
    })
    try {
      const flow = await google.startGoogle('account-a', 'googledrive', '123456-mockmate.apps.googleusercontent.com')
      const auth = new URL(opened[0])
      const redirect = auth.searchParams.get('redirect_uri')
      const denied = state => redirect + '?' + new URLSearchParams({
        state, error, error_description: 'UNTRUSTED_SECRET_DETAIL',
      })
      const invalid = await fetch(denied('wrong'))
      assert.equal(invalid.status, 400)
      assert.equal((await google.pollFlow('account-a', flow.flowId)).status, 'pending')
      const callback = denied(auth.searchParams.get('state'))
      const preflight = await fetch(callback, { method: 'HEAD' })
      assert.equal(preflight.status, 405)
      assert.equal(preflight.headers.get('allow'), 'GET')
      assert.equal((await google.pollFlow('account-a', flow.flowId)).status, 'pending')
      const response = await fetch(callback)
      assert.equal(response.status, 200)
      assert.equal(response.headers.get('cache-control'), 'no-store')
      const body = await response.text()
      assert.equal(body.includes('UNTRUSTED_SECRET_DETAIL'), false)
      const result = await google.pollFlow('account-a', flow.flowId)
      assert.deepEqual(result, { status: 'error', error: error === 'access_denied'
        ? 'Google authorization was declined. Connect again when ready.'
        : 'Google authorization failed. Please connect again.' })
      assert.equal(providerCalls, 0)
      assert.deepEqual(google.state('account-a').accounts, [])
      await assert.rejects(google.pollFlow('account-a', flow.flowId), /not found/)
      await assert.rejects(fetch(redirect, { signal: AbortSignal.timeout(1000) }),
        error => error.cause?.code === 'ECONNREFUSED')
    } finally { google.close() }
  })

  it.each([false, true].flatMap(available => ['state', 'github', 'google'].map(operation => ({ available, operation }))))('blocks insecure storage before $operation (available=$available)', async ({ available, operation }) => {
    const { writeFileSync, readFileSync } = require('node:fs')
    const vaultPath = path.join(dir, 'connected-accounts.v1.bin')
    const original = Buffer.from('existing-vault-must-survive')
    writeFileSync(vaultPath, original)
    let calls = 0
    const unexpected = () => { calls++; throw Error('insecure operation reached') }
    const blocked = createConnectorGateway({ userData: dir, safeStorage: {
      isEncryptionAvailable: () => available,
      getSelectedStorageBackend: () => 'basic_text',
      encryptString: unexpected, decryptString: unexpected,
    }, openExternal: unexpected, fetchImpl: unexpected })
    try {
      if (operation === 'state') assert.throws(() => blocked.state('account-a'), /encryption unavailable/)
      if (operation === 'github') await assert.rejects(blocked.startGithub('account-a', 'Iv1abcdef12345'), /encryption unavailable/)
      if (operation === 'google') await assert.rejects(blocked.startGoogle('account-a', 'googledrive', '123-test.apps.googleusercontent.com'), /encryption unavailable/)
      assert.equal(calls, 0)
      assert.deepEqual(readFileSync(vaultPath), original)
    } finally { blocked.close() }
  })

  it('refuses plaintext token storage when OS encryption is not available', () => {
    const blocked = createConnectorGateway({ userData: dir, safeStorage: {
      isEncryptionAvailable: () => false,
    }, openExternal: async () => {} })
    assert.throws(() => blocked.state('account-a'), /encryption unavailable/)
  })
})
