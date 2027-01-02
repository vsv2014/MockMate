// Electron main — overlay window with setContentProtection(true):
//   Windows → WDA_EXCLUDEFROMCAPTURE,  macOS → NSWindowSharingNone
//   (Linux has no equivalent — overlay IS visible in screen share there.)
const { app, BrowserWindow, ipcMain, screen, desktopCapturer, globalShortcut, Notification, shell, dialog, safeStorage, powerMonitor, utilityProcess, session, protocol } = require('electron')
const path = require('path')
const { pathToFileURL } = require('url')
const fs = require('fs')
const { RecordingStore, RETENTION_SWEEP_INTERVAL_MS } = require('./recording-store.cjs')
const { RecordingController } = require('./recording-controller.cjs')
const { exportRecordingToMp4, probeFfmpegEncoders } = require('./recording-export.cjs')
const { createRecordingProtocolHandler } = require('./recording-protocol.cjs')
const { createRecordingAuthorizer, validIdentity } = require('./recording-authorization.cjs')
const crypto = require('crypto')
const jwt = require('jsonwebtoken')
const { createConnectorGateway } = require('./connector-gateway.cjs')
const { createComposioBackendAdapter } = require('./composio-adapter.cjs')
const { createConnectorOwnerResolver } = require('./connector-owner.cjs')
const { fork } = require('child_process')
const { createSessionStoreBridge } = require('./session-store-bridge.cjs')
const { DiagnosticStore } = require('./diagnostics.cjs')
const {
  prepareWindowMode, pillDragBounds, normalizeOverlaySize, fitOverlayBounds,
  DEFAULT_OVERLAY_SIZE, MIN_OVERLAY_WIDTH, MIN_OVERLAY_HEIGHT, PILL_SIZE,
} = require('./window-mode.cjs')
const { attachRequiredServiceLifecycle, waitForOptionalServiceReady, stopServiceAndWait, classifyRendererLoadFailure } = require('./service-lifecycle.cjs')
const { ensurePortFree, makeOwnedLoopbackProbe } = require('./local-service-probe.cjs')
const { credentialEncryptionAvailable, requireCredentialEncryption } = require('./credential-storage.cjs')

// Crash/error reporting — inert unless SENTRY_DSN is set. beforeSend strips request bodies
// so a candidate's resume/transcript never leaves the device via Sentry (privacy-first).
try {
  const Sentry = require('@sentry/electron/main')
  if (process.env.SENTRY_DSN) Sentry.init({ dsn: process.env.SENTRY_DSN, sendDefaultPii: false, beforeSend(e) { if (e.request) delete e.request.data; return e } })
} catch {}

const isProd = app.isPackaged
// Personal Preview uses a distinct install identity and never contacts the
// signed production update feed. Injected only into CI's packaged preview.
let isUnsignedPersonalPreview = false
let recordingCaptureDisabled = false
try {
  const packagedConfig = require('../package.json')
  isUnsignedPersonalPreview = isProd && packagedConfig.personalPreviewBuild === true
  recordingCaptureDisabled = packagedConfig.recordingCaptureDisabled === true
} catch {}
const DEV_URL = 'http://localhost:5174'
const PROD_URL = 'http://localhost:3002'

let trayRef = null
let quitDrainStarted = false
let mainWindow, setupWindow, apiServer, backendServer
let diagnostics = null
let sessionStoreBridge = null
let recordingStore = null
let recordingController = null
let recordingFfmpegPath = null
let recordingMp4ExportSupported = false
let recordingProtocolRegistered = false
let recordingRetentionTimer = null
let recordingAuthRevision = 0
let currentRecordingScope = null
let recordingAuthorizer = null
let recordingAuthTransition = null
let recordingAuthMutation = Promise.resolve()
const recordingPlaybackCapabilities = new Map()
const RECORDING_PLAYBACK_CAPABILITY_TTL_MS = 60 * 60 * 1000

// The media URL is an opaque, short-lived capability served only through the
// trusted app scheme. Renderer code never receives a userData file path.
try {
  protocol.registerSchemesAsPrivileged([{
    scheme: 'mockmate-recording',
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true },
  }])
} catch (error) {
  console.warn('[recording] custom media scheme registration failed:', error?.message || error)
}
function diag(component, event, fields = {}, level = 'info') {
  try { diagnostics?.event(component, event, fields, level) } catch {}
}
let clickThroughRecoveryRegistered = false
let clickThroughForcedOff = true
function registerGlobalShortcut(accelerator, callback) {
  try {
    const registered = globalShortcut.register(accelerator, callback)
    if (!registered) diag('shortcuts', 'registration_failed', { accelerator }, 'warn')
    return !!registered
  } catch (e) {
    diag('shortcuts', 'registration_failed', { accelerator, error: e?.message || 'unknown' }, 'warn')
    return false
  }
}
// Pin default ON — Live overlay stays when switching to Zoom; unpin → collapse to pill on blur.
let pinnedState = true
// Ignore blur-hide/collapse during screenshot, mode switches, and brief focus handoffs.
let suppressBlurUntil = 0
function suppressBlurHide(ms = 1200) { suppressBlurUntil = Date.now() + ms }
let lastWindowMode = null
// Keep the normal overlay preference independent of camera mode and temporary display constraints.
let lastOverlaySize = DEFAULT_OVERLAY_SIZE
// PR #45 review fix: Alt+T/R/Up/Down are registered ONLY while the window is in
// overlay/teleprompter mode (syncOverlayShortcuts). A permanently registered
// globalShortcut makes the OS reserve the accelerator for MockMate even when the
// callback no-ops — that would hijack those keys from other applications.
const overlayShortcutsRegistered = new Set()
let syncOverlayShortcuts = () => {}
// F7 display memory: last display the user explicitly captured / selected via the
// display picker, so F7 re-captures the interview screen instead of MockMate's monitor.
let lastChosenDisplayId = null
let copilotWindow = null

function isOwnWindowFocused() {
  try {
    const focused = BrowserWindow.getFocusedWindow()
    if (!focused || focused.isDestroyed()) return false
    if (mainWindow && focused.id === mainWindow.id) return true
    if (setupWindow && !setupWindow.isDestroyed() && focused.id === setupWindow.id) return true
    if (copilotWindow && !copilotWindow.isDestroyed() && focused.id === copilotWindow.id) return true
    return false
  } catch { return false }
}

// IPC is exposed by the preload to every window that uses it. Authorize the
// actual owning window and main frame, not just a renderer-controlled payload.
// The setup window is a separate, static first-run surface and is opted into only
// for the key lifecycle channels below.
function isTrustedAppSender(event, { allowSetup = false } = {}) {
  if (!event?.sender || !event?.senderFrame) return false
  try {
    const contents = event.sender
    if (typeof contents.isDestroyed === 'function' && contents.isDestroyed()) return false
    if (typeof event.senderFrame.isDestroyed === 'function' && event.senderFrame.isDestroyed()) return false
    if (event.senderFrame !== contents.mainFrame) return false
    const frameUrl = new URL(event.senderFrame.url)
    if (mainWindow && !mainWindow.isDestroyed() && contents === mainWindow.webContents) {
      return frameUrl.origin === (isProd ? PROD_URL : DEV_URL)
    }
    if (allowSetup && setupWindow && !setupWindow.isDestroyed() && contents === setupWindow.webContents) {
      const setupUrl = pathToFileURL(path.join(app.getAppPath(), 'setup.html')).href
      return frameUrl.href === setupUrl
    }
    return false
  } catch { return false }
}

function activeDisplayWorkArea(win = mainWindow, bounds) {
  try {
    if (win && !win.isDestroyed()) {
      const match = screen.getDisplayMatching(bounds || win.getBounds())
      if (match?.workArea) return match.workArea
    }
  } catch {}
  const primary = screen.getPrimaryDisplay()
  return primary?.workArea || { x: 0, y: 0, width: primary?.workAreaSize?.width || 1280, height: primary?.workAreaSize?.height || 720 }
}

function applyNormalOverlayGeometry(position = mainWindow.getBounds()) {
  const area = activeDisplayWorkArea(mainWindow, position)
  const bounds = fitOverlayBounds(position, lastOverlaySize, area)
  prepareWindowMode(mainWindow, 'overlay')
  mainWindow.setBounds(bounds)
  const { width, height } = mainWindow.getBounds()
  diag('window', 'overlay_restored', { requested: { width: bounds.width, height: bounds.height }, observed: { width, height } })
  return { width, height }
}

function exitTeleprompter(position) {
  if (!mainWindow || mainWindow.isDestroyed() || lastWindowMode !== 'teleprompter') return
  try {
    suppressBlurHide(900)
    const size = applyNormalOverlayGeometry(position)
    lastWindowMode = 'overlay'
    syncOverlayShortcuts()
    mainWindow.webContents.send('overlay-command', { type: 'teleprompter', active: false, ...size })
  } catch {}
}

function applyPillGeometry() {
  if (!mainWindow || mainWindow.isDestroyed()) return
  const area = activeDisplayWorkArea(mainWindow)
  const s = PILL_SIZE
  prepareWindowMode(mainWindow, 'pill')
  try { mainWindow.setIgnoreMouseEvents(false) } catch {}
  // ONE atomic setBounds: setSize + setPosition are two independent passes, and on
  // Windows each pass re-applies the (possibly phantom) constraints, which is how a
  // 72×72 badge could come back larger than requested.
  const x = Math.max(area.x, area.x + area.width - s - 16)
  const y = area.y + 16
  mainWindow.setBounds({ x, y, width: s, height: s })
  try {
    const { width, height } = mainWindow.getBounds()
    if (width !== s || height !== s) diag('window', 'pill_geometry_phantom', { requested: s, observed: { width, height } }, 'warn')
  } catch {}
  if (!mainWindow.isVisible()) {
    try { mainWindow.showInactive() } catch { mainWindow.show() }
  }
  try { mainWindow.setAlwaysOnTop(true, pinnedState ? 'screen-saver' : 'floating') } catch {
    try { mainWindow.setAlwaysOnTop(true) } catch {}
  }
  lastWindowMode = 'pill'
  syncOverlayShortcuts()
}

function applyTeleprompterGeometry() {
  if (!mainWindow || mainWindow.isDestroyed()) return
  prepareWindowMode(mainWindow, 'teleprompter')
  const area = activeDisplayWorkArea(mainWindow)
  const w = Math.min(760, Math.max(360, area.width - 40))
  const h = Math.min(240, Math.max(180, area.height - 40))
  const x = area.x + Math.max(0, Math.round((area.width - w) / 2))
  const y = area.y + 8
  mainWindow.setBounds({ x, y, width: w, height: h })
  try { mainWindow.setAlwaysOnTop(true, 'screen-saver') } catch {}
  lastWindowMode = 'teleprompter'
  syncOverlayShortcuts()
  try { mainWindow.webContents.send('overlay-command', { type: 'teleprompter', active: true, width: w, height: h }) } catch {}
}

// Auth/SaaS backend. Base URL is env-configurable so we can point the app at a
// hosted backend later with no code change; default is the local fork.
const BACKEND_PORT = process.env.MOCKMATE_BACKEND_PORT || '4000'
let BUILT_MANAGED_API_BASE = ''
try { BUILT_MANAGED_API_BASE = String(require('../package.json').managedApiBase || '').trim() } catch {}
const API_BASE = process.env.MOCKMATE_API_BASE || BUILT_MANAGED_API_BASE || `http://localhost:${BACKEND_PORT}`

// Assets ship via extraFiles — next to the exe, not inside resources/app
function assetsPath(...parts) {
  return path.join(path.dirname(app.getPath('exe')), 'assets', ...parts)
}

// The window/dock icon. In a packaged build it sits beside the exe (extraFiles);
// in dev that path doesn't exist (exe is the Electron binary), so the icon shows
// blank — fall back to the repo's assets/icon.png there.
function iconPath() {
  const shipped = assetsPath('icon.png')
  if (fs.existsSync(shipped)) return shipped
  return path.join(app.getAppPath(), 'assets', 'icon.png')
}

