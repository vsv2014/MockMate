const crypto = require('node:crypto')
const { defaultDesktopRetentionPolicy } = require('../shared/policy/recording.js')

const validateScope = value => {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9._-]{1,160}$/.test(value)) {
    throw Object.assign(new Error('invalid_scope'), { code: 'invalid_scope' })
  }
  return value
}

const fail = code => Object.assign(new Error(code), { code })
const PREPARE_TTL_MS = 120_000
const CAPTURE_GRANT_TTL_MS = 10 * 60_000
const OPERATION_DRAIN_MS = 5_000
const recordingKey = scope => crypto.createHash('sha256').update(scope).digest('hex')

function safeText(value, max = 180) {
  return typeof value === 'string' ? value.slice(0, max) : ''
}

class RecordingController {
  constructor({
    platform,
    store,
    getMainWindow,
    enumerateSources,
    issuePlaybackUrl,
    exportRecording,
    mp4ExportSupported = false,
    captureDisabled = false,
    now = Date.now,
    drainTimeoutMs = OPERATION_DRAIN_MS,
  } = {}) {
    this.platform = platform
    this.store = store
    this.getMainWindow = getMainWindow || (() => null)
    this.enumerateSources = enumerateSources || (async () => [])
    this.issuePlaybackUrl = issuePlaybackUrl || (async () => { throw fail('recording_playback_unavailable') })
    this.exportRecording = exportRecording || (async () => { throw fail('recording_export_unavailable') })
    this.captureDisabled = captureDisabled === true
    this.mp4ExportSupported = !this.captureDisabled && mp4ExportSupported === true
    this.now = now
    this.drainTimeoutMs = drainTimeoutMs
    this.suspendedScopes = new Set()
    this.drainingScopes = new Set()
    this.deletingScopes = new Set()
    this.accountDeletionScopes = new Set()
    this.accountDeletionInProgress = new Set()
    this.scopeOperations = new Map()
    this.deletingRecordings = new Set()
    this.exportOperations = new Map()
    this.scopeDrains = new Map()
    this.prepared = null
    this.granted = null
    this.prepareSequence = 0
    this.preparingScope = null
    this.grantingScope = null
    this.grantingSequence = null
    this.starting = false
    this.startingScope = null
    this.startingPromise = null
    this.active = null
  }

  get trustedWindow() {
    const win = this.getMainWindow()
    if (!win || win.isDestroyed?.()) return null
    return win
  }

  isTrustedEvent(event) {
    const win = this.trustedWindow
    return Boolean(win && event?.sender === win.webContents && event?.senderFrame === win.webContents.mainFrame)
  }

  isTrustedFrame(frame) {
    const win = this.trustedWindow
    return Boolean(win && frame && frame === win.webContents.mainFrame)
  }

  ensureSupported() {
    if (this.captureDisabled) throw fail('recording_disabled_in_build')
    if (this.platform !== 'win32') throw fail('recording_windows_p0_only')
  }

  async ensureStoreReady() {
    if (typeof this.store?.initialize === 'function') await this.store.initialize()
  }

  operationKey(scope, id) { return `${recordingKey(validateScope(scope))}:${id}` }

  resumeScope(scope) { this.suspendedScopes.delete(validateScope(scope)) }

  trackScopeOperation(scope) {
    let operations = this.scopeOperations.get(scope)
    if (!operations) { operations = new Set(); this.scopeOperations.set(scope, operations) }
    let resolve
    const operation = { done: new Promise(done => { resolve = done }) }
    operations.add(operation)
    return () => {
      operations.delete(operation)
      if (!operations.size && this.scopeOperations.get(scope) === operations) this.scopeOperations.delete(scope)
      resolve()
    }
  }

