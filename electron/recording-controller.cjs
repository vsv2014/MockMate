const validateScope = value => {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9._-]{1,160}$/.test(value)) {
    throw Object.assign(new Error('invalid_scope'), { code: 'invalid_scope' })
  }
  return value
}

const fail = code => Object.assign(new Error(code), { code })
const PREPARE_TTL_MS = 120_000
const CAPTURE_GRANT_TTL_MS = 10 * 60_000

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
    now = Date.now,
  } = {}) {
    this.platform = platform
    this.store = store
    this.getMainWindow = getMainWindow || (() => null)
    this.enumerateSources = enumerateSources || (async () => [])
    this.issuePlaybackUrl = issuePlaybackUrl || (async () => { throw fail('recording_playback_unavailable') })
    this.exportRecording = exportRecording || (async () => { throw fail('recording_export_unavailable') })
    this.mp4ExportSupported = mp4ExportSupported === true
    this.now = now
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
    if (this.platform !== 'win32') throw fail('recording_windows_p0_only')
  }

  async ensureStoreReady() {
    if (typeof this.store?.initialize === 'function') await this.store.initialize()
  }

  async handle(event, payload = {}) {
    if (!this.isTrustedEvent(event)) return { ok: false, code: 'untrusted_sender' }
    const op = payload?.op
    const scope = payload?.scope
    try {
      validateScope(scope)
      let value
      if (op === 'status') {
        let security = { available: true, code: null }
        if (typeof this.store?.securityStatus === 'function') security = await this.store.securityStatus()
        else if (typeof this.store?.initialize === 'function') {
          try { await this.store.initialize() } catch (error) { security = { available: false, code: error?.code || 'recording_secure_storage_unavailable' } }
        }
        const platformSupported = this.platform === 'win32'
        value = {
          supported: platformSupported && security.available === true,
          platform: this.platform,
          video: platformSupported && security.available === true,
          microphone: platformSupported && security.available === true,
          systemAudio: platformSupported && security.available === true,
          mp4Export: platformSupported && security.available === true && this.mp4ExportSupported,
          encryptionAtRest: security.available === true,
          securityCode: security.code || null,
          retentionDays: 30,
          reason: !platformSupported ? 'Windows is the first supported recorder target.' : security.code || null,
        }
      } else if (op === 'list-sources') {
        this.ensureSupported()
        await this.ensureStoreReady()
        const sources = await this.enumerateSources()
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
          if (sequence !== this.prepareSequence) throw fail('recording_prepare_superseded')
          const sources = await this.enumerateSources()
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
            frame: this.trustedWindow.webContents.mainFrame,
            expiresAt: this.now() + PREPARE_TTL_MS,
          }
          this.granted = null
          value = { prepared: true }
        } finally {
          if (this.prepareSequence === sequence) this.preparingScope = null
        }
      } else if (op === 'cancel-prepare') {
        this.prepareSequence += 1
        this.preparingScope = null
        this.grantingScope = null
        this.grantingSequence = null
        this.prepared = null
        this.granted = null
        value = { cancelled: true }
      } else if (op === 'start') {
        this.ensureSupported()
        const grant = this.granted
        if (!grant || grant.consent !== true || payload.consent !== true
          || grant.consentStatementVersion !== 1 || payload.consentStatementVersion !== 1
          || grant.expiresAt < this.now()
          || grant.frame !== this.trustedWindow.webContents.mainFrame
          || grant.scope !== scope || grant.runId !== payload.runId || grant.sourceId !== payload.sourceId) {
          throw fail('recording_capture_not_authorized')
        }
        if (this.active || this.starting) throw fail('recording_already_active')
        const width = payload.quality === '1080p' ? 1920 : 1280
        const height = payload.quality === '1080p' ? 1080 : 720
        this.starting = true
        this.startingScope = scope
        this.granted = null
        this.startingPromise = this.store.start({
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
        })
        try {
          const summary = await this.startingPromise
          this.active = { id: summary.id, scope, runId: grant.runId, frame: grant.frame }
          this.trustedWindow?.webContents?.setBackgroundThrottling?.(false)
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
      } else if (op === 'stop') {
        this.ensureSupported()
        this.assertActive(scope, payload.id)
        try {
          value = await this.store.stop({ scope, id: payload.id, failureCode: payload.failureCode || null })
          this.active = null
        } finally {
          // Capture has stopped in the renderer before this IPC. Restore normal
          // scheduling even when final manifest publication must be retried.
          this.trustedWindow?.webContents?.setBackgroundThrottling?.(true)
        }
      } else if (op === 'list') {
        value = await this.store.list(scope)
      } else if (op === 'playback-url') {
        const media = await this.store.sourceFile({ scope, id: payload.id })
        if (media.status === 'recording') throw fail('recording_active')
        value = { url: await this.issuePlaybackUrl({ scope, id: media.id }) }
      } else if (op === 'export-mp4') {
        const media = await this.store.sourceFile({ scope, id: payload.id })
        if (media.status === 'recording') throw fail('recording_active')
        value = await this.exportRecording({ scope, id: media.id, media })
      } else if (op === 'delete') {
        value = await this.store.delete({ scope, id: payload.id })
      } else if (op === 'delete-all') {
        if ((this.active && this.active.scope === scope)
          || (this.starting && this.startingScope === scope)) throw fail('recording_active')
        if (this.preparingScope === scope || this.grantingScope === scope
          || this.prepared?.scope === scope || this.granted?.scope === scope) {
          this.prepareSequence += 1
          this.preparingScope = null
          this.grantingScope = null
          this.grantingSequence = null
          this.prepared = null
          this.granted = null
        }
        value = await this.store.deleteAll({ scope })
      } else {
        throw fail('unsupported_operation')
      }
      return { ok: true, value }
    } catch (error) {
      return { ok: false, code: error?.code || 'recording_operation_failed' }
    }
  }

  assertActive(scope, id) {
    if (!this.active || this.active.scope !== scope || this.active.id !== id
      || this.active.frame !== this.trustedWindow?.webContents?.mainFrame) throw fail('recording_not_active')
  }

  async handleDisplayMediaRequest(request, callback) {
    const reject = () => { try { callback(null) } catch {} }
    const prepared = this.prepared
    if (this.platform !== 'win32' || this.active || this.starting || !request?.videoRequested || !request?.audioRequested
      || !this.isTrustedFrame(request.frame) || !prepared || prepared.consent !== true || prepared.frame !== request.frame
      || prepared.expiresAt < this.now()) {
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
      if (sequence !== this.prepareSequence) { reject(); return }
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
    const starting = this.startingPromise
    if (starting) { try { await starting } catch {} }
    if (this.active) {
      const active = this.active
      this.active = null
      this.trustedWindow?.webContents?.setBackgroundThrottling?.(true)
      try { await this.store.stop({ scope: active.scope, id: active.id, failureCode: 'app_closed' }) } catch {}
    }
  }
}

module.exports = { RecordingController, PREPARE_TTL_MS }