// Load .env from every place it might live, in PRIORITY order. dotenv does NOT
// override an already-set key, so the first file that defines a key wins:
//   1. userData/.env  — keys a user typed into the in-app setup (their override)
//   2. exe-dir/.env   — shipped beside the packaged binary (prod), if present
//   3. appPath/.env   — the BUNDLED .env (dev: project root; prod: resources/app)
// Public installers never ship provider secrets. A user
// who enters their OWN key (1) overrides ours because userData is read first.
// Both dev and prod read the same bundled file, so hasApiKeys() in the main
// process now matches what the server actually sees (that mismatch was the whole
// dev/prod confusion + the "still says no keys" bug).
// BYOK keys: prefer encrypted userData/.env.enc (safeStorage). Plaintext userData/.env
// is migrated on first read when encryption is available, then deleted.
function userEnvPaths() {
  const dir = app.getPath('userData')
  return { enc: path.join(dir, '.env.enc'), plain: path.join(dir, '.env') }
}
function parseEnvText(txt) {
  return Object.fromEntries((txt || '').split('\n')
    .map(l => l.trim()).filter(l => l && !l.startsWith('#') && l.includes('='))
    .map(l => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim()] }))
}
function applyEnvMap(map, { override = false } = {}) {
  for (const [k, v] of Object.entries(map || {})) {
    if (!k) continue
    if (!override && process.env[k] !== undefined) continue
    process.env[k] = v
  }
}
function writeEncryptedEnvFile(filename, txt) {
  const temporary = `${filename}.tmp-${process.pid}-${crypto.randomBytes(8).toString('hex')}`
  try {
    fs.writeFileSync(temporary, safeStorage.encryptString(String(txt || '')), { mode: 0o600 })
    // The bootstrap's .env.enc writer normally maintains this last-known-good
    // copy. This helper writes through a random temporary name, so preserve the
    // backup explicitly before replacing the current encrypted file.
    if (fs.existsSync(filename)) {
      try { fs.copyFileSync(filename, `${filename}.bak`) } catch {}
    }
    fs.renameSync(temporary, filename)
  } catch (error) {
    try { fs.rmSync(temporary, { force: true }) } catch {}
    throw error
  }
}
function readUserEnvText() {
  const { enc, plain } = userEnvPaths()
  if (fs.existsSync(enc)) {
    if (!credentialEncryptionAvailable(safeStorage)) {
      throw new Error('OS credential encryption is unavailable; encrypted BYOK keys cannot be read')
    }
    try { return safeStorage.decryptString(fs.readFileSync(enc)) }
    catch { throw new Error('Could not decrypt BYOK keys; existing credentials were not overwritten') }
  }
  if (fs.existsSync(plain)) {
    if (!credentialEncryptionAvailable(safeStorage)) {
      // Do not turn a legacy plaintext file into an undocumented fallback.
      console.warn('[MockMate] plaintext userData/.env was not loaded because OS credential encryption is unavailable')
      return ''
    }
    const txt = fs.readFileSync(plain, 'utf8')
    if (txt) {
      try {
        // The encrypted file must be durable before the legacy copy is removed.
        writeEncryptedEnvFile(enc, txt)
        fs.rmSync(plain, { force: true })
        console.log('[MockMate] migrated BYOK keys to encrypted userData/.env.enc')
      } catch {
        throw new Error('Could not migrate plaintext BYOK keys to encrypted storage; the plaintext file was not loaded')
      }
    }
    return txt
  }
  return ''
}
function writeUserEnvText(txt) {
  const { enc, plain } = userEnvPaths()
  requireCredentialEncryption(safeStorage)
  fs.mkdirSync(path.dirname(plain), { recursive: true })
  writeEncryptedEnvFile(enc, String(txt || ''))
  try { fs.rmSync(plain, { force: true }) } catch {
    throw new Error('Encrypted BYOK keys were saved, but the legacy plaintext file could not be removed. Remove userData/.env through device settings before continuing.')
  }
  return { encrypted: true }
}
function loadEnv() {
  // Priority: user BYOK (override) → optional developer-side exe-dir/app .env (fill gaps only).
  // Public release packaging excludes .env. A damaged or inaccessible user
  // credential file must not prevent the rest of the app from starting.
  let userTxt = ''
  try { userTxt = readUserEnvText() } catch (error) {
    console.warn('[MockMate] user credential file unavailable:', error.message)
  }
  if (userTxt) applyEnvMap(parseEnvText(userTxt), { override: true })
  for (const envPath of [
    path.join(path.dirname(app.getPath('exe')), '.env'),
    path.join(app.getAppPath(), '.env'),
  ]) {
    if (fs.existsSync(envPath)) require('dotenv').config({ path: envPath, quiet: true })
  }
}

function hasApiKeys() {
  return !!(process.env.GROQ_API_KEY || process.env.OPENAI_API_KEY || process.env.GEMINI_API_KEY
    || process.env.ANTHROPIC_API_KEY || process.env.CEREBRAS_API_KEY || process.env.OPENROUTER_API_KEY
    || process.env.LLM_API_KEY)
}

// Packaged services use Electron's utility process rather than respawning MockMate.exe with
// child_process.fork(). Development keeps Node fork so local tooling remains unchanged. This
// removes one Windows child-launch failure path; port conflicts, damaged installs, blocked helpers,
// and other startup failures still need the explicit readiness/error handling below.
function startLocalService(modulePath, env, serviceName, developmentCwd) {
  let service
  if (isProd) {
    if (typeof utilityProcess?.fork !== 'function') {
      throw new Error('This Electron build cannot start MockMate local services safely. Please reinstall the latest build.')
    }
    const runtimeCwd = path.join(app.getPath('userData'), 'runtime')
    fs.mkdirSync(runtimeCwd, { recursive: true })
    service = utilityProcess.fork(modulePath, [], {
      env,
      cwd: runtimeCwd,
      stdio: 'pipe',
      serviceName,
    })
    service._mockMateUtilityProcess = true
  } else {
    service = fork(modulePath, [], { env, cwd: developmentCwd, stdio: 'pipe' })
  }

  // UtilityProcess.kill() takes no signal; normalize calls from shutdown/key-reload paths.
  const originalKill = service.kill.bind(service)
  service.kill = function stopLocalService(signal) {
    service._mockMateIntentionalStop = true
    return service._mockMateUtilityProcess ? originalKill() : originalKill(signal)
  }
  return service
}

function startApiServer(onReady, { recoverable = false } = {}) {
  const closing = { ok: false, error: 'MockMate is closing.' }
  if (quitDrainStarted) return Promise.resolve(closing)
  const serverEntry = path.join(app.getAppPath(), 'server-entry.cjs')
  diag('api', 'service_starting', { mode: isProd ? 'utility_process' : 'child_process' })
  const fail = (error, event, ready = false) => {
    if (quitDrainStarted) return closing
    const message = error?.message || 'The local API service could not start.'
    diag('api', event, { code: error?.code || null, message }, 'error')
    console.error('[API] service failed:', message)
    if (!recoverable || ready) {
      dialog.showErrorBox('MockMate could not start', `${message}\n\nClose MockMate completely and reopen it. If this repeats, reinstall the latest build; your locally saved API keys and history are preserved.`)
      app.quit()
    }
    return { ok: false, error: message }
  }
  // Refuse to start if :3002 is occupied; never kill an unknown port owner.
  return ensurePortFree(3002, 'API').then(() => {
    // The port probe is async; do not spawn a child after app shutdown has begun.
    if (quitDrainStarted) return closing
    const service = startLocalService(
      serverEntry,
      { ...process.env, PORT: '3002', NODE_ENV: 'production' },
      'MockMate Local UI and AI',
      app.getAppPath(),
    )
    apiServer = service
    diag('api', 'service_started', { mode: service._mockMateUtilityProcess ? 'utility_process' : 'child_process', pid: service.pid || null })
    service.stdout?.on('data', d => console.log('[API]', d.toString().trim()))
    service.stderr?.on('data', d => console.error('[API]', d.toString().trim()))

    return new Promise(resolve => {
      let ready = false
      const lifecycle = attachRequiredServiceLifecycle(service, {
        timeoutMs: 45_000,
        timeoutMessage: 'The local UI service did not become ready within 45 seconds. Check the local startup diagnostics and Windows Security protection history.',
        probeReady: makeOwnedLoopbackProbe(service, { port: 3002, service: 'mockmate-local-ui' }),
        exitBeforeReadyMessage: code => `The local UI service exited before startup completed (${code ?? 'unknown'}).`,
        exitAfterReadyMessage: code => `The local UI service stopped unexpectedly (${code ?? 'unknown'}). MockMate will close so it can restart cleanly.`,
        serverErrorMessage: msg => msg.code === 'EADDRINUSE'
          ? 'Port 3002 is already in use — another MockMate may still be running. Quit it (or reboot) and reopen MockMate.'
          : `The local server failed to start: ${msg.message || msg.code || 'unknown error'}`,
        onReady: message => {
          ready = true
          diag('api', 'service_ready', { port: message?.port || 3002, readinessSource: message?.source || 'ipc' })
          onReady?.()
          resolve({ ok: true })
        },
        onDiagnostic: row => diagnostics?.ingest(row),
        onFatal: error => resolve(fail(error, 'service_failed', ready)),
      })
      service.once('exit', () => {
        if (service._mockMateIntentionalStop && !lifecycle.hasFailed()) resolve(closing)
      })
    })
  }).catch(error => fail(error, 'service_start_failed'))
}

// Persistent per-install JWT secret, handed to the local account service so tokens stay
// valid across app restarts. bootstrap.cjs owns creation: it writes and verifies this file
// before this module's app.whenReady callback starts the backend, and quits the app if
// persistence fails. Read-only here — never regenerate on failure, because a silently
// ephemeral secret would invalidate every user session on the next launch. A read failure
// throws into startBackend()'s catch (diag event + "account service unavailable" dialog).
function getJwtSecret() {
  const f = path.join(app.getPath('userData'), '.jwt-secret')
  const secret = fs.readFileSync(f, 'utf8').trim()
  if (secret.length < 64) throw new Error('local sign-in secret file is invalid; reinstall or check disk permissions')
  return secret
}

// Start the local account/auth backend (Express). File-backed by default (offline-safe, no
// MongoDB needed); set MONGO_URI to switch to Mongo. Data lives in userData.
function startBackend() {
  if (quitDrainStarted) return Promise.resolve({ type: 'stopped' })
  const entry = path.join(app.getAppPath(), 'backend', 'server-entry.cjs')
  if (!fs.existsSync(entry)) return Promise.reject(new Error(`backend entry not found: ${entry}`))
  const port = Number(BACKEND_PORT) || 4000
  diag('backend', 'service_starting', { mode: isProd ? 'utility_process' : 'child_process', port })
  return ensurePortFree(port, 'backend').then(() => {
    // The port probe is async; do not spawn a child after app shutdown has begun.
    if (quitDrainStarted) return { type: 'stopped' }
    const service = startLocalService(
      entry,
      {
        ...process.env,
        PORT: BACKEND_PORT,
        JWT_SECRET: getJwtSecret(),
        JWT_EXPIRES: process.env.JWT_EXPIRES || '7d',
        MOCKMATE_DATA_DIR: app.getPath('userData'),   // file store lives beside the user's keys
        NODE_ENV: 'production',
      },
      'MockMate Local Account Service',
      path.join(app.getAppPath(), 'backend'),
    )
    backendServer = service
    diag('backend', 'service_started', { mode: service._mockMateUtilityProcess ? 'utility_process' : 'child_process', port, pid: service.pid || null })
    service.stdout?.on('data', d => console.log('[backend]', d.toString().trim()))
    service.stderr?.on('data', d => console.error('[backend]', d.toString().trim()))
    service.on('exit', code => {
      if (service._mockMateIntentionalStop) return
      diag('backend', 'service_exited', { code: code ?? null }, 'warn')
      if (code) console.error('[backend] exited with code', code)
    })
    return waitForOptionalServiceReady(service, {
      timeoutMs: 35_000,
      timeoutMessage: `Local account service did not become ready on port ${port} within 35 seconds. Check local startup diagnostics and Windows Security protection history.`,
      probeReady: makeOwnedLoopbackProbe(service, { port, service: 'mockmate-backend' }),
      serverErrorMessage: msg => msg.message || msg.code || 'Local account service startup failed.',
    }).then(result => {
      if (result?.type === 'ready') diag('backend', 'service_ready', { port: result.port || port, readinessSource: result?.source || 'ipc' })
      return result
    })
  })
}

function createSetupWindow() {
  // When the overlay is already up (user clicked "Add / manage API keys"), open
  // the key window as a MODAL CHILD of it — one taskbar entry, not two apps.
  const asChild = !!(mainWindow && !mainWindow.isDestroyed())
  setupWindow = new BrowserWindow({
    width: 760, height: 700, minWidth: 320, minHeight: 240, resizable: true, center: true,
    title: 'MockMate — Setup',
    icon: iconPath(),
    parent: asChild ? mainWindow : undefined,
    modal: asChild,
    skipTaskbar: asChild,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true }
  })
  setupWindow.setMenuBarVisibility(false)
  setupWindow.loadFile(path.join(app.getAppPath(), 'setup.html'))
  setupWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http')) shell.openExternal(url)
    return { action: 'deny' }
  })
  setupWindow.on('closed', () => { setupWindow = null; if (!mainWindow) app.quit() })
}

