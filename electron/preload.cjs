// Preload for the main window — exposes a narrow IPC bridge to React.
const { contextBridge, ipcRenderer } = require('electron')

function subscribe(channel, callback, withPayload = true) {
  const handler = withPayload ? (_, payload) => callback(payload) : () => callback()
  ipcRenderer.on(channel, handler)
  return () => ipcRenderer.removeListener(channel, handler)
}

contextBridge.exposeInMainWorld('electronAPI', {
  isElectron: true,
  sessionStore: { request: payload => ipcRenderer.invoke('session-store', payload) },
  recordings: {
    request: payload => ipcRenderer.invoke('recordings', payload),
    onExportProgress: callback => subscribe('recording-export-progress', callback),
  },
  platform: process.platform,
  getAudioSources: () => ipcRenderer.invoke('get-audio-sources'),
  getWindowSize: () => ipcRenderer.sendSync('get-window-size'),
  windowDrag: (dx, dy) => ipcRenderer.send('window-drag', { dx, dy }),
  windowResize: (w, h, opts) => ipcRenderer.send('window-resize', { w, h, dx: opts?.dx || 0, dy: opts?.dy || 0 }),
  // 'app' = full windowed dashboard (large, centered); 'overlay' = compact floating panel.
  setWindowMode: (mode, size) => ipcRenderer.send('set-window-mode', mode, size),
  onScreenCaptured: cb => subscribe('screen-captured', cb),
  onMeetingDetected: cb => subscribe('meeting-detected', cb),
  getMeetingContext: () => ipcRenderer.invoke('get-meeting-context'),
  onCodingDetected: cb => subscribe('coding-detected', cb),
  captureScreen: (opts) => ipcRenderer.invoke('capture-screen', opts || {}),
  setScreenCaptureSession: state => ipcRenderer.invoke('screen-capture-session', state),
  listScreenDisplays: () => ipcRenderer.invoke('list-screen-displays'),
  excludeFromCapture: () => ipcRenderer.invoke('exclude-from-capture'),
  setContentProtection: on => ipcRenderer.invoke('set-content-protection', !!on),
  onShortcutStealth: cb => subscribe('shortcut-stealth', cb, false),
  hideWindow: () => ipcRenderer.send('hide-window'),
  setPin: on => ipcRenderer.send('set-pin', on),
  getPin: () => ipcRenderer.invoke('get-pin'),
  onBlurCollapse: cb => subscribe('blur-collapse', cb, false),
  setClickThrough: on => ipcRenderer.invoke('set-click-through', !!on),
  // Region-aware: when click-through is on, temporarily accept hits over interactive chrome.
  setIgnoreMouseEvents: (ignore, opts) => ipcRenderer.invoke('set-ignore-mouse-events', { ignore: !!ignore, forward: opts?.forward !== false }),
  onShortcutClickThroughOff: cb => subscribe('shortcut-clickthrough-off', cb, false),
  // Duo co-pilot: open/close the protected hint window + push hints into it (see main.cjs).
  setRoomActive: on => ipcRenderer.send('set-room-active', on),
  sendHint: payload => ipcRenderer.send('send-hint', payload),
  getUserDataPath: () => ipcRenderer.sendSync('get-userdata-path'),
  // Auth API base URL (env-configurable; local fork by default)
  getApiBase: () => ipcRenderer.sendSync('get-api-base'),
  // JWT storage — encrypted at rest via OS keychain in the main process. Never localStorage.
  auth: {
    getToken: () => ipcRenderer.invoke('auth-get-token'),
    setToken: token => ipcRenderer.invoke('auth-set-token', token),
    clearToken: () => ipcRenderer.invoke('auth-clear-token'),
  },
  // Auto-update toast: subscribe to progress, restart-to-install, and manual check.
  onUpdateStatus: cb => {
    let active = true
    let receivedLiveStatus = false
    const unsubscribe = subscribe('update-status', status => {
      receivedLiveStatus = true
      cb(status)
    })
    // The updater may finish checking/downloading before React mounts after auth.
    // The snapshot only fills in the initial status before the first live update.
    try {
      ipcRenderer.invoke('get-update-status').then(status => {
        if (active && !receivedLiveStatus && status) cb(status)
      }).catch(() => {})
    } catch (error) {
      unsubscribe()
      throw error
    }
    return () => {
      active = false
      unsubscribe()
    }
  },
  installUpdate: () => ipcRenderer.invoke('install-update'),
  downloadUpdate: () => ipcRenderer.invoke('download-update'),
  checkForUpdates: () => ipcRenderer.invoke('check-updates-now'),
  writeEnv: content => ipcRenderer.invoke('write-env', content),
  removeProviderKey: provider => ipcRenderer.invoke('remove-provider-key', provider),
  appendSessionMetrics: row => ipcRenderer.invoke('append-session-metrics', row),
  readSessionMetricsSummary: () => ipcRenderer.invoke('read-session-metrics-summary'),
  readOperationsSummary: scope => ipcRenderer.invoke('read-operations-summary', { scope }),
  ablPolicy: { request: payload => ipcRenderer.invoke('abl-policy-local', payload) },
  appendDiagnostics: rows => ipcRenderer.invoke('append-diagnostics', rows),
  exportDiagnostics: () => ipcRenderer.invoke('export-diagnostics'),
  clearDiagnostics: () => ipcRenderer.invoke('clear-diagnostics'),
  relaunchApp: () => ipcRenderer.invoke('relaunch-app'),
  applyKeys: () => ipcRenderer.invoke('apply-keys'),
  openKeySetup: () => ipcRenderer.invoke('open-key-setup'),
  openExternal: url => ipcRenderer.invoke('open-external', url),
  connectors: {
    request: payload => ipcRenderer.invoke('connector-request', payload),
    setLive: active => ipcRenderer.invoke('connector-set-live', active === true),
    onSync: callback => subscribe('connector-sync', callback),
  },
  // OS power / display — Live resumes AudioContext + STT after sleep/wake or monitor changes.
  onPowerEvent: cb => subscribe('power-event', cb),
  onDisplayChanged: cb => subscribe('display-changed', cb),
  onOverlayCommand: cb => subscribe('overlay-command', cb),
})