  async waitForScopeOperations(scope, timeoutMs = this.drainTimeoutMs) {
    const operations = [...(this.scopeOperations.get(scope) || [])]
    if (!operations.length) return
    let timer
    try {
      await Promise.race([
        Promise.all(operations.map(operation => operation.done)),
        new Promise((_, reject) => { timer = setTimeout(() => reject(fail('recording_operation_busy')), timeoutMs) }),
      ])
    } finally { clearTimeout(timer) }
  }

  invalidateScopePreparation(scope) {
    if (this.preparingScope !== scope && this.grantingScope !== scope
      && this.prepared?.scope !== scope && this.granted?.scope !== scope) return
    this.prepareSequence += 1
    this.preparingScope = null
    this.grantingScope = null
    this.grantingSequence = null
    this.prepared = null
    this.granted = null
  }

  async cancelRecordingOperationsByHash(expectedScopeHash, id, timeoutMs = this.drainTimeoutMs) {
    const key = `${expectedScopeHash}:${id}`
    const operations = [...(this.exportOperations.get(key) || [])]
    for (const operation of operations) {
      try { operation.controller.abort(fail('recording_operation_cancelled')) } catch {}
    }
    if (operations.length) {
      let timer
      try {
        await Promise.race([
          Promise.allSettled(operations.map(operation => operation.promise).filter(Boolean)),
          new Promise((_, reject) => { timer = setTimeout(() => reject(fail('recording_operation_busy')), timeoutMs) }),
        ])
      } finally { clearTimeout(timer) }
    }
    await this.store?.cancelRecordingOperationsByHash?.(expectedScopeHash, id, timeoutMs)
  }

  async cancelScopeOperations(scope, timeoutMs = this.drainTimeoutMs) {
    const normalized = validateScope(scope)
    const expectedScopeHash = recordingKey(normalized)
    const prefix = `${expectedScopeHash}:`
    const keys = new Set([...this.exportOperations.keys()].filter(key => key.startsWith(prefix)))
    for (const key of keys) await this.cancelRecordingOperationsByHash(expectedScopeHash, key.slice(prefix.length), timeoutMs)
    await this.store?.cancelScopeOperations?.(normalized, timeoutMs)
  }

  async drainScope(scope, { failureCode = 'app_closed', suspend = true, timeoutMs = this.drainTimeoutMs } = {}) {
    const normalized = validateScope(scope)
    const existing = this.scopeDrains.get(normalized)
    if (existing) return existing
    const draining = (async () => {
      this.drainingScopes.add(normalized)
      this.invalidateScopePreparation(normalized)
      try {
        const starting = this.startingScope === normalized ? this.startingPromise : null
        if (starting) {
          let timer
          try {
            await Promise.race([
              starting.catch(() => {}),
              new Promise((_, reject) => { timer = setTimeout(() => reject(fail('recording_drain_failed')), timeoutMs) }),
            ])
          } finally { clearTimeout(timer) }
        }
        const activeAtStart = this.active?.scope === normalized ? this.active : null
        if (activeAtStart) {
          try {
            this.trustedWindow?.webContents?.send('recording-stop-request', {
              id: activeAtStart.id, failureCode,
            })
          } catch {}
          const deadline = Date.now() + timeoutMs
          while (this.active?.scope === normalized && Date.now() < deadline) {
            await new Promise(resolve => setTimeout(resolve, 20))
          }
          if (this.active?.scope === normalized) {
            const active = this.active
            try {
              await this.store.stop({ scope: normalized, id: active.id, failureCode })
              if (this.active === active) this.active = null
              this.trustedWindow?.webContents?.setBackgroundThrottling?.(true)
              try { this.trustedWindow?.webContents?.send('recording-force-stop', { id: active.id, failureCode, finalized: true }) } catch {}
            } catch (error) {
              try { this.trustedWindow?.webContents?.send('recording-force-stop', { id: active.id, failureCode, finalized: false }) } catch {}
              throw fail(error?.code || 'recording_drain_failed')
            }
          }
        }
        await this.cancelScopeOperations(normalized, timeoutMs)
        this.store?.forgetAccountKey?.(normalized)
        if (suspend) this.suspendedScopes.add(normalized)
      } finally {
        this.drainingScopes.delete(normalized)
      }
    })()
    this.scopeDrains.set(normalized, draining)
    try { await draining } finally { if (this.scopeDrains.get(normalized) === draining) this.scopeDrains.delete(normalized) }
  }