let rendererLoadFailures = 0
let rendererRetryTimer = null
function createMainWindow() {
  const { width } = screen.getPrimaryDisplay().workAreaSize
  // Linux compositors often render transparent frameless windows as fully invisible,
  // and Linux has no screen-protection benefit from transparency anyway — so use an
  // opaque, framed window there. Windows/macOS keep the transparent floating overlay.
  const isLinux = process.platform === 'linux'
  mainWindow = new BrowserWindow({
    // Launch at app (dashboard) size, centered; the renderer switches to the compact
    // overlay via set-window-mode when entering Live/Solo.
    width: Math.min(1200, width - 80), height: 760, center: true,
    minWidth: 280, minHeight: 180,
    alwaysOnTop: true,
    frame: isLinux,                                   // Linux: normal window chrome so it's visible + movable
    transparent: !isLinux,                            // transparent overlay only on Win/macOS
    roundedCorners: false,                            // preserve the existing frameless overlay on Electron 43+
    backgroundColor: isLinux ? '#08090e' : '#00000000',
    // Windows transparency must not acquire a native resize frame. Custom handles
    // still resize through the bounded window-resize IPC handler.
    resizable: true, thickFrame: false, skipTaskbar: !isLinux,
    icon: iconPath(),
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true }
  })
  // Privacy-first startup: protect immediately so there is no brief capturable
  // frame before React mounts. The user can explicitly turn Stealth off to
  // test/demo the overlay.
  mainWindow.setContentProtection(process.platform !== 'linux')
  // Default pinned (matches renderer mm-pinned default) so Live stays when switching to Zoom.
  pinnedState = true
  try {
    mainWindow.setAlwaysOnTop(true, 'screen-saver')
    mainWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  } catch {}

  // Pin policy:
  // - pinned: stay above Zoom (reassert always-on-top; do NOT showInactive every blur — avoids flicker)
  // - unpinned: collapse to on-screen pill (never vanish); ignore child windows / screenshots / mode switches
  mainWindow.on('blur', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return
    setTimeout(() => {
      if (!mainWindow || mainWindow.isDestroyed()) return
      if (Date.now() < suppressBlurUntil) return
      if (mainWindow.isFocused()) return
      if (isOwnWindowFocused()) return

      if (pinnedState) {
        try { mainWindow.setAlwaysOnTop(true, 'screen-saver') } catch {}
        return
      }

      // Already a pill — leave the icon on screen.
      if (lastWindowMode === 'pill') return

      // Always collapse to on-screen pill (dashboard + Live) — never vanish to tray.
      try { mainWindow.webContents.send('blur-collapse') } catch {}
      suppressBlurHide(600)
      applyPillGeometry()
    }, 60)
  })

  // External links (e.g. "get a free API key" in Settings) must open in the user's real browser,
  // never inside the app window. Handle both target=_blank/window.open and plain <a href> clicks.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })
  mainWindow.webContents.on('will-navigate', (e, url) => {
    // Allow the app's own SPA origin (dev Vite server / bundled server / file://); send anything
    // external out to the browser instead of navigating away from the app.
    const current = mainWindow.webContents.getURL()
    const sameOrigin = (() => { try { return new URL(url).origin === new URL(current).origin } catch { return false } })()
    if (/^https?:\/\//.test(url) && !sameOrigin) { e.preventDefault(); shell.openExternal(url) }
  })

  const captureOwnerWindow = mainWindow
  mainWindow.webContents.on('did-start-navigation', (details, _url, isInPlace, isMainFrame) => {
    if ((details.isMainFrame ?? isMainFrame) && !(details.isSameDocument ?? isInPlace)) {
      clearScreenCaptureSession(captureOwnerWindow)
    }
  })
  mainWindow.webContents.on('render-process-gone', () => {
    clearScreenCaptureSession(captureOwnerWindow)
    void recordingController?.close()
  })
  mainWindow.on('show', syncScreenCaptureShortcuts)
  mainWindow.on('hide', syncScreenCaptureShortcuts)
  mainWindow.on('minimize', syncScreenCaptureShortcuts)
  mainWindow.on('restore', syncScreenCaptureShortcuts)

  mainWindow.webContents.on('did-finish-load', () => {
    clearTimeout(rendererRetryTimer)
    rendererRetryTimer = null
    rendererLoadFailures = 0
  })
  mainWindow.webContents.on('did-fail-load', (_e, code, _description, _validatedURL, isMainFrame) => {
    const decision = classifyRendererLoadFailure(rendererLoadFailures, code, isMainFrame)
    if (decision.action === 'ignore') return
    rendererLoadFailures = decision.attempts
    clearTimeout(rendererRetryTimer)
    if (decision.action === 'fatal') {
      const message = 'The desktop UI failed to load after several retries. MockMate will close so the next launch can start cleanly.'
      diag('renderer', 'load_failed_exhausted', { code, attempts: rendererLoadFailures }, 'error')
      dialog.showErrorBox('MockMate could not load', message)
      app.quit()
      return
    }
    const attempts = decision.attempts
    rendererRetryTimer = setTimeout(() => {
      rendererRetryTimer = null
      if (rendererLoadFailures === attempts && mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.loadURL(isProd ? PROD_URL : DEV_URL).catch(error => {
          diag('renderer', 'retry_navigation_failed', { attempts, message: error?.message || 'navigation failed' }, 'warn')
        })
      }
    }, decision.delayMs)
  })

  // Electron owns the local AI child in development too. Vite serves the development UI.
  const apiReady = startApiServer(() => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.loadURL(isProd ? PROD_URL : DEV_URL)
  })

  mainWindow.on('closed', () => {
    clearScreenCaptureSession(captureOwnerWindow)
    clearTimeout(rendererRetryTimer)
    rendererRetryTimer = null
    mainWindow = null
    app.quit()
  })
  return apiReady
}

function launchTrayAndShortcuts() {
  const showMain = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return
    mainWindow.show(); mainWindow.focus()
  }
  const toggleVisibility = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return
    if (mainWindow.isVisible()) mainWindow.hide()
    else showMain()
  }
  // Alt+H: ask the renderer first (Live → collapse to on-screen pill; elsewhere → hide).
  // If the window is already hidden, always restore.
  const stealthOrToggle = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return
    if (!mainWindow.isVisible()) { showMain(); return }
    try { mainWindow.webContents.send('shortcut-stealth') } catch { toggleVisibility() }
  }
  registerGlobalShortcut('Alt+H', stealthOrToggle)
  registerGlobalShortcut('CommandOrControl+Shift+H', stealthOrToggle)
  // Force-disable click-through when the overlay traps the user (region miss / stuck ignore).
  clickThroughRecoveryRegistered = registerGlobalShortcut('Alt+C', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return
    clickThroughForcedOff = true
    try { mainWindow.setIgnoreMouseEvents(false) } catch {}
    try { mainWindow.webContents.send('shortcut-clickthrough-off') } catch {}
  })

  const { Tray, Menu, nativeImage } = require('electron')
  const trayIcon = (() => { try { return nativeImage.createFromPath(iconPath()) } catch { return nativeImage.createEmpty() } })()
  try {
    trayRef?.destroy?.()
    trayRef = new Tray(trayIcon)
    const tray = trayRef
    tray.setToolTip('MockMate — Click to show/hide')
    tray.on('click', toggleVisibility)
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'Show MockMate', click: showMain },
      { label: 'Quit', click: () => app.quit() }
    ]))
    if (Notification.isSupported()) {
      new Notification({
        title: 'MockMate is running',
        body: '— / Alt+H collapses to a pill icon (click to restore). Tray icon always works.',
        icon: trayIcon
      }).show()
    }
  } catch {}

  // Zero-mouse overlay navigation & Top-Center Camera Anchor (Teleprompter) mode.
  // PR #45 review fix: mode-scoped registration. The shortcuts are registered when the
  // window ENTERS overlay/teleprompter mode and unregistered when it leaves, so the OS
  // never reserves Alt+T/R/Up/Down for MockMate while the dashboard is open or the user
  // is in another application. (Returning early from a permanently-registered callback
  // does NOT give the key back to the foreground app — registration lifetime is what
  // controls that.)
  syncOverlayShortcuts = () => {
    syncScreenCaptureShortcuts()
    const active = mainWindow && !mainWindow.isDestroyed() && (lastWindowMode === 'overlay' || lastWindowMode === 'teleprompter')
    const shortcuts = [
      ['Alt+T', () => {
        if (lastWindowMode === 'teleprompter') exitTeleprompter()
        else applyTeleprompterGeometry()
      }],
      ['Alt+Up', () => { try { mainWindow?.webContents?.send('overlay-command', { type: 'scroll-up' }) } catch {} }],
      ['Alt+Down', () => { try { mainWindow?.webContents?.send('overlay-command', { type: 'scroll-down' }) } catch {} }],
      ['Alt+R', () => { try { mainWindow?.webContents?.send('overlay-command', { type: 'answer-now' }) } catch {} }],
    ]
    if (active) {
      for (const [accelerator, callback] of shortcuts) {
        if (overlayShortcutsRegistered.has(accelerator)) continue
        if (registerGlobalShortcut(accelerator, callback)) overlayShortcutsRegistered.add(accelerator)
      }
    } else {
      for (const accelerator of [...overlayShortcutsRegistered]) {
        try { globalShortcut.unregister(accelerator) } catch (e) {
          diag('shortcuts', 'unregister_failed', { accelerator, error: e?.message || 'unknown' }, 'warn')
        }
        overlayShortcutsRegistered.delete(accelerator)
      }
    }
  }
  syncOverlayShortcuts()
}

const SCREEN_CAPTURE_ACCELERATORS = ['CommandOrControl+Shift+U', 'F7']
const registeredScreenCaptureShortcuts = new Set()
let screenCaptureSession = null

function isScreenCaptureSender(event) {
  if (!mainWindow || mainWindow.isDestroyed() || !event?.senderFrame) return false
  try {
    const contents = mainWindow.webContents
    return !contents.isDestroyed()
      && !(typeof event.senderFrame.isDestroyed === 'function' && event.senderFrame.isDestroyed())
      && event.sender === contents && event.senderFrame === contents.mainFrame
      && new URL(event.senderFrame.url).origin === (isProd ? PROD_URL : DEV_URL)
  } catch { return false }
}

function isCurrentScreenCapture(session) {
  if (!session || session !== screenCaptureSession || quitDrainStarted || session.window !== mainWindow) return false
  return isScreenCaptureSender({ sender: session.contents, senderFrame: session.frame })
    && mainWindow.isVisible()
    && !mainWindow.isMinimized()
    && (lastWindowMode === 'overlay' || lastWindowMode === 'teleprompter')
}

function syncScreenCaptureShortcuts() {
  if (process.platform !== 'linux' && isCurrentScreenCapture(screenCaptureSession)) {
    for (const accelerator of SCREEN_CAPTURE_ACCELERATORS) {
      if (!registeredScreenCaptureShortcuts.has(accelerator)
        && registerGlobalShortcut(accelerator, () => { void captureScreen() })) {
        registeredScreenCaptureShortcuts.add(accelerator)
      }
    }
  } else {
    // A native request that outlives the visible Live surface cannot be published
    // when the same window is shown again.
    if (screenCaptureSession) screenCaptureSession = { ...screenCaptureSession }
    for (const accelerator of registeredScreenCaptureShortcuts) {
      try { globalShortcut.unregister(accelerator) }
      catch (error) { diag('shortcuts', 'unregister_failed', { accelerator, error: error?.message || 'unknown' }, 'warn') }
    }
    registeredScreenCaptureShortcuts.clear()
  }
}

function clearScreenCaptureSession(ownerWindow) {
  if (ownerWindow && screenCaptureSession?.window !== ownerWindow) return
  screenCaptureSession = null
  lastChosenDisplayId = null
  syncScreenCaptureShortcuts()
}

function updateScreenCaptureSession(event, state) {
  if (!isScreenCaptureSender(event) || quitDrainStarted || !state) return { ok: false }
  const { action, runId, generation } = state
  if (typeof runId !== 'string' || !/^[\w-]{1,80}$/.test(runId)) return { ok: false }
  if (action === 'stop') {
    if (screenCaptureSession?.runId === runId) clearScreenCaptureSession()
    return { ok: true }
  }
  if (!Number.isSafeInteger(generation) || generation < 1) return { ok: false }
  if (action === 'start') {
    lastChosenDisplayId = null
    screenCaptureSession = { runId, generation, window: mainWindow, contents: event.sender, frame: event.senderFrame }
  } else if (action === 'invalidate' && screenCaptureSession?.runId === runId
    && generation > screenCaptureSession.generation) {
    screenCaptureSession = { ...screenCaptureSession, generation }
  } else return { ok: false }
  syncScreenCaptureShortcuts()
  return { ok: true }
}

function requestScreenCapture(event, opts) {
  if (!isScreenCaptureSender(event)) return { ok: false }
  if (!screenCaptureSession || opts?.runId !== screenCaptureSession.runId
    || opts?.generation !== screenCaptureSession.generation) return { ok: false, error: 'live_session_required' }
  const { displayId, continuationMode = 'auto' } = opts
  if (!['auto', 'continue', 'new'].includes(continuationMode)) return { ok: false, error: 'invalid_capture_mode' }
  return captureScreen({ displayId: displayId ?? null, continuationMode })
}

// Capture the active or selected display on an explicit Live action. Shortcut
// events and button requests share the same session check before acquisition.
async function captureScreen({ displayId = lastChosenDisplayId, continuationMode = 'auto' } = {}) {
  const session = screenCaptureSession
  if (!isCurrentScreenCapture(session)) return { ok: false, error: 'live_session_required' }
  const publish = payload => {
    if (!isCurrentScreenCapture(session)) return { ok: false, error: 'capture_cancelled' }
    session.contents.send('screen-captured', {
      ...payload, runId: session.runId, generation: session.generation, continuationMode,
    })
    return payload.error ? { ok: false, error: payload.error } : { ok: true }
  }
  // Linux/Wayland routes desktopCapturer through the pipewire ScreenCast portal, which is
  // unreliable/absent here and can HANG or crash the process (SIGKILL). The screenshot-solve
  // feature just isn't available on Linux — notify instead of attempting the portal.
  if (process.platform === 'linux') {
    try { if (Notification.isSupported()) new Notification({ title: 'Screen capture unavailable on Linux', body: 'The screenshot-solve feature needs Windows or macOS (Wayland blocks it).' }).show() } catch {}
    return publish({ error: 'linux_unsupported' })
  }
  if (displayId != null && (typeof displayId !== 'string' || !displayId || displayId.length > 120)) {
    return publish({ error: 'display_unavailable' })
  }
  suppressBlurHide(2500)
  try {
    const MAX_SCREEN_JPEG_BYTES = 210 * 1024
    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 1440, height: 810 } })
    if (!isCurrentScreenCapture(session)) return { ok: false, error: 'capture_cancelled' }
    if (!sources.length) return publish({ error: displayId == null ? 'no_sources' : 'display_unavailable' })
    const activeDisplay = (() => {
      try {
        return screen.getDisplayMatching(session.window.getBounds())
      } catch {}
      return screen.getPrimaryDisplay()
    })()
    const primaryId = String((activeDisplay || screen.getPrimaryDisplay()).id)
    // A picked or remembered display can disappear during native enumeration.
    // Only automatic selection can substitute a different display.
    const chosen = displayId == null
      ? sources.find(s => String(s.display_id) === primaryId) || sources[0]
      : sources.find(s => String(s.display_id) === displayId || s.id === displayId)
    if (!chosen) return publish({ error: 'display_unavailable' })
    lastChosenDisplayId = String(chosen.display_id || chosen.id)
    let payload
    try {
      let img = chosen.thumbnail.resize({ width: 1440, quality: 'better' })
      let size = img.getSize?.() || { width: 1440, height: 810 }
      let jpeg = img.toJPEG(76)
      if (jpeg.length > MAX_SCREEN_JPEG_BYTES) {
        img = chosen.thumbnail.resize({ width: 1280, quality: 'better' })
        size = img.getSize?.() || { width: 1280, height: 720 }
        jpeg = img.toJPEG(70)
      }
      payload = {
        mime: 'image/jpeg',
        base64: jpeg.toString('base64'),
        width: size.width || 1440,
        height: size.height || 810,
        bytes: jpeg.length,
        displayId: chosen.display_id || chosen.id || null,
        displayName: chosen.name || null,
      }
    } catch {
      const png = chosen.thumbnail.toPNG()
      const size = chosen.thumbnail.getSize?.() || { width: 1440, height: 810 }
      payload = {
        mime: 'image/png',
        base64: png.toString('base64'),
        width: size.width,
        height: size.height,
        bytes: png.length,
        displayId: chosen.display_id || chosen.id || null,
        displayName: chosen.name || null,
      }
    }
    return publish(payload)
  } catch {
    if (!isCurrentScreenCapture(session)) return { ok: false, error: 'capture_cancelled' }
    return publish({ error: 'capture_failed' })
  } finally {
    if (isCurrentScreenCapture(session)) suppressBlurHide(800)
  }
}

async function listScreenDisplays() {
  if (process.platform === 'linux') return { displays: [], unsupported: true }
  try {
    const displays = screen.getAllDisplays().map(d => ({
      id: String(d.id),
      label: d.label || `Display ${d.id}`,
      bounds: d.bounds,
      primary: d.id === screen.getPrimaryDisplay().id,
    }))
    return { displays }
  } catch {
    return { displays: [], error: 'display_list_failed' }
  }
}

// Privacy-safe default: new Win/macOS windows are protected before their first frame.
// The renderer may explicitly disable protection later when the user turns Stealth off.
app.on('browser-window-created', (_, win) => {
  try { win.setContentProtection(process.platform !== 'linux') } catch {}
})

// Silent auto-update: download new releases in the background and install on the
// NEXT quit. No prompt/notification on purpose — a toast during a screen share
// would expose the app. The user just gets the new version next time they reopen.
let autoUpdaterRef = null
let updaterStarted = false
let lastUpdateStatus = null
let manualUpdateCheck = false
function sendUpdate(payload) {
  lastUpdateStatus = payload
  try { mainWindow?.webContents?.send('update-status', payload) } catch {}
}
function setupAutoUpdate() {
  if (isUnsignedPersonalPreview) {
    // No automatic checks, downloads or installation for unsigned previews.
    // Users install a later personal-preview installer explicitly.
    diag('updater', 'disabled_unsigned_personal_preview')
    return
  }
  if (!isProd || updaterStarted) return   // guard re-entry: don't double-register listeners / interval
  updaterStarted = true
  diag('updater', 'initialized', { currentVersion: app.getVersion(), autoDownload: true })
  try {
    const { autoUpdater } = require('electron-updater')
    autoUpdaterRef = autoUpdater
    autoUpdater.autoDownload = true
    autoUpdater.autoInstallOnAppQuit = false   // never surprise an interview user after they choose to wait
    // Only surface errors once an update was actually found and then failed (download/install) —
    // NOT for benign background-check failures (offline, no release yet), which must stay silent.
    let updateFlowActive = false
    autoUpdater.on('error', e => {
      console.error('[updater]', e?.message)
      diag('updater', 'error', { scope: manualUpdateCheck ? 'check' : 'download', code: e?.code, message: e?.message }, 'error')
      if (updateFlowActive || manualUpdateCheck) sendUpdate({ state: 'error', scope: manualUpdateCheck ? 'check' : 'download', message: e?.message || 'Update failed' })
      manualUpdateCheck = false
    })
    // Forward progress to the renderer so it can show the update toast (workspace only).
    autoUpdater.on('update-available', i => { updateFlowActive = true; manualUpdateCheck = false; diag('updater', 'available', { currentVersion: app.getVersion(), targetVersion: i?.version }); sendUpdate({ state: 'available', version: i?.version }) })
    autoUpdater.on('update-not-available', i => {
      if (manualUpdateCheck) { diag('updater', 'not_available', { currentVersion: app.getVersion(), releaseVersion: i?.version }); sendUpdate({ state: 'current', version: i?.version || app.getVersion() }) }
      manualUpdateCheck = false
    })
    autoUpdater.on('download-progress', p => sendUpdate({ state: 'downloading', percent: Math.round(p.percent || 0), transferred: p.transferred, total: p.total }))
    autoUpdater.on('update-downloaded', i => { diag('updater', 'downloaded', { targetVersion: i?.version }); sendUpdate({ state: 'ready', version: i?.version }) })
    autoUpdater.checkForUpdates().catch(e => console.error('[updater] check failed:', e?.message))
    setInterval(() => autoUpdater.checkForUpdates().catch(() => {}), 6 * 60 * 60 * 1000)
  } catch (e) { console.error('[updater] unavailable:', e?.message) }
}
// Install the process-wide sender boundary before the first IPC registration.
// This covers updater, capture, auth, window, diagnostics, and navigation channels
// uniformly; handlers that already have a local guard keep that defense in depth.
const { setTrustedSenderGuard } = require('./bootstrap.cjs')
setTrustedSenderGuard(isTrustedAppSender)

// Restart & install the downloaded update now (from the toast's "Restart" button).
ipcMain.handle('install-update', () => {
  if (!autoUpdaterRef) return { ok: false, error: 'Updater is unavailable.' }
  if (lastWindowMode === 'overlay' || lastWindowMode === 'pill') {
    return { ok: false, error: 'End the active interview and return Home before installing the update.' }
  }
  try { autoUpdaterRef.quitAndInstall(); return { ok: true } }
  catch (e) { console.error('[updater]', e?.message); return { ok: false, error: e?.message || 'Install failed.' } }
})
// Manually (re)start the download from the toast's "Download" button — covers a stalled
// auto-download or a user who dismissed and wants it again.
ipcMain.handle('download-update', async () => {
  if (!autoUpdaterRef) return { ok: false, error: 'Updater is unavailable.' }
  try { await autoUpdaterRef.downloadUpdate(); return { ok: true } }
  catch (e) { console.error('[updater]', e?.message); return { ok: false, error: e?.message || 'Download failed.' } }
})
// Manual check. In prod → real check; in dev → simulate the toast sequence so the UI is verifiable.
let demoUpdateTimer = null
ipcMain.handle('get-update-status', () => lastUpdateStatus)
ipcMain.handle('check-updates-now', () => {
  if (isUnsignedPersonalPreview) {
    return { ok: false, error: 'Automatic updates are disabled for unsigned personal previews. Download a newer preview installer manually.' }
  }
  if (isProd && !autoUpdaterRef) {
    sendUpdate({ state: 'error', scope: 'check', message: 'Updater is unavailable.' })
    return { ok: false, error: 'Updater is unavailable.' }
  }
  if (isProd && autoUpdaterRef) {
    manualUpdateCheck = true
    sendUpdate({ state: 'checking' })
    autoUpdaterRef.checkForUpdates().catch(e => {
      manualUpdateCheck = false
      sendUpdate({ state: 'error', scope: 'check', message: e?.message || 'Could not check for updates' })
    })
    return { ok: true }
  }
  clearInterval(demoUpdateTimer)   // repeated clicks must not stack concurrent progress loops
  const total = 125_000_000
  sendUpdate({ state: 'available', version: 'demo' })
  let pct = 0
  demoUpdateTimer = setInterval(() => {
    pct += 17
    if (pct >= 100) { clearInterval(demoUpdateTimer); sendUpdate({ state: 'ready', version: 'demo' }) }
    else sendUpdate({ state: 'downloading', percent: pct, transferred: Math.round(total * pct / 100), total })
  }, 450)
  return { ok: true, simulated: true }
})

// Single-instance lock — a second `MockMate` launch (double-click, stale dev
// process, relaunch race) must NOT open a second overlay. The second process
// exits immediately and just focuses the window that's already running. Without
// this you can end up with two overlays / two taskbar entries at once.
const gotTheLock = app.requestSingleInstanceLock()
if (!gotTheLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    const win = mainWindow || setupWindow
    if (win && !win.isDestroyed()) {
      if (win.isMinimized()) win.restore()
      win.show(); win.focus()
    }
  })

  app.whenReady().then(async () => {
    diagnostics = new DiagnosticStore({ userData: app.getPath('userData'), appVersion: app.getVersion(), platform: process.platform, arch: process.arch })
    diag('app', 'ready', {
      packaged: isProd,
      electronVersion: process.versions.electron,
      chromiumVersion: process.versions.chrome,
      nodeVersion: process.versions.node,
      v8Version: process.versions.v8,
    })
    initializeDesktopRecorder()
    registerRecordingProtocol()
    loadEnv()
    // managedApiBase is empty by default, so normal desktop installs use the local account service.
    // Only an explicit hosted API base skips this local process; DB credentials never ship on client.
    if (!process.env.MOCKMATE_API_BASE && !BUILT_MANAGED_API_BASE) {
      try {
        const backendStart = await startBackend()
        if (backendStart?.type === 'stopped' && quitDrainStarted) return
        diag('backend', 'started', { mode: 'local' })
      } catch (e) {
        if (quitDrainStarted) return
        diag('backend', 'service_start_failed', { mode: 'local', code: e?.code || null, message: e?.message || 'startup failed' }, 'error')
        console.error('[backend] startup failed:', e.message)
        // Authentication is optional: BYOK/guest interview modes use the local AI
        // server and must remain available when the account service is unhealthy.
        // AuthGate will surface normal connection errors if sign-in is attempted.
        dialog.showMessageBox({
          type: 'warning',
          title: 'MockMate account service is unavailable',
          message: 'Sign-in and account creation are temporarily unavailable.',
          detail: `${e.message}\n\nYou can still continue without an account and use your own API keys. Restart MockMate to retry the account service.`,
          buttons: ['Continue without account'],
          defaultId: 0,
        }).catch(() => {})
      }
    }
    if (quitDrainStarted) return
    // ALWAYS open the single overlay window — no separate setup window. With the
    // local developer/BYOK keys present it goes straight to work; if no keys are found the
    // overlay shows its inline "Add your API keys" form. One window, never two.
    // This required local UI/AI service still starts for guests; guest mode bypasses account auth only.
    createMainWindow()
    launchTrayAndShortcuts()
    setupAutoUpdate()

    // Sleep/wake + display hotplug — tell renderers so Live can resume AudioContext / STT.
    const broadcast = (channel, payload) => {
      for (const w of BrowserWindow.getAllWindows()) {
        try { if (!w.isDestroyed()) w.webContents.send(channel, payload) } catch {}
      }
    }
    try {
      powerMonitor.on('suspend', () => broadcast('power-event', 'suspend'))
      powerMonitor.on('resume', () => broadcast('power-event', 'resume'))
      powerMonitor.on('unlock-screen', () => broadcast('power-event', 'unlock'))
    } catch (e) { console.warn('[MockMate] powerMonitor unavailable:', e.message) }
    try {
      screen.on('display-added', () => broadcast('display-changed', 'added'))
      screen.on('display-removed', () => broadcast('display-changed', 'removed'))
      screen.on('display-metrics-changed', () => broadcast('display-changed', 'metrics'))
    } catch (e) { console.warn('[MockMate] display events unavailable:', e.message) }
  })
}

app.on('before-quit', e => {
  if (quitDrainStarted || (!diagnostics && !sessionStoreBridge && !recordingController)) return
  e.preventDefault()
  quitDrainStarted = true
  Promise.allSettled([diagnostics?.close(), sessionStoreBridge?.close(), recordingController?.close()])
    .catch(err => console.warn('[diagnostics] final drain failed:', err?.message || err))
    .finally(() => app.quit())
})

app.on('will-quit', () => {
  diag('app', 'will_quit')
  clearInterval(recordingRetentionTimer)
  recordingRetentionTimer = null
  try { diagnostics?.flush() } catch {}
  globalShortcut.unregisterAll()
  try { apiServer?.kill('SIGKILL') } catch {}
  try { backendServer?.kill('SIGKILL') } catch {}
  try { copilotWindow?.destroy() } catch {}
})

// Auto-detect, by open window/tab titles: (1) a video meeting, (2) a coding platform.
const MEETING_PATTERNS = [
  { id: 'zoom', label: 'Zoom', re: /zoom meeting|zoom workplace/i },
  { id: 'meet', label: 'Google Meet', re: /google meet|meet\.google\.com/i },
  { id: 'teams', label: 'Microsoft Teams', re: /microsoft teams|teams meeting/i },
  { id: 'webex', label: 'Webex', re: /webex/i },
  { id: 'whereby', label: 'Whereby', re: /whereby/i },
]
const CODING_RE  = /leetcode|hackerrank|coderpad|codesignal|hackerearth|codility|codingame|geeksforgeeks|interviewbit|codewars|online assessment|codepair|byteboard|replit/i
let meetingWasActive = false, meetingContext = { active: false, app: null, label: null }, codingWasActive = false
// NOTE: on Linux/Wayland, desktopCapturer.getSources() routes through the pipewire
// ScreenCast portal — it can't enumerate window titles, fails ("ScreenCastPortal
// failed"), and repeated polling stalls the main process (app shows "not responding").
// So auto-detection is disabled on Linux; users start Live Companion manually there.
if (process.platform !== 'linux') setInterval(async () => {
  if (!mainWindow || mainWindow.isDestroyed()) return
  try {
    const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 0, height: 0 } })
    const names = sources.map(s => s.name)
    const match = MEETING_PATTERNS.find(p => names.some(n => p.re.test(n)))
    const meeting = !!match
    const nextContext = { active: meeting, app: match?.id || null, label: match?.label || null, detectedAt: meeting ? Date.now() : null }
    if (meeting !== meetingWasActive || nextContext.app !== meetingContext.app) {
      meetingWasActive = meeting
      meetingContext = nextContext
      mainWindow.webContents.send('meeting-detected', meetingContext)
    }
    const coding = names.some(n => CODING_RE.test(n))
    if (coding !== codingWasActive) { codingWasActive = coding; mainWindow.webContents.send('coding-detected', coding) }
  } catch {}
}, 3000)
ipcMain.handle('get-meeting-context', () => meetingContext)

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })

function ensureRecordingStore() {
  if (!recordingStore) recordingStore = new RecordingStore(path.join(app.getPath('userData'), 'recordings'), { safeStorage })
  return recordingStore
}

function resolveBundledFfmpegPath() {
  let packageEntry
  try { packageEntry = require.resolve('ffmpeg-static') } catch { return null }
  if (typeof packageEntry !== 'string' || !packageEntry) return null
  let candidate = path.join(path.dirname(packageEntry), `ffmpeg${process.platform === 'win32' ? '.exe' : ''}`)
  if (app.isPackaged) {
    const appPath = app.getAppPath()
    const relative = path.relative(appPath, candidate)
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return null
    const unpacked = path.join(`${appPath}.unpacked`, relative)
    return fs.existsSync(unpacked) ? unpacked : null
  }
  return fs.existsSync(candidate) ? candidate : null
}

function issueRecordingPlaybackUrl({ scope, id }) {
  const issuedAt = Date.now()
  for (const [token, capability] of recordingPlaybackCapabilities) {
    if (capability.expiresAt <= issuedAt) revokePlaybackCapability(token, capability)
  }
  while (recordingPlaybackCapabilities.size >= 2000) {
    const oldest = recordingPlaybackCapabilities.entries().next().value
    if (!oldest) break
    revokePlaybackCapability(oldest[0], oldest[1])
  }
  const token = crypto.randomBytes(32).toString('base64url')
  const capability = {
    scope,
    id,
    issuedAt,
    expiresAt: issuedAt + RECORDING_PLAYBACK_CAPABILITY_TTL_MS,
    streams: new Set(),
    expiryTimer: null,
  }
  capability.expiryTimer = setTimeout(() => revokePlaybackCapability(token, capability), RECORDING_PLAYBACK_CAPABILITY_TTL_MS)
  capability.expiryTimer.unref?.()
  recordingPlaybackCapabilities.set(token, capability)
  return `mockmate-recording://local/${encodeURIComponent(id)}/source?cap=${token}`
}

function registerRecordingProtocol() {
  if (recordingProtocolRegistered) return
  recordingProtocolRegistered = true
  protocol.handle('mockmate-recording', createRecordingProtocolHandler({
    store: ensureRecordingStore(),
    capabilities: recordingPlaybackCapabilities,
    authorizeScope: scope => getRecordingAuthorizer().authorize(scope),
  }))
}

async function exportRecordingFromDialog({ scope, id, media, signal, assertAuthorized = async () => {} }) {
  const cancelled = () => Object.assign(new Error('recording_operation_cancelled'), { code: 'recording_operation_cancelled' })
  const assertActive = async () => {
    if (signal?.aborted) throw cancelled()
    await assertAuthorized()
    if (signal?.aborted) throw cancelled()
  }
  const raceWithAbort = async operation => {
    if (!signal) return operation
    if (signal.aborted) throw cancelled()
    let onAbort
    const aborted = new Promise((_, reject) => {
      onAbort = () => reject(cancelled())
      signal.addEventListener('abort', onAbort, { once: true })
    })
    try { return await Promise.race([operation, aborted]) }
    finally { signal.removeEventListener('abort', onAbort) }
  }
  if (!recordingMp4ExportSupported || !recordingFfmpegPath) throw Object.assign(new Error('ffmpeg_unavailable'), { code: 'ffmpeg_unavailable' })
  if (!mainWindow || mainWindow.isDestroyed()) throw Object.assign(new Error('recording_export_unavailable'), { code: 'recording_export_unavailable' })
  await assertActive()
  const { manifest } = await ensureRecordingStore().readManifest(scope, id)
  await assertActive()
  const timeTag = String(manifest.startedAt || new Date().toISOString()).replace(/[:.]/g, '-').replace(/[^0-9TZ-]/g, '')
  const defaultPath = path.join(app.getPath('videos'), `MockMate-Interview-${timeTag}.mp4`)
  const selected = await raceWithAbort(dialog.showSaveDialog(mainWindow, {
    title: 'Export local recording as MP4',
    buttonLabel: 'Export MP4',
    defaultPath,
    filters: [{ name: 'MP4 video', extensions: ['mp4'] }],
  }))
  await assertActive()
  if (selected.canceled || !selected.filePath) return { cancelled: true }
  const ended = Date.parse(manifest.endedAt)
  const started = Date.parse(manifest.startedAt)
  const durationMs = Number.isFinite(ended) && Number.isFinite(started) ? Math.max(0, ended - started) : null
  const sourceStream = await ensureRecordingStore().createReadStream({ scope, id })
  try {
    await assertActive()
    const result = await exportRecordingToMp4({
      sourceStream,
      sourceByteLength: media.byteLength,
      destination: selected.filePath,
      ffmpegPath: recordingFfmpegPath,
      durationMs,
      signal,
      assertAuthorized,
      onProgress: progress => {
        if (signal?.aborted) return
        try { mainWindow?.webContents?.send('recording-export-progress', { id, progress }) } catch {}
      },
    })
    return { ...result, fileName: path.basename(selected.filePath) }
  } catch (error) {
    try { sourceStream.destroy(error) } catch {}
    throw error
  }
}

function initializeDesktopRecorder() {
  if (recordingController) return recordingController
  const store = ensureRecordingStore()
  void store.initialize().catch(error => {
    diag('recording', 'store_initialization_failed', { code: error?.code || 'unknown' }, 'warn')
  })
  if (!recordingRetentionTimer) {
    recordingRetentionTimer = setInterval(() => {
      void store.cleanupExpired().then(removed => {
        if (removed > 0) diag('recording', 'retention_cleanup', { removed })
      }).catch(error => {
        diag('recording', 'retention_cleanup_failed', { code: error?.code || 'unknown' }, 'warn')
      })
    }, RETENTION_SWEEP_INTERVAL_MS)
    recordingRetentionTimer.unref?.()
  }
  recordingFfmpegPath = recordingCaptureDisabled ? null : resolveBundledFfmpegPath()
  recordingMp4ExportSupported = process.platform === 'win32'
    && Boolean(recordingFfmpegPath && probeFfmpegEncoders(recordingFfmpegPath))
  recordingController = new RecordingController({
    platform: process.platform,
    store,
    getMainWindow: () => mainWindow,
    mp4ExportSupported: recordingMp4ExportSupported,
    captureDisabled: recordingCaptureDisabled,
    enumerateSources: async () => {
      if (process.platform !== 'win32') return []
      return desktopCapturer.getSources({
        types: ['screen', 'window'],
        thumbnailSize: { width: 320, height: 180 },
        fetchWindowIcons: false,
      })
    },
    issuePlaybackUrl: issueRecordingPlaybackUrl,
    exportRecording: exportRecordingFromDialog,
  })
  if (process.platform === 'win32') {
    session.defaultSession.setDisplayMediaRequestHandler((request, callback) => {
      void recordingController?.handleDisplayMediaRequest(request, callback)
    })
  }
  return recordingController
}

ipcMain.handle('get-audio-sources', async () => {
  // Linux/Wayland can't capture desktop/loopback audio and the screencast portal
  // stalls — the microphone is the only usable source, so skip desktopCapturer entirely.
  if (process.platform === 'linux') return []
  const sources = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 0, height: 0 } })
  return sources.map(s => ({ id: s.id, name: s.name }))
})
ipcMain.handle('screen-capture-session', updateScreenCaptureSession)
ipcMain.handle('capture-screen', requestScreenCapture)
ipcMain.handle('list-screen-displays', event => isScreenCaptureSender(event) ? listScreenDisplays() : { displays: [] })
// PiP windows are auto-protected by the browser-window-created listener above.
// This confirms it to the renderer so it can warn honestly on Linux (no protection).
ipcMain.handle('set-content-protection', (_e, on) => {
  if (process.platform === 'linux') return { ok: false, unsupported: true }
  try {
    mainWindow?.setContentProtection(!!on)
    return { ok: true, enabled: !!on }
  } catch (e) { return { ok: false, error: e.message } }
})
// NOTE: 'exclude-from-capture' is intentionally NOT registered here. The hardened
// ipcMain.handle() wrapper in bootstrap.cjs intercepts this channel before any
// handler registered here could run, so a duplicate registration was dead code
// that diverged from the real implementation (round-5 review). The live
// implementation — focused-window-first policy + both window ids in the reply —
// lives in bootstrap.cjs.
ipcMain.on('get-userdata-path', e => { e.returnValue = app.getPath('userData') })

ipcMain.handle('recordings', async (event, payload = {}) => {
  if (event.sender !== mainWindow?.webContents || event.senderFrame !== mainWindow?.webContents.mainFrame) {
    return { ok: false, code: 'untrusted_sender' }
  }
  const scope = String(payload.scope || '')
  const op = String(payload.op || '')
  // Finalizing the exact in-memory active recording is a local, non-destructive
  // recovery operation. Do not strand committed media behind an expired hosted
  // session or a network outage; the controller still binds it to this trusted
  // frame, account scope and active recording ID. All other operations require
  // a current account authorization as usual.
  const activeLocalStop = op === 'stop'
    && recordingController?.active?.scope === scope
    && recordingController?.active?.id === payload.id
  let authorization
  let authorized = false
  if (!activeLocalStop) {
    try { authorization = await getRecordingAuthorizer().authorize(scope) } catch {}
    authorized = Boolean(authorization && await authorization.isCurrent())
  }
  if (!authorized && !activeLocalStop) return { ok: false, code: 'scope_not_authorized' }
  if (!authTransitionAllowsRecordingOperation(scope, op)) return { ok: false, code: 'recording_scope_draining' }
  try {
    const controller = initializeDesktopRecorder()
    if (!controller.accountDeletionScopes.has(scope)) controller.resumeScope(scope)
    if (op === 'delete') revokeRecordingCapabilities({ scope, id: payload.id })
    if (op === 'delete-all' || op === 'account-delete-begin') revokeRecordingCapabilities({ scope })
    const result = await controller.handle(event, { ...payload, scope }, activeLocalStop ? null : authorization)
    if (result?.ok && (op === 'delete-all' || op === 'delete' || op === 'account-delete-begin')) {
      revokeRecordingCapabilities({ scope, id: op === 'delete' ? payload.id : null })
    }
    return result
  } catch (error) { return { ok: false, code: error?.code || 'recording_operation_failed' }
  }
})

// ── Duo co-pilot window (Phase 3) ───────────────────────────────────────────
// A small, always-on-top, CONTENT-PROTECTED window that shows the candidate's private AI hints
// during a Duo room — invisible to Zoom/Teams/Meet screen capture (WDA_EXCLUDEFROMCAPTURE), so a
// partner sharing their screen never sees it. The renderer (src/Room.jsx) drives it via
// setRoomActive(on) + sendHint(payload). No-op on Linux (no capture protection there).
const COPILOT_HTML = `<!doctype html><html><head><meta charset="utf-8"><style>
  body{margin:0;font-family:system-ui,-apple-system,sans-serif;background:#0f0f1a;color:#e2e8f0;-webkit-app-region:drag;user-select:none}
  #wrap{padding:14px;height:100vh;box-sizing:border-box;overflow:auto;-webkit-app-region:no-drag}
  .hd{font-weight:700;font-size:28px;color:#a78bfa}
  .sub{font-size:20px;color:#475569;margin-bottom:10px}
  .q{color:#94a3b8;font-size:22px;margin:0 0 10px;border-left:2px solid #334155;padding-left:8px;font-style:italic}
  ul{margin:0 0 10px;padding-left:18px} li{margin-bottom:3px;font-size:26px}
  .badge{background:#14532d;color:#4ade80;border-radius:4px;padding:2px 7px;font-size:22px;display:inline-block;margin-bottom:8px}
  .warn{color:#f59e0b;font-size:24px} .muted{color:#64748b;margin:0}
</style></head><body><div id="wrap">
  <div class="hd">🤖 AI Co-pilot</div><div class="sub">invisible to screen capture</div>
  <div id="content"><p class="muted">Waiting for the first question…</p></div>
</div><script>
  window.renderHint=function(p){var c=document.getElementById('content');if(!c)return;
    var esc=function(s){return String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')};
    var h=p&&p.hint,q=p&&p.question,loading=p&&p.hintLoading,out='';
    if(q)out+='<div class="q">'+esc(q)+'</div>';
    if(loading)out+='<p class="muted">Generating hints…</p>';
    else if(h){if(h.resumeRelevant)out+='<span class="badge">✓ Resume-relevant</span>';
      out+='<div style="font-weight:600;margin:8px 0 4px">Key points:</div><ul>'+((h.keyPoints||[]).map(function(k){return '<li>'+esc(k)+'</li>'}).join(''))+'</ul>';
      if(h.watchOut)out+='<div class="warn">⚠ '+esc(h.watchOut)+'</div>';}
    else out+='<p class="muted">Waiting for next question…</p>';
    c.innerHTML=out;};
</script></body></html>`

function createCopilotWindow() {
  if (copilotWindow && !copilotWindow.isDestroyed()) return copilotWindow
  const { width } = screen.getPrimaryDisplay().workAreaSize
  copilotWindow = new BrowserWindow({
    width: 400, height: 340, x: Math.max(0, width - 420), y: 60,
    frame: false, transparent: false, alwaysOnTop: true, skipTaskbar: process.platform !== 'linux',
    resizable: true, backgroundColor: '#0f0f1a', icon: iconPath(),
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
  })
  try { copilotWindow.setContentProtection(process.platform !== 'linux') } catch {}
  try { copilotWindow.setAlwaysOnTop(true, 'screen-saver') } catch {}
  copilotWindow.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(COPILOT_HTML))
  copilotWindow.on('closed', () => { copilotWindow = null })
  return copilotWindow
}
function sendHintToCopilot(payload) {
  if (!copilotWindow || copilotWindow.isDestroyed()) return
  const run = () => { try { copilotWindow.webContents.executeJavaScript(`window.renderHint(${JSON.stringify(payload || {})})`) } catch {} }
  if (copilotWindow.webContents.isLoading()) copilotWindow.webContents.once('did-finish-load', run)
  else run()
}
// Candidate entered/left a Duo room → open/close the protected co-pilot window.
ipcMain.on('set-room-active', (_e, active) => {
  if (active) createCopilotWindow()
  else if (copilotWindow && !copilotWindow.isDestroyed()) { try { copilotWindow.close() } catch {} ; copilotWindow = null }
})
// Push the latest hint (or loading state) into the co-pilot window.
ipcMain.on('send-hint', (_e, payload) => { if (copilotWindow && !copilotWindow.isDestroyed()) sendHintToCopilot(payload) })