  async handle(event, payload = {}, authorization = null) {
    if (!this.isTrustedEvent(event)) return { ok: false, code: 'untrusted_sender' }
    const op = payload?.op
    const scope = payload?.scope
    let releaseScopeOperation = null
    try {
      validateScope(scope)
      const assertAuthorization = async () => {
        if (authorization && (typeof authorization.isCurrent !== 'function' || !await authorization.isCurrent())) {
          throw fail('scope_not_authorized')
        }
      }
      const assertOperational = ({ allowDuringDrain = false, id = null } = {}) => {
        if (this.suspendedScopes.has(scope) && !['status', 'delete-all', 'account-delete-cancel'].includes(op)) {
          throw fail('recording_scope_suspended')
        }
        if (this.deletingScopes.has(scope) && !['delete-all', 'account-delete-begin', 'account-delete-cancel'].includes(op)) {
          throw fail('recording_scope_deleting')
        }
        if (this.accountDeletionScopes.has(scope) && op !== 'account-delete-cancel') throw fail('recording_scope_deleting')
        if (this.drainingScopes.has(scope) && !allowDuringDrain) throw fail('recording_scope_draining')
        if (id && this.deletingRecordings.has(this.operationKey(scope, id))) throw fail('recording_scope_deleting')
      }
      if (authorization) await assertAuthorization()
      assertOperational({ allowDuringDrain: ['append-chunk', 'stop', 'status', 'account-delete-cancel'].includes(op), id: payload?.id })
      if (!['account-delete-begin', 'account-delete-cancel'].includes(op)) {
        releaseScopeOperation = this.trackScopeOperation(scope)
      }
      let value
      if (op === 'status') {
        let security = { available: true, code: null }
        if (typeof this.store?.securityStatus === 'function') security = await this.store.securityStatus(scope)
        else if (typeof this.store?.initialize === 'function') {
          try { await this.store.initialize() } catch (error) { security = { available: false, code: error?.code || 'recording_secure_storage_unavailable' } }
        }
        await assertAuthorization()
        let retentionPolicy = typeof this.store?.getRetentionPolicy === 'function'
          ? null
          : security.available ? defaultDesktopRetentionPolicy() : null
        let retentionError = null
        if (security.available && typeof this.store?.getRetentionPolicy === 'function') {
          try { retentionPolicy = await this.store.getRetentionPolicy(scope) }
          catch (error) { retentionError = error?.code || 'recording_retention_unavailable' }
          await assertAuthorization()
        }
        const platformSupported = this.platform === 'win32' && !this.captureDisabled
        value = {
          supported: platformSupported && security.available === true,
          platform: this.platform,
          captureDisabled: this.captureDisabled,
          video: platformSupported && security.available === true,
          microphone: platformSupported && security.available === true,
          systemAudio: platformSupported && security.available === true,
          mp4Export: platformSupported && security.available === true && this.mp4ExportSupported,
          encryptionAtRest: security.available === true,
          securityCode: security.code || null,
          retentionPolicy,
          retentionError,
          retentionDays: retentionPolicy?.mode === 'days' ? retentionPolicy.days : null,
          reason: this.captureDisabled ? 'New local recordings and MP4 export are disabled in this build.' : !platformSupported ? 'Windows is the first supported recorder target.' : security.code || null,
        }
      } else if (op === 'list-sources') {
        this.ensureSupported()
        await this.ensureStoreReady()
        await assertAuthorization()
        const sources = await this.enumerateSources()
        await assertAuthorization()
        value = sources.map(source => ({
          id: safeText(source.id, 512),
          name: safeText(source.name, 160) || 'Capture source',
          type: source.type === 'screen' ? 'screen' : 'window',
          displayId: safeText(source.display_id, 64),
          thumbnail: typeof source.thumbnail?.toDataURL === 'function' ? source.thumbnail.toDataURL() : '',
        })).filter(source => source.id)
      } else if (op === 'prepare') {
        this.ensureSupported()
        const runId = safeText(payload.runId)
        const sourceId = safeText(payload.sourceId, 512)
        if (payload.consent !== true || payload.consentStatementVersion !== 1) throw fail('recording_consent_required')
        if (!runId || !sourceId) throw fail('recording_source_invalid')
        if (this.active || this.starting) throw fail('recording_already_active')
        const sequence = ++this.prepareSequence
        this.preparingScope = scope
        this.grantingScope = null
        this.grantingSequence = null
        this.prepared = null
        this.granted = null
        try {
          await this.ensureStoreReady()
          await assertAuthorization()
          if (sequence !== this.prepareSequence) throw fail('recording_prepare_superseded')
          const sources = await this.enumerateSources()
          await assertAuthorization()
          if (sequence !== this.prepareSequence) throw fail('recording_prepare_superseded')
          const source = sources.find(item => item.id === sourceId)
          if (!source) throw fail('recording_source_not_found')
          this.prepared = {
            scope,
            runId,
            sourceId,
            sourceName: safeText(source.name, 160),
            sourceType: String(source.id).startsWith('screen:') ? 'screen' : 'window',
            source,
            consent: true,
            consentStatementVersion: 1,
            authorization,
            frame: this.trustedWindow.webContents.mainFrame,
            expiresAt: this.now() + PREPARE_TTL_MS,
          }
          this.granted = null
          value = { prepared: true }
        } finally {
          if (this.prepareSequence === sequence) this.preparingScope = null
        }
      } else if (op === 'cancel-prepare') {
        this.invalidateScopePreparation(scope)
        value = { cancelled: true }
      } else if (op === 'get-retention') {
        value = await this.store.getRetentionPolicy(scope)
        await assertAuthorization()
      } else if (op === 'set-retention') {
        value = await this.store.setRetentionPolicy({ scope, policy: payload.policy })
        await assertAuthorization()
      } else if (op === 'adopt-legacy-retention') {
        value = await this.store.adoptLegacyRetention(scope)
        await assertAuthorization()
      } else if (op === 'start') {
        this.ensureSupported()
        const grant = this.granted
        if (!grant || grant.consent !== true || payload.consent !== true
          || grant.consentStatementVersion !== 1 || payload.consentStatementVersion !== 1
          || grant.expiresAt < this.now()
          || grant.frame !== this.trustedWindow.webContents.mainFrame
          || grant.scope !== scope || grant.runId !== payload.runId || grant.sourceId !== payload.sourceId
          || (grant.authorization?.isCurrent && !await grant.authorization.isCurrent())) {
          throw fail('recording_capture_not_authorized')
        }
        if (this.active || this.starting) throw fail('recording_already_active')
        if (authorization) await assertAuthorization()
        const width = payload.quality === '1080p' ? 1920 : 1280
        const height = payload.quality === '1080p' ? 1080 : 720
        this.starting = true
        this.startingScope = scope
        this.granted = null
        this.startingPromise = Promise.resolve().then(() => this.store.start({
          scope,
          runId: grant.runId,
          sourceId: grant.sourceId,
          sourceName: grant.sourceName,
          sourceType: grant.sourceType,
          width,
          height,
          fps: 30,
          webcam: payload.webcam === true,
          consentAttestation: {
            kind: 'local_user_assertion',
            statementVersion: grant.consentStatementVersion,
            assertedAt: new Date(this.now()).toISOString(),
          },
        }))
        try {
          const summary = await this.startingPromise
          this.active = { id: summary.id, scope, runId: grant.runId, frame: grant.frame }
          this.trustedWindow?.webContents?.setBackgroundThrottling?.(false)
          if (authorization && !await authorization.isCurrent()) {
            await this.store.stop({ scope, id: summary.id, failureCode: 'app_closed' })
            this.active = null
            this.trustedWindow?.webContents?.setBackgroundThrottling?.(true)
            throw fail('scope_not_authorized')
          }
          value = summary
        } finally {
          this.starting = false
          this.startingScope = null
          this.startingPromise = null
        }
      } else if (op === 'append-chunk') {
        this.ensureSupported()
        this.assertActive(scope, payload.id)
        value = await this.store.appendChunk({ scope, id: payload.id, index: payload.index, data: payload.data })
        await assertAuthorization()
      } else if (op === 'stop') {
        this.ensureSupported()
        this.assertActive(scope, payload.id)
        try {
          value = await this.store.stop({ scope, id: payload.id, failureCode: payload.failureCode || null })
          this.active = null
          // stop is a non-destructive local commit. If the hosted lease expires
          // while it is finalizing, the durable result must still reach the UI
          // so it does not retry with a recording ID that is already complete.
        } finally {
          this.trustedWindow?.webContents?.setBackgroundThrottling?.(true)
        }
      } else if (op === 'list') {
        value = await this.store.list(scope)
        await assertAuthorization()
      } else if (op === 'playback-url') {
        const media = await this.store.sourceFile({ scope, id: payload.id })
        await assertAuthorization()
        if (media.status === 'recording') throw fail('recording_active')
        const url = await this.issuePlaybackUrl({ scope, id: media.id })
        await assertAuthorization()
        value = { url }
      } else if (op === 'export-mp4') {
        if (this.captureDisabled) throw fail('recording_disabled_in_build')
        const media = await this.store.sourceFile({ scope, id: payload.id })
        await assertAuthorization()
        if (media.status === 'recording') throw fail('recording_active')
        const key = this.operationKey(scope, media.id)
        const operation = { scope, controller: new AbortController(), promise: null }
        let operations = this.exportOperations.get(key)
        if (!operations) { operations = new Set(); this.exportOperations.set(key, operations) }
        operations.add(operation)
        try {
          operation.promise = Promise.resolve(this.exportRecording({
            scope,
            id: media.id,
            media,
            signal: operation.controller.signal,
            assertAuthorized: assertAuthorization,
          }))
          value = await operation.promise
          await assertAuthorization()
          if (operation.controller.signal.aborted) throw fail('recording_operation_cancelled')
        } finally {
          operations.delete(operation)
          if (!operations.size && this.exportOperations.get(key) === operations) this.exportOperations.delete(key)
        }
      } else if (op === 'delete') {
        const id = payload.id
        if (this.active?.scope === scope && this.active?.id === id) throw fail('recording_active')
        const key = this.operationKey(scope, id)
        if (this.deletingRecordings.has(key)) throw fail('recording_scope_deleting')
        this.deletingRecordings.add(key)
        try {
          await this.cancelRecordingOperationsByHash(recordingKey(scope), id)
          await assertAuthorization()
          value = await this.store.delete({ scope, id })
          await assertAuthorization()
        } finally { this.deletingRecordings.delete(key) }
      } else if (op === 'delete-all') {
        if ((this.active && this.active.scope === scope)
          || (this.starting && this.startingScope === scope)) throw fail('recording_active')
        this.deletingScopes.add(scope)
        this.invalidateScopePreparation(scope)
        try {
          await this.cancelScopeOperations(scope)
          await assertAuthorization()
          value = await this.store.deleteAll({ scope })
          await assertAuthorization()
        } finally { this.deletingScopes.delete(scope) }
      } else if (op === 'account-delete-begin') {
        if (this.accountDeletionScopes.has(scope)) throw fail('recording_scope_deleting')
        this.accountDeletionScopes.add(scope)
        this.accountDeletionInProgress.add(scope)
        try {
          await this.drainScope(scope, { failureCode: 'account_deleted', suspend: true })
          await this.waitForScopeOperations(scope)
          await assertAuthorization()
          value = await this.store.deleteAll({ scope, deleteKey: true })
          await assertAuthorization()
        } catch (error) {
          this.accountDeletionScopes.delete(scope)
          this.resumeScope(scope)
          throw error
        } finally { this.accountDeletionInProgress.delete(scope) }
      } else if (op === 'account-delete-cancel') {
        if (this.accountDeletionInProgress.has(scope)) throw fail('recording_scope_deleting')
        const cancelled = this.accountDeletionScopes.delete(scope)
        if (cancelled) this.resumeScope(scope)
        value = { cancelled }
      } else {
        throw fail('unsupported_operation')
      }
      return { ok: true, value }
    } catch (error) {
      return { ok: false, code: error?.code || 'recording_operation_failed' }
    } finally { releaseScopeOperation?.() }
  }