// ── Auth token storage (JWT) — encrypted at rest via OS keychain (safeStorage),
// stored in userData. NEVER localStorage. Without OS-backed encryption, account
// sessions are unavailable rather than writing a reusable bearer token in plaintext.
const AUTH_TOKEN_FILE = () => path.join(app.getPath('userData'), 'auth-token.bin')

function readAuthTokenSnapshot() {
  let bytes
  try { bytes = fs.readFileSync(AUTH_TOKEN_FILE()) }
  catch (error) {
    if (error?.code === 'ENOENT') return { token: null }
    throw error
  }
  if (!credentialEncryptionAvailable(safeStorage)) throw new Error('OS credential encryption unavailable; sign in again')
  const token = safeStorage.decryptString(bytes)
  return { token }
}

function verifyLocallySignedRecordingToken(token) {
  try {
    const decoded = jwt.verify(token, getJwtSecret(), { algorithms: ['HS256'] })
    const scope = String(decoded?.sub || '')
    if (!/^[a-zA-Z0-9._-]{1,160}$/.test(scope) || scope === 'guest') return null
    return { scope, sessionVersion: decoded.tv ?? null }
  } catch { return null }
}

async function verifyHostedRecordingToken(token) {
  let response
  try {
    response = await fetch(`${API_BASE.endsWith('/') ? API_BASE.slice(0, -1) : API_BASE}/auth/me`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(5000),
      redirect: 'error',
    })
  } catch {
    throw Object.assign(new Error('recording_auth_network_unavailable'), { code: 'recording_auth_network_unavailable' })
  }
  if (!response.ok) {
    try { await response.body?.cancel() } catch {}
    if (response.status === 408 || response.status === 429 || response.status >= 500) {
      throw Object.assign(new Error('recording_auth_service_unavailable'), { code: 'recording_auth_service_unavailable' })
    }
    return null
  }
  let identity
  try { identity = await response.json() } catch (error) {
    // A dropped connection while reading a successful response is transient,
    // unlike a syntactically invalid account payload. Keep that distinction so
    // the authorizer can use its bounded, previously verified offline grant.
    if (error?.name === 'TypeError') {
      throw Object.assign(new Error('recording_auth_network_unavailable'), { code: 'recording_auth_network_unavailable' })
    }
    return null
  }
  const scope = String(identity?.user?.id || identity?.user?._id || '')
  if (!/^[a-zA-Z0-9._-]{1,160}$/.test(scope) || scope === 'guest') return null
  return { scope }
}

function getRecordingAuthorizer() {
  if (!recordingAuthorizer) recordingAuthorizer = createRecordingAuthorizer({
    readSnapshot: readAuthTokenSnapshot,
    verifyLocalToken: verifyLocallySignedRecordingToken,
    verifyRemoteToken: verifyHostedRecordingToken,
    getRevision: () => recordingAuthRevision,
    onIdentity: identity => { currentRecordingScope = identity.scope },
  })
  return recordingAuthorizer
}

function activeRecordingScopes() {
  const scopes = new Set([currentRecordingScope, recordingController?.active?.scope, recordingController?.startingScope].filter(Boolean))
  for (const capability of recordingPlaybackCapabilities.values()) if (capability.scope) scopes.add(capability.scope)
  for (const operations of recordingController?.exportOperations?.values?.() || []) {
    for (const operation of operations) if (operation.scope) scopes.add(operation.scope)
  }
  return scopes
}

function revokePlaybackCapability(token, capability) {
  clearTimeout(capability?.expiryTimer)
  for (const stream of capability?.streams || []) {
    try { stream.destroy(Object.assign(new Error('recording_capability_revoked'), { code: 'recording_capability_revoked' })) } catch {}
  }
  capability?.streams?.clear?.()
  recordingPlaybackCapabilities.delete(token)
}

function revokeRecordingCapabilities({ scope = null, id = null } = {}) {
  for (const [token, capability] of recordingPlaybackCapabilities) {
    if ((scope == null || capability.scope === scope) && (id == null || capability.id === id)) {
      revokePlaybackCapability(token, capability)
    }
  }
}

function serializeRecordingAuthMutation(operation) {
  const pending = recordingAuthMutation.then(operation, operation)
  recordingAuthMutation = pending.catch(() => {})
  return pending
}

async function drainRecordingScopesForAuthChange(scopes, failureCode) {
  const draining = new Set([...scopes].filter(scope => typeof scope === 'string' && scope))
  recordingAuthTransition = { scopes: draining, failureCode }
  revokeRecordingCapabilities()
  try {
    for (const scope of draining) {
      await recordingController?.drainScope(scope, { failureCode, suspend: true })
    }
  } catch (error) {
    throw Object.assign(new Error(error?.code || 'recording_drain_failed'), {
      code: error?.code || 'recording_drain_failed',
    })
  }
  return draining
}

function authTransitionAllowsRecordingOperation(scope, op) {
  if (!recordingAuthTransition) return true
  return recordingAuthTransition.scopes.has(scope) && ['append-chunk', 'stop'].includes(op)
}

// SQLite is the desktop default; explicit legacy override is for recovery only.
// Main owns the path/key; renderer cannot send SQL.
ipcMain.handle('session-store', async (event, payload = {}) => {
  if (event.sender !== mainWindow?.webContents || event.senderFrame !== mainWindow?.webContents.mainFrame) return { ok:false, code:'untrusted_sender' }
  if (process.env.MOCKMATE_SQLITE_PILOT === '0') return { enabled:false }
  if (payload.op === 'status') return { enabled:true }
  const scope = String(payload.scope || '')
  let authorization
  try { authorization = await getRecordingAuthorizer().authorize(scope) } catch {}
  if (!authorization || !await authorization.isCurrent()) return { ok:false, code:'scope_not_authorized' }
  if (Buffer.byteLength(JSON.stringify(payload)) > 32*1024*1024) return { ok:false,code:'payload_too_large' }
  if (!['list','get','save','replace-evaluation','append','import','delete','purge'].includes(payload.op)) return { ok:false,code:'unsupported_operation' }
  try {
    if (!sessionStoreBridge) sessionStoreBridge = createSessionStoreBridge({ directory:app.getPath('userData'),safeStorage })
    const value = await sessionStoreBridge.request(payload)
    if (!await authorization.isCurrent()) return { enabled:true,ok:false,code:'scope_not_authorized' }
    return { enabled:true,ok:true,value }
  } catch (error) {
    diag('session_store','operation_failed',{ operation:payload.op,errorCode:error.message },'error')
    return { enabled:true,ok:false,code:error.message || 'database_failed' }
  }
})

function readAuthToken(bytes = fs.readFileSync(AUTH_TOKEN_FILE())) {
  if (!credentialEncryptionAvailable(safeStorage)) throw new Error('OS credential encryption unavailable; sign in again')
  return safeStorage.decryptString(bytes)
}

function writeAuthTokenAtomically(token) {
  const filename = AUTH_TOKEN_FILE()
  const directory = path.dirname(filename)
  fs.mkdirSync(directory, { recursive: true })
  requireCredentialEncryption(safeStorage)
  const data = safeStorage.encryptString(token)
  const temporary = `${filename}.${process.pid}.${crypto.randomBytes(8).toString('hex')}.tmp`
  let descriptor
  try {
    descriptor = fs.openSync(temporary, 'wx', 0o600)
    fs.writeFileSync(descriptor, data)
    fs.fsyncSync(descriptor)
    fs.closeSync(descriptor)
    descriptor = null
    fs.renameSync(temporary, filename)
    try {
      const directoryDescriptor = fs.openSync(directory, 'r')
      try { fs.fsyncSync(directoryDescriptor) } finally { fs.closeSync(directoryDescriptor) }
    } catch {}
  } catch (error) {
    if (descriptor != null) { try { fs.closeSync(descriptor) } catch {} }
    try { fs.rmSync(temporary, { force: true }) } catch {}
    throw error
  }
}

function isUnchangedCaptureAccount(nextToken) {
  try {
    const currentToken = readAuthToken()
    if (currentToken === nextToken) return true
    // Only locally signed renewals can prove identity continuity in main.
    const secret = getJwtSecret()
    const current = jwt.verify(currentToken, secret, { algorithms: ['HS256'] })
    const next = jwt.verify(nextToken, secret, { algorithms: ['HS256'] })
    return typeof current.sub === 'string' && current.sub !== '' && current.sub === next.sub && current.tv === next.tv
  } catch { return false }
}

ipcMain.handle('auth-get-token', event => {
  if (event?.sender !== mainWindow?.webContents || event.senderFrame !== mainWindow?.webContents.mainFrame) return null
  try { return readAuthToken() } catch { return null }
})
ipcMain.handle('auth-set-token', async (event, token) => {
  if (event?.sender !== mainWindow?.webContents || event.senderFrame !== mainWindow?.webContents.mainFrame) {
    return { ok: false, code: 'untrusted_sender' }
  }
  return serializeRecordingAuthMutation(async () => {
    let authTransitionStarted = false
    let previousScope = currentRecordingScope
    try {
      const nextToken = String(token ?? '')
      if (!nextToken.trim() || Buffer.byteLength(nextToken, 'utf8') > 16 * 1024) {
        return { ok: false, code: 'auth_token_invalid' }
      }
      let previousSnapshot = { token: null }
      let previousSnapshotReadable = false
      try { previousSnapshot = readAuthTokenSnapshot(); previousSnapshotReadable = true } catch {}
      const authorizer = getRecordingAuthorizer()
      let nextIdentity
      try {
        nextIdentity = nextToken === previousSnapshot.token
          ? await authorizer.resolveSnapshot(previousSnapshot)
          : await authorizer.resolveToken(nextToken, { forceRemote: true })
      } catch {}
      if (!validIdentity(nextIdentity) || nextIdentity.scope === 'guest') {
        return { ok: false, code: 'auth_identity_unverified' }
      }
      let previousIdentity
      if (previousSnapshotReadable) {
        try { previousIdentity = await authorizer.resolveSnapshot(previousSnapshot) } catch {}
      }
      if (!previousIdentity && previousSnapshotReadable && previousSnapshot.token == null) {
        previousIdentity = { scope: 'guest', kind: 'guest' }
      }
      previousScope = previousIdentity?.scope || currentRecordingScope
      const accountChanged = !previousSnapshotReadable
        || (previousScope ? previousScope !== nextIdentity.scope : previousSnapshot.token !== nextToken)
      const preserveCapture = screenCaptureSession && isUnchangedCaptureAccount(nextToken)
      if (!preserveCapture) clearScreenCaptureSession()

      if (accountChanged) {
        const scopes = activeRecordingScopes()
        if (previousScope) scopes.add(previousScope)
        authTransitionStarted = true
        await drainRecordingScopesForAuthChange(scopes, 'account_switched')
      }
      writeAuthTokenAtomically(nextToken)
      if (accountChanged) {
        recordingAuthRevision += 1
        authorizer.clearCache()
      }
      currentRecordingScope = nextIdentity.scope
      if (recordingController && !recordingController.accountDeletionScopes.has(nextIdentity.scope)) {
        recordingController.resumeScope(nextIdentity.scope)
      }
      return { ok: true }
    } catch (error) {
      if (authTransitionStarted && previousScope && recordingController
        && !recordingController.accountDeletionScopes.has(previousScope)) {
        recordingController.resumeScope(previousScope)
      }
      diag('auth', 'token_set_failed', { errorCode: error?.code || error?.name || 'unknown' }, 'warn')
      return { ok: false, code: error?.code || 'auth_token_store_failed' }
    } finally {
      recordingAuthTransition = null
    }
  })
})
ipcMain.handle('auth-clear-token', async event => {
  if (event?.sender !== mainWindow?.webContents || event.senderFrame !== mainWindow?.webContents.mainFrame) {
    return { ok: false, code: 'untrusted_sender' }
  }
  return serializeRecordingAuthMutation(async () => {
    const previousScope = currentRecordingScope
    let transitionStarted = false
    try {
      clearScreenCaptureSession()
      const scopes = activeRecordingScopes()
      let snapshot = { token: null }
      try { snapshot = readAuthTokenSnapshot() } catch {}
      const localIdentity = snapshot.token ? verifyLocallySignedRecordingToken(snapshot.token) : null
      if (localIdentity?.scope) scopes.add(localIdentity.scope)
      transitionStarted = true
      await drainRecordingScopesForAuthChange(scopes, 'logged_out')
      try { fs.rmSync(AUTH_TOKEN_FILE(), { force: true }) }
      catch { throw Object.assign(new Error('auth_token_remove_failed'), { code: 'auth_token_remove_failed' }) }
      recordingAuthRevision += 1
      getRecordingAuthorizer().clearCache()
      currentRecordingScope = 'guest'
      if (recordingController && !recordingController.accountDeletionScopes.has('guest')) {
        recordingController.resumeScope('guest')
      }
      clearScreenCaptureSession()
      return { ok: true }
    } catch (error) {
      if (transitionStarted && previousScope && recordingController
        && !recordingController.accountDeletionScopes.has(previousScope)) {
        recordingController.resumeScope(previousScope)
      }
      return { ok: false, code: error?.code || 'auth_token_remove_failed' }
    } finally {
      recordingAuthTransition = null
    }
  })
})
// Secure connected-account gateway. Every connector action is bound to the
// server-signed MockMate account identity, never a renderer-supplied user ID.
let connectorGateway
function readSessionToken() {
  return readAuthToken()
}
function getConnectorGateway() {
  if (!connectorGateway) connectorGateway = createConnectorGateway({
    userData: app.getPath('userData'), safeStorage,
    openExternal: url => shell.openExternal(url),
    currentOwner: () => connectorOwner(),
    // Composio transport: talks only to the MockMate account server, which
    // holds the shared Composio project key. The desktop never sees that key.
    composioAdapter: createComposioBackendAdapter({
      baseUrl: API_BASE,
      getToken: () => readSessionToken(),
    }),
  })
  return connectorGateway
}
// Connector identity: local-fork tokens verify locally and are re-checked
// against the account service (revocation); hosted-managed tokens are signed
// by the hosted backend, so identity comes from that server's /auth/me
// response (which it only returns after validating the token itself). The
// unverified `sub` claim is never trusted. See electron/connector-owner.cjs.
const connectorOwner = createConnectorOwnerResolver({
  readSnapshot: () => {
    const bytes = fs.readFileSync(AUTH_TOKEN_FILE())
    return { bytes, token: readAuthToken(bytes) }
  },
  verifyLocal: token => {
    const decoded = jwt.verify(token, getJwtSecret(), { algorithms: ['HS256'] })
    if (!/^[a-zA-Z0-9._-]{1,160}$/.test(String(decoded.sub || ''))) throw new Error('Invalid signed account identity')
    return String(decoded.sub)
  },
  fetchIdentity: async token => {
    const status = await fetch((API_BASE.endsWith('/') ? API_BASE.slice(0, -1) : API_BASE) + '/auth/me', {
      headers: { Authorization: 'Bearer ' + token },
      signal: AbortSignal.timeout(5000),
      redirect: 'error',
    })
    if (!status.ok) return null
    return status.json()
  },
})
function connectorSender(event) {
  return isTrustedAppSender(event)
}
ipcMain.handle('connector-request', async (event, payload = {}) => {
  if (!connectorSender(event)) return { ok: false, error: 'Connector request denied to untrusted window' }
  if (!payload || typeof payload !== 'object' || Buffer.byteLength(JSON.stringify(payload)) > 16000)
    return { ok: false, error: 'Invalid connector request' }
  try {
    const owner = await connectorOwner()
    const gateway = getConnectorGateway()
    const { op, provider, accountId, flowId, clientId, clientSecret, privateRepos, sourceId,
      query, cursor, importId, sha256, enabled, manual } = payload
    let data
    switch (op) {
      case 'status': data = gateway.state(owner); break
      case 'github-start': data = await gateway.startGithub(owner, clientId, { privateRepos }); break
      case 'google-start': data = await gateway.startGoogle(owner, provider, clientId, clientSecret); break
      case 'composio-start': data = await gateway.startComposio(owner); break
      case 'flow-status': data = await gateway.pollFlow(owner, flowId); break
      case 'flow-cancel': data = gateway.cancelFlow(owner, flowId); break
      case 'verify-account': data = await gateway.verifyAccount(owner, provider, accountId); break
      case 'switch': data = gateway.setActive(owner, provider, accountId); break
      case 'disconnect': data = await gateway.removeAccount(owner, provider, accountId); break
      case 'list-sources': data = await gateway.listSources(owner, provider, accountId, query, cursor); break
      case 'read-source': data = await gateway.readSource(owner, provider, accountId, sourceId); break
      case 'subscribe': data = gateway.subscribe(owner, { importId, provider, accountId, sourceId, sha256, autoSync: enabled === true }); break
      case 'sync-enable': data = gateway.setSync(owner, importId, enabled); break
      case 'unsubscribe': data = gateway.unsubscribe(owner, importId); break
      case 'sync': {
        const startedAt = Date.now()
        data = { ...await gateway.syncNow(owner, { manual: manual === true,
          importId: typeof importId === 'string' && importId ? importId : null }), owner }
        diag('connectors', 'sync_pass_completed', {
          checked: data.checked || 0, failures: data.failures?.length || 0,
          updates: data.updates?.length || 0, deferred: data.deferred || 0,
          manual: manual === true, durationMs: Date.now() - startedAt,
        })
        break
      }
      case 'sync-ack': data = gateway.acknowledgeSync(owner, importId, sha256); break
      case 'sync-apply-failed': data = gateway.reportApplyFailure(owner, importId, sha256); break
      case 'purge': data = gateway.purgeOwner(owner); break
      default: throw new Error('Unsupported connector operation')
    }
    return { ok: true, data }
  } catch (error) {
    // Never include provider tokens, authentication codes or raw response payloads.
    diag('connectors', 'operation_failed', { operation: String(payload.op || '').slice(0, 32),
      errorCode: 'connector_operation_failed' }, 'warn')
    return { ok: false, error: error?.message || 'Connector operation failed' }
  }
})
ipcMain.handle('connector-set-live', (event, enabled) => {
  if (!connectorSender(event)) return { ok: false }
  try { getConnectorGateway().setLivePaused(enabled); return { ok: true } }
  catch { return { ok: false } }
})
async function pollApprovedConnectorSources() {
  if (!mainWindow || mainWindow.isDestroyed()) return
  try {
    const owner = await connectorOwner()
    const startedAt = Date.now()
    const result = await getConnectorGateway().syncNow(owner)
    diag('connectors', 'sync_pass_completed', {
      checked: result.checked || 0, failures: result.failures?.length || 0,
      updates: result.updates?.length || 0, deferred: result.deferred || 0,
      manual: false, durationMs: Date.now() - startedAt,
    })
    if (result.updates?.length || result.failures?.length) {
      mainWindow.webContents.send('connector-sync', { owner, ...result })
    }
  } catch { /* logged-in account may be absent; no background network request */ }
}
app.whenReady().then(() => {
  const timer = setInterval(pollApprovedConnectorSources, 15 * 60 * 1000)
  timer.unref?.()
  app.once('will-quit', () => {
    clearInterval(timer)
    try { connectorGateway?.close() } catch {}
  })
}).catch(() => {})

// Auth API base URL for the renderer (env-configurable; local fork by default).
ipcMain.on('get-api-base', e => { e.returnValue = API_BASE })
ipcMain.on('hide-window', () => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.hide() })
// Pin: stay above Zoom/Meet when switching windows. Unpin: hide when MockMate loses focus.
ipcMain.on('set-pin', (_, on) => {
  pinnedState = !!on
  if (!mainWindow || mainWindow.isDestroyed()) return
  try {
    if (on) {
      mainWindow.setAlwaysOnTop(true, 'screen-saver')
      mainWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
    } else {
      // Stay floating lightly so the pill can remain visible; blur collapses instead of closing.
      mainWindow.setAlwaysOnTop(true, 'floating')
      try { mainWindow.setVisibleOnAllWorkspaces(false) } catch {}
    }
  } catch {}
})
ipcMain.handle('get-pin', () => pinnedState)
// Click-through: forward mouse events to apps underneath; report the actual main-process
// result so the renderer can roll its toggle back instead of claiming a state IPC could not apply.
ipcMain.handle('set-click-through', (_, on) => {
  if (!mainWindow || mainWindow.isDestroyed()) return { ok: false, error: 'Overlay window is unavailable.' }
  if (on && !clickThroughRecoveryRegistered) {
    return { ok: false, error: 'Alt+C recovery shortcut is unavailable, so click-through was left off.' }
  }
  try {
    clickThroughForcedOff = !on
    if (on) mainWindow.setIgnoreMouseEvents(true, { forward: true })
    else mainWindow.setIgnoreMouseEvents(false)
    return { ok: true, enabled: !!on }
  } catch (e) {
    clickThroughForcedOff = true
    diag('overlay', 'click_through_apply_failed', { enabled: !!on, error: e?.message || 'unknown' }, 'error')
    return { ok: false, error: e?.message || 'Could not change click-through.' }
  }
})
// Fine-grained region control while click-through is ON (hover interactive chrome → accept hits).
ipcMain.handle('set-ignore-mouse-events', (_, { ignore, forward } = {}) => {
  if (!mainWindow || mainWindow.isDestroyed()) return { ok: false, error: 'Overlay window is unavailable.' }
  if (ignore && clickThroughForcedOff) return { ok: false, error: 'Click-through is off; enable it again before forwarding mouse events.' }
  try {
    if (ignore) mainWindow.setIgnoreMouseEvents(true, { forward: forward !== false })
    else mainWindow.setIgnoreMouseEvents(false)
    return { ok: true, ignored: !!ignore }
  } catch (e) {
    diag('overlay', 'mouse_region_apply_failed', { ignore: !!ignore, error: e?.message || 'unknown' }, 'error')
    return { ok: false, error: e?.message || 'Could not change mouse handling.' }
  }
})
// Read the native DIP size so page zoom cannot make a dashboard resize jump.
ipcMain.on('get-window-size', event => {
  const bounds = mainWindow && !mainWindow.isDestroyed() ? mainWindow.getBounds() : null
  event.returnValue = bounds ? { width: bounds.width, height: bounds.height } : null
})
ipcMain.on('window-drag', (_, delta) => {
  if (!mainWindow || mainWindow.isDestroyed()) return
  const moveX = Number.isFinite(delta?.dx) ? Math.round(delta.dx) : 0
  const moveY = Number.isFinite(delta?.dy) ? Math.round(delta.dy) : 0
  if (!moveX && !moveY) return
  if (lastWindowMode === 'pill') {
    // A pill remains a pill while it is repositioned, so late resize events are still ignored.
    // The badge stays exactly PILL_SIZE while it is dragged. Never move with
    // setPosition here: on Windows a non-resizable window re-applies min/max from its
    // observed bounds on every move, so a phantom strip would accumulate into a
    // growing opaque rectangle around the badge (electron#41190, electron#13043).
    const { bounds, drifted, observed } = pillDragBounds(mainWindow.getBounds(), moveX, moveY)
    if (drifted) diag('window', 'pill_geometry_corrected', { observed, target: PILL_SIZE }, 'warn')
    try { mainWindow.setBounds(bounds) } catch {}
  } else if (moveX || moveY) {
    const bounds = mainWindow.getBounds()
    const x = bounds.x + moveX, y = bounds.y + moveY
    // Moving out of the camera dock also restores the normal size in the same native update.
    if (lastWindowMode === 'teleprompter') {
      exitTeleprompter({ ...bounds, x, y })
      return
    }
    try { mainWindow.setPosition(x, y) } catch {}
    if (lastWindowMode == null) lastWindowMode = 'overlay'
  }
  syncOverlayShortcuts()
})
ipcMain.on('window-resize', (_, size) => {
  if (!mainWindow || mainWindow.isDestroyed()) return
  // The pill has fixed geometry. A stale pointer-resize event must never turn the
  // 72×72 badge into an expanding transparent/black window while it is dragged.
  if (lastWindowMode === 'pill') return
  if (!Number.isFinite(size?.w) || !Number.isFinite(size?.h)) return
  const w = Math.max(MIN_OVERLAY_WIDTH, Math.round(size.w))
  const h = Math.max(MIN_OVERLAY_HEIGHT, Math.round(size.h))
  const dx = Number.isFinite(size.dx) ? Math.round(size.dx) : 0
  const dy = Number.isFinite(size.dy) ? Math.round(size.dy) : 0
  try {
    const current = mainWindow.getBounds()
    const position = { x: current.x + dx, y: current.y + dy }
    if (lastWindowMode === 'app') {
      if (dx || dy) mainWindow.setBounds({ ...position, width: w, height: h })
      else mainWindow.setSize(w, h)
      return
    }
    const bounds = fitOverlayBounds(position, { w, h }, activeDisplayWorkArea(mainWindow, current))
    mainWindow.setBounds(bounds)
    if (lastWindowMode !== 'teleprompter') {
      lastWindowMode = 'overlay'
      if (lastOverlaySize.w !== bounds.width || lastOverlaySize.h !== bounds.height) {
        lastOverlaySize = { w: bounds.width, h: bounds.height }
        mainWindow.webContents.send('overlay-command', { type: 'overlay-size', width: bounds.width, height: bounds.height })
      }
    }
  } catch {}
  syncOverlayShortcuts()
})
// Switch between the full windowed dashboard ('app'), compact overlay ('overlay'),
// top-center camera anchor ('teleprompter'), and minimized badge ('pill').
ipcMain.on('set-window-mode', (_, mode, requestedSize) => {
  if (!mainWindow || mainWindow.isDestroyed()) return
  if (mode === 'overlay' && requestedSize != null) lastOverlaySize = normalizeOverlaySize(requestedSize)
  // Reassert expanded constraints without resetting user bounds on page navigation.
  if (mode === 'app') {
    clickThroughForcedOff = true
    mainWindow.setIgnoreMouseEvents(false)
  }
  if (mode === lastWindowMode && mode === 'app') {
    prepareWindowMode(mainWindow, 'app')
    return
  }
  suppressBlurHide(900)
  lastWindowMode = mode
  syncOverlayShortcuts()
  try {
    if (mode === 'pill') {
      applyPillGeometry()
    } else if (mode === 'teleprompter') {
      applyTeleprompterGeometry()
    } else if (mode === 'app') {
      prepareWindowMode(mainWindow, 'app')
      const area = activeDisplayWorkArea(mainWindow)
      const w = Math.min(1200, area.width - 80), h = Math.min(760, area.height - 80)
      const x = area.x + Math.max(0, Math.round((area.width - w) / 2))
      const y = area.y + Math.max(0, Math.round((area.height - h) / 2))
      mainWindow.setBounds({ x, y, width: w, height: h })
    } else {
      applyNormalOverlayGeometry()
    }
  } catch {}
})
// MERGE the submitted keys into the existing .env (so adding one key never wipes
// the others). Only non-empty incoming values overwrite; everything else is kept.