  assertActive(scope, id) {
    if (!this.active || this.active.scope !== scope || this.active.id !== id
      || this.active.frame !== this.trustedWindow?.webContents?.mainFrame) throw fail('recording_not_active')
  }

  async handleDisplayMediaRequest(request, callback) {
    const reject = () => { try { callback(null) } catch {} }
    const prepared = this.prepared
    if (this.captureDisabled || this.platform !== 'win32' || this.active || this.starting || !request?.videoRequested || !request?.audioRequested
      || !this.isTrustedFrame(request.frame) || !prepared || prepared.consent !== true || prepared.frame !== request.frame
      || prepared.expiresAt < this.now() || this.drainingScopes.has(prepared?.scope)
      || this.suspendedScopes.has(prepared?.scope)
      || (prepared?.authorization?.isCurrent && !await prepared.authorization.isCurrent())) {
      reject()
      return
    }
    const sequence = this.prepareSequence
    this.prepared = null
    this.granted = null
    this.grantingScope = prepared.scope
    this.grantingSequence = sequence
    try {
      // Re-enumerate immediately before granting capture so a stale window id
      // cannot silently switch the requested source.
      const sources = await this.enumerateSources()
      if (sequence !== this.prepareSequence || this.drainingScopes.has(prepared.scope)
        || this.suspendedScopes.has(prepared.scope)
        || (prepared.authorization?.isCurrent && !await prepared.authorization.isCurrent())) { reject(); return }
      const source = sources.find(item => item.id === prepared.sourceId)
      if (!source) { reject(); return }
      this.granted = {
        scope: prepared.scope,
        runId: prepared.runId,
        sourceId: prepared.sourceId,
        sourceName: prepared.sourceName || safeText(source.name, 160),
        sourceType: prepared.sourceType,
        consent: true,
        consentStatementVersion: prepared.consentStatementVersion,
        authorization: prepared.authorization,
        frame: request.frame,
        expiresAt: this.now() + CAPTURE_GRANT_TTL_MS,
      }
      callback({ video: source, audio: 'loopback' })
    } catch {
      this.granted = null
      reject()
    } finally {
      if (this.grantingSequence === sequence) {
        this.grantingScope = null
        this.grantingSequence = null
      }
    }
  }

  async close() {
    this.prepareSequence += 1
    this.preparingScope = null
    this.grantingScope = null
    this.grantingSequence = null
    this.prepared = null
    this.granted = null
    const scopes = new Set([
      this.active?.scope,
      this.startingScope,
      ...[...this.exportOperations.values()].flatMap(operations => [...operations].map(operation => operation.scope)),
    ].filter(Boolean))
    for (const scope of scopes) {
      try { await this.drainScope(scope, { failureCode: 'app_closed', suspend: true }) } catch {}
    }
  }
}

module.exports = { RecordingController, PREPARE_TTL_MS }