// Phase 6 — append privacy-safe session metrics (JSONL) under userData. Renderer must
// never send transcript/resume text; main still drops oversized / suspicious payloads.
ipcMain.handle('append-session-metrics', async (_, row) => {
  try {
    if (!row || typeof row !== 'object') return { ok: false, error: 'bad row' }
    const raw = JSON.stringify(row)
    if (raw.length > 4000) return { ok: false, error: 'row too large' }
    if (/resume|transcript|fullAnswer|sampleAnswer/i.test(raw) && /:"[^"]{80,}"/.test(raw)) {
      return { ok: false, error: 'possible PII' }
    }
    const f = path.join(app.getPath('userData'), 'session-metrics.jsonl')
    fs.mkdirSync(path.dirname(f), { recursive: true })
    try {
      const stat = await fs.promises.stat(f).catch(() => null)
      if (stat?.size > 2 * 1024 * 1024) await fs.promises.rename(f, `${f}.1`).catch(() => {})
      await fs.promises.appendFile(f, raw + '\n', { mode: 0o600 })
    } catch (e) { return { ok: false, error: e.message } }
    return { ok: true }
  } catch (e) { return { ok: false, error: e.message } }
})

// General production diagnostics: renderer sends metadata-only batches; main performs another
// redaction pass, buffers writes, rotates at 5 MB, and never blocks the interview path.
ipcMain.handle('append-diagnostics', (event, rows) => {
  if (!connectorSender(event)) return { ok: false, error: 'Untrusted diagnostics writer' }
  try { diagnostics?.ingest(rows); return { ok: true } }
  catch (e) { return { ok: false, error: e.message } }
})

ipcMain.handle('export-diagnostics', async () => {
  try {
    const defaultPath = path.join(app.getPath('downloads'), `MockMate-Diagnostics-${Date.now()}.jsonl`)
    const picked = await dialog.showSaveDialog(mainWindow || undefined, {
      title: 'Export MockMate diagnostics', defaultPath,
      filters: [{ name: 'MockMate diagnostic bundle', extensions: ['jsonl'] }],
    })
    if (picked.canceled || !picked.filePath) return { ok: false, canceled: true }
    const result = await diagnostics?.exportTo(picked.filePath)
    diag('diagnostics', 'exported', { files: result?.files || 0 })
    return { ok: true, ...result }
  } catch (e) { return { ok: false, error: e.message } }
})

ipcMain.handle('clear-diagnostics', async () => {
  try { await diagnostics?.clear(); diag('diagnostics', 'cleared'); return { ok: true } }
  catch (e) { return { ok: false, error: e.message } }
})

ipcMain.handle('read-operations-summary', async (event, payload = {}) => {
  if (!connectorSender(event)) return { ok: false, error: 'Untrusted operations reader' }
  const scope = String(payload?.scope || '')
  if (!/^[a-zA-Z0-9._-]{1,160}$/.test(scope))
    return { ok: false, error: 'Invalid account scope' }
  try {
    let tokenBytes
    if (scope !== 'guest') {
      // Cross-account isolation comes from the signed and live-verified identity,
      // never from a renderer-provided scope or an obsolete sessionStorage value.
      tokenBytes = fs.readFileSync(AUTH_TOKEN_FILE())
      const verified = await connectorOwner()
      if (scope !== verified) return { ok: false, error: 'Account switched; reload this view' }
    }
    const data = await diagnostics?.readOperations(scope)
    if (!connectorSender(event) || (tokenBytes && !tokenBytes.equals(fs.readFileSync(AUTH_TOKEN_FILE())))) {
      return { ok: false, error: 'Account switched; reload this view' }
    }
    return { ok: true, data }
  } catch {
    return { ok: false, error: 'Verify your current sign-in to view account-specific operational history' }
  }
})

ipcMain.handle('abl-policy-local', async (event, payload = {}) => {
  if (!connectorSender(event)) return { ok: false, error: 'Untrusted policy request' }
  if (!payload || typeof payload !== 'object') return { ok: false, error: 'Invalid policy request' }
  try {
    const { loadAblSpec } = await import('../backend/src/abl.js')
    if (payload.op === 'read') {
      // The desktop's local spec is a starting point, not proof that a hosted
      // backend uses the same revision. The schema forbids credentials.
      return { ok: true, data: { text: JSON.stringify(loadAblSpec({ force: true }), null, 2),
        source: process.env.MOCKMATE_ABL_PATH ? 'operator_override' : 'bundled_default' } }
    }
    if (payload.op === 'preview') {
      if (typeof payload.text !== 'string' || Buffer.byteLength(payload.text) > 128 * 1024)
        return { ok: false, error: 'Policy proposal must be JSON no larger than 128 KiB' }
      const { previewAblRevision } = await import('../backend/src/ablRevisions.js')
      return { ok: true, data: previewAblRevision(payload.text) }
    }
    return { ok: false, error: 'Unsupported read-only policy operation' }
  } catch (error) {
    // Never echo or log the submitted policy body or a provider credential.
    return { ok: false, error: String(error?.message || 'Policy validation failed').slice(0, 180) }
  }
})

ipcMain.handle('read-session-metrics-summary', () => {
  try {
    const f = path.join(app.getPath('userData'), 'session-metrics.jsonl')
    if (!fs.existsSync(f)) return { sessions: 0 }
    const stat = fs.statSync(f)
    const bytes = Math.min(stat.size, 2 * 1024 * 1024)
    const buffer = Buffer.alloc(bytes)
    const fd = fs.openSync(f, 'r')
    try { fs.readSync(fd, buffer, 0, bytes, Math.max(0, stat.size - bytes)) } finally { fs.closeSync(fd) }
    const rows = buffer.toString('utf8').split(/\r?\n/).filter(Boolean).slice(-1000)
      .map(line => { try { return JSON.parse(line) } catch { return null } }).filter(Boolean)
    const sessions = rows.filter(r => r.type === 'session_end').slice(-30)
    const avg = key => {
      const vals = sessions.map(s => Number(s[key])).filter(Number.isFinite)
      return vals.length ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) : null
    }
    return {
      sessions: sessions.length,
      avgTtftMs: avg('ttftAvgMs'),
      avgCommitMs: avg('avgTimeToCommitMs'),
      avgSttConfidence: (() => {
        const vals = sessions.map(s => Number(s.avgSttConfidence)).filter(Number.isFinite)
        return vals.length ? Number((vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(3)) : null
      })(),
      sttReconnects: sessions.reduce((n, s) => n + (Number(s.sttReconnects) || 0), 0),
      incompleteStreams: sessions.reduce((n, s) => n + (Number(s.incompleteStreams) || 0), 0),
      degradedSttFinals: sessions.reduce((n, s) => n + (Number(s.degradedSttFinals) || 0), 0),
    }
  } catch (e) { return { sessions: 0, error: e.message } }
})

ipcMain.handle('write-env', (event, content) => {
  if (!isTrustedAppSender(event, { allowSetup: true })) return { ok: false, code: 'untrusted_sender' }
  try {
    // Write encrypted userData/.env.enc when safeStorage works (Phase 4). Never write the
    // project-root .env in dev — Vite would restart mid-session. Bundled keys stay hand-edited.
    const existing = parseEnvText(readUserEnvText())
    const incoming = parseEnvText(content)
    const ALLOWED = /(_API_KEY|_MODEL|_BASE_URL|_APP_ID|_APP_KEY)$/
    const next = { ...existing }
    for (const [k, v] of Object.entries(incoming)) if (v && ALLOWED.test(k)) next[k] = v
    const merged = Object.entries(next).map(([k, v]) => `${k}=${v}`).join('\n') + '\n'
    const { encrypted } = writeUserEnvText(merged)
    // Do not expose a rejected write through process.env while the IPC call
    // reports failure. Publish only after encrypted persistence succeeds.
    for (const [k, v] of Object.entries(incoming)) if (v && ALLOWED.test(k)) process.env[k] = v
    return { ok: true, encrypted }
  } catch (e) { return { ok: false, error: e.message } }
})
ipcMain.handle('remove-provider-key', (event, provider) => {
  if (!isTrustedAppSender(event, { allowSetup: true })) return { ok: false, code: 'untrusted_sender' }
  const keysByProvider = {
    openai: ['OPENAI_API_KEY', 'OPENAI_MODEL', 'OPENAI_GPT5_MODEL', 'OPENAI_MINI_MODEL', 'OPENAI_MAX_MODEL', 'OPENAI_BALANCED_MODEL', 'OPENAI_FAST_MODEL'],
    anthropic: ['ANTHROPIC_API_KEY', 'ANTHROPIC_FABLE_MODEL', 'ANTHROPIC_OPUS_MODEL', 'ANTHROPIC_SONNET_MODEL', 'ANTHROPIC_SONNET5_MODEL', 'ANTHROPIC_HAIKU_MODEL'],
    gemini: ['GEMINI_API_KEY', 'GEMINI_MODEL', 'GEMINI_3_MODEL', 'GEMINI_FLASH_LITE_MODEL'],
    groq: ['GROQ_API_KEY', 'GROQ_MODEL', 'GROQ_VISION_MODEL'],
    cerebras: ['CEREBRAS_API_KEY', 'CEREBRAS_MODEL'],
    openrouter: ['OPENROUTER_API_KEY', 'OPENROUTER_MODEL'],
    deepgram: ['DEEPGRAM_API_KEY'],
    openai_model: ['OPENAI_MODEL', 'OPENAI_GPT5_MODEL', 'OPENAI_MINI_MODEL', 'OPENAI_MAX_MODEL', 'OPENAI_BALANCED_MODEL', 'OPENAI_FAST_MODEL'],
    groq_vision: ['GROQ_VISION_MODEL'],
    custom_vision: ['VISION_API_KEY', 'VISION_MODEL', 'VISION_BASE_URL'],
    adzuna: ['ADZUNA_APP_ID', 'ADZUNA_APP_KEY'],
  }
  const keys = keysByProvider[String(provider || '').toLowerCase()]
  if (!keys) return { ok: false, error: 'Unknown provider' }
  try {
    const existing = parseEnvText(readUserEnvText())
    for (const key of keys) delete existing[key]
    const merged = Object.entries(existing).map(([k, v]) => `${k}=${v}`).join('\n') + '\n'
    const { encrypted } = writeUserEnvText(merged)
    for (const key of keys) delete process.env[key]
    return { ok: true, encrypted }
  } catch (e) { return { ok: false, error: e.message } }
})
// Apply freshly-saved keys WITHOUT relaunching the app. Relaunch was the old way
// (app.relaunch + app.exit), but in dev `concurrently -k` kills Vite the instant
// Electron exits, so the relaunched window loaded a dead :5174 → blank screen.
// It also races the single-instance lock in prod. Instead we transition live:
// writeEnv already pushed the keys into process.env, so we just open the overlay
// (first run) or restart the API server (keys changed while running).
let keyApplyQueue = Promise.resolve()
async function applySavedKeys() {
  if (quitDrainStarted) return { ok: false, error: 'MockMate is closing.' }
  loadEnv()   // safety net: make sure file values are in process.env
  if (!mainWindow || mainWindow.isDestroyed()) {
    const ready = createMainWindow()
    launchTrayAndShortcuts()
    setupAutoUpdate()
    const result = await ready
    if (!result.ok) return result
  } else if (apiServer) {
    // The local service read its environment at launch. Wait for the old process
    // to exit and release :3002 before probing that port for its replacement.
    const previousApiServer = apiServer
    const stopped = await stopServiceAndWait(previousApiServer, { timeoutMs: 5_000 })
    const released = stopped.type === 'exited' || stopped.type === 'not_running'
    diag('api', 'service_stopped_for_key_reload', { result: stopped.type }, released ? 'info' : 'warn')
    if (quitDrainStarted) return { ok: false, error: 'MockMate is closing.' }
    if (!released) return { ok: false, error: 'The local API service did not stop cleanly. Retry or reopen MockMate.' }
    // Keep the renderer mounted so it can receive the result and refresh provider status.
    const result = await startApiServer(undefined, { recoverable: true })
    if (!result.ok) return result
  } else {
    mainWindow.webContents.reload()   // dev: server is separate; just refresh providers
  }
  if (setupWindow && !setupWindow.isDestroyed()) setupWindow.close()
  return { ok: true }
}
ipcMain.handle('apply-keys', event => {
  if (!isTrustedAppSender(event, { allowSetup: true })) return { ok: false, code: 'untrusted_sender' }
  const applied = keyApplyQueue.then(applySavedKeys)
  keyApplyQueue = applied.catch(() => {})
  return applied
})
// Kept for compatibility; no longer used by the setup flow.
ipcMain.handle('relaunch-app', event => {
  if (!isTrustedAppSender(event, { allowSetup: true })) return { ok: false, code: 'untrusted_sender' }
  app.relaunch(); app.exit(0)
})
// Open a billing URL in the user's default browser. Scoped to HTTPS Stripe hosts only — the URL
// comes from the backend, so an allowlist prevents a spoofed/compromised backend from launching an
// arbitrary link. Allowlisted destinations: Stripe (billing) + GitHub (manual update download).
// Strict URL validation lives in bootstrap.cjs (the process-wide navigation policy);
// same rule as the shell.openExternal guard so IPC and navigation can never diverge.
const { externalNavigationAllowed } = require('./bootstrap.cjs')
ipcMain.handle('open-external', async (_e, url) => {
  if (typeof url !== 'string' || !externalNavigationAllowed(url)) return { ok: false, error: 'That external URL is not allowed.' }
  try {
    await shell.openExternal(url)
    return { ok: true }
  } catch (e) {
    diag('navigation', 'open_external_failed', { error: e?.message || 'unknown' }, 'warn')
    return { ok: false, error: e?.message || 'Could not open the external URL.' }
  }
})
// Open the API-key setup window on demand (e.g. "Add API keys" from the overlay).
ipcMain.handle('open-key-setup', () => { if (!setupWindow) createSetupWindow(); else setupWindow.focus(); return { ok: true } })
