import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import vm from 'node:vm'
import {
  prepareWindowMode, pillDragBounds, normalizeOverlaySize, expandedOverlaySize, fitOverlayBounds,
  MIN_OVERLAY_WIDTH, MIN_OVERLAY_HEIGHT, PILL_SIZE,
} from './window-mode.cjs'

const readSource = url => fs.readFileSync(url, 'utf8').replace(/\r\n/g, '\n')

function nativeWindow() {
  return {
    min: [280, 180], max: [0, 0], size: [1200, 760], position: [0, 0],
    isDestroyed: () => false, isVisible: () => true,
    setMinimumSize(w, h) { this.min = [w, h] },
    setMaximumSize(w, h) { this.max = [w, h] },
    setBounds(bounds) {
      this.position = [bounds.x, bounds.y]
      // Windows keeps a phantom strip on small transparent windows: model a host that
      // honours the size but never reports less than the requested minimum.
      this.size = [Math.max(bounds.width, this.min[0]), Math.max(bounds.height, this.min[1])]
    },
    setSize(w, h) { this.size = [Math.max(w, this.min[0]), Math.max(h, this.min[1])] },
    getBounds() { return { x: this.position[0], y: this.position[1], width: this.size[0], height: this.size[1] } },
    setResizable(value) { this.resizable = value },
    setHasShadow(value) { this.shadow = value },
    setBackgroundColor(value) { this.background = value },
    setIgnoreMouseEvents(value) { this.clickThrough = value },
    setPosition(x, y) { this.position = [x, y] },
    setAlwaysOnTop() {},
  }
}

const primary = { x: 0, y: 0, width: 1920, height: 1080 }

function runGeometry(lastWindowMode, lastOverlaySize, matchDisplay = () => primary) {
  const main = readSource(new URL('./main.cjs', import.meta.url))
  const helpers = main.slice(main.indexOf('function activeDisplayWorkArea('), main.indexOf('// Auth/SaaS backend.'))
  const handlers = main.slice(main.indexOf("ipcMain.on('window-drag'"), main.indexOf('// MERGE the submitted keys'))
  const win = nativeWindow()
  const commands = []
  win.webContents = { send: (_channel, cmd) => commands.push(cmd) }
  const events = new Map()
  const scope = {
    mainWindow: win, lastWindowMode, lastOverlaySize, clickThroughForcedOff: false,
    normalizeOverlaySize, fitOverlayBounds, pillDragBounds, MIN_OVERLAY_WIDTH, MIN_OVERLAY_HEIGHT, PILL_SIZE,
    prepareWindowMode: (w, mode) => prepareWindowMode(w, mode, 'win32'),
    ipcMain: { on: (name, handler) => events.set(name, handler) },
    screen: { getDisplayMatching: bounds => ({ workArea: matchDisplay(bounds) }), getPrimaryDisplay: () => ({ workArea: primary }) },
    suppressBlurHide() {}, syncOverlayShortcuts() {}, diag() {},
  }
  vm.runInNewContext(`${helpers}\n${handlers}`, scope)
  return { win, scope, commands, send: (name, ...args) => events.get(name)({}, ...args) }
}

function runCollapse(win) {
  const main = readSource(new URL('./main.cjs', import.meta.url))
  const collapse = main.slice(main.indexOf('function applyPillGeometry()'), main.indexOf('function applyTeleprompterGeometry()'))
  const scope = {
    mainWindow: win, prepareWindowMode: (w, mode) => prepareWindowMode(w, mode, 'win32'), PILL_SIZE,
    activeDisplayWorkArea: () => ({ x: 0, y: 0, width: 1920, height: 1080 }),
    pinnedState: true, lastWindowMode: 'app', syncOverlayShortcuts() {}, diag() {},
  }
  vm.runInNewContext(collapse + '\napplyPillGeometry()', scope)
  return win
}

describe('native collapse constraints', () => {
  it('shrinks the actual collapse path despite a dashboard minimum size', () => {
    const win = runCollapse(nativeWindow())
    expect(win.size).toEqual([72, 72])
    expect(win.resizable).toBe(false)
    expect(win.background).toBe('#00000000')
    expect(win.shadow).toBe(false)
    expect(win.clickThrough).toBe(false)
  })

  it('pins the collapsed badge with a maximum size, then clears it when expanding', () => {
    const win = nativeWindow()
    prepareWindowMode(win, 'pill', 'win32')
    // A maximum of exactly PILL_SIZE is what stops Windows from growing the window
    // while the badge is dragged.
    expect(win.max).toEqual([PILL_SIZE, PILL_SIZE])
    for (const mode of ['app', 'overlay', 'teleprompter']) {
      prepareWindowMode(win, mode, 'win32')
      // (0, 0) is Electron's documented "no maximum" default.
      expect(win.max).toEqual([0, 0])
      expect(win.min).toEqual([240, 180])
    }
  })

  it.each(['app', 'overlay', 'teleprompter'])('restores usable %s sizing after collapse', mode => {
    const win = nativeWindow()
    prepareWindowMode(win, 'pill', 'win32')
    win.setSize(72, 72)
    prepareWindowMode(win, mode, 'win32')
    win.setBounds({ x: 0, y: 0, width: 300, height: 360 })
    expect(win.size).toEqual([300, 360])
    expect(win.min).toEqual([240, 180])
    expect(win.resizable).toBe(true)
  })

  it('keeps Linux opaque while removing the oversized backing window', () => {
    const win = nativeWindow()
    prepareWindowMode(win, 'pill', 'linux')
    win.setBounds({ x: 0, y: 0, width: 72, height: 72 })
    expect(win.size).toEqual([72, 72])
    expect(win.background).toBe('#08090e')
  })

  it('never feeds an observed (phantom) size back into the badge bounds', () => {
    // A 72×72 badge the OS reports as 72×76 (electron#41190 phantom strip).
    const phantom = { x: 100, y: 40, width: 72, height: 76 }
    const { bounds, drifted, observed } = pillDragBounds(phantom, 12, -3)
    expect(bounds).toEqual({ x: 112, y: 37, width: PILL_SIZE, height: PILL_SIZE })
    expect(drifted).toBe(true)
    expect(observed).toEqual({ width: 72, height: 76 })

    // Repeated drags cannot accumulate: the input is always the observed bounds.
    let current = phantom
    for (let step = 0; step < 25; step++) {
      const next = pillDragBounds(current, 2, 2)
      expect(next.bounds.width).toBe(PILL_SIZE)
      expect(next.bounds.height).toBe(PILL_SIZE)
      current = { ...next.bounds, height: next.bounds.height + 4 }   // the OS adds its strip again
    }
    expect(current.height).toBe(PILL_SIZE + 4)
  })

  it('tolerates fractional-display rounding without reporting every drag as a correction', () => {
    for (const [width, height] of [[73, 73], [72, 73], [73, 72], [71, 72]]) {
      const next = pillDragBounds({ x: 20, y: 30, width, height }, 3, 4)
      expect(next.drifted).toBe(false)
      expect(next.bounds).toEqual({ x: 23, y: 34, width: 72, height: 72 })
    }
    expect(pillDragBounds({ width: 74, height: 72 }, 1, 0).drifted).toBe(true)
  })

  it('reports no drift for a badge the OS already sized correctly', () => {
    const { bounds, drifted } = pillDragBounds({ x: 0, y: 0, width: PILL_SIZE, height: PILL_SIZE }, 5, 5)
    expect(drifted).toBe(false)
    expect(bounds).toEqual({ x: 5, y: 5, width: PILL_SIZE, height: PILL_SIZE })
  })

  it('keeps the badge a fixed size while the drag IPC handler runs', () => {
    const main = readSource(new URL('./main.cjs', import.meta.url))
    expect(main).toContain('pillDragBounds(mainWindow.getBounds(), moveX, moveY)')
    expect(main).toContain("diag('window', 'pill_geometry_corrected'")
    expect(main).toContain("diag('window', 'pill_geometry_phantom'")
    // The pill branch must not move with setPosition: that path re-applies min/max
    // from the observed bounds and lets the artifact grow on Windows.
    const drag = main.slice(main.indexOf("ipcMain.on('window-drag'"), main.indexOf("ipcMain.on('window-resize'"))
    const pillBranch = drag.slice(drag.indexOf("if (lastWindowMode === 'pill')"), drag.indexOf('} else if (moveX || moveY)'))
    expect(pillBranch).toContain('mainWindow.setBounds(bounds)')
    expect(pillBranch).not.toContain('mainWindow.setPosition(')
  })

  it('rejects a late expanded resize after moving the pill', () => {
    const { win, scope, commands, send } = runGeometry('pill', { w: 420, h: 320 })
    runCollapse(win)
    const { x, y } = win.getBounds()
    send('window-drag', { dx: -100, dy: 50 })
    send('window-resize', { w: 900, h: 700 })
    expect(scope.lastWindowMode).toBe('pill')
    expect(win.getBounds()).toEqual({ x: x - 100, y: y + 50, width: 72, height: 72 })
    expect(commands).toEqual([])
  })
})


describe('expanded overlay restoration', () => {
  it('releases cached pill constraints after resizability changes', () => {
    const win=nativeWindow()
    prepareWindowMode(win,'pill','win32'); win.setSize(72,72)
    win.setResizable=function(value) { this.resizable=value; if(value) this.max=[...this.size] }
    win.setMinimumSize=function(w,h) { this.min=[Math.min(w,this.max[0] || Infinity),Math.min(h,this.max[1] || Infinity)] }
    prepareWindowMode(win,'overlay','win32')
    expect(win.max).toEqual([0,0]); expect(win.min).toEqual([240,180])
    const size=expandedOverlaySize({ w:72,h:72 },{ width:1920,height:1080 })
    win.setBounds({ x:0,y:0,width:size.w,height:size.h })
    expect(win.size).toEqual([600,720])
  })
  it('restores readable dimensions from a pill or undersized cached overlay', () => {
    expect(expandedOverlaySize({ w:72,h:73 },{ width:1920,height:1080 })).toEqual({ w:600,h:720 })
    expect(expandedOverlaySize({ w:72,h:640 },{ width:1920,height:1080 })).toEqual({ w:600,h:720 })
    expect(expandedOverlaySize({ w:240,h:180 },{ width:1920,height:1080 })).toEqual({ w:240,h:180 })
    expect(expandedOverlaySize({ w:420,h:320 },{ width:1920,height:1080 })).toEqual({ w:420,h:320 })
    expect(expandedOverlaySize({ w:900,h:850 },{ width:1920,height:1080 })).toEqual({ w:900,h:850 })
    expect(expandedOverlaySize({ w:900,h:850 },{ width:800,height:600 })).toEqual({ w:800,h:600 })
  })
  it('uses the actual native mode handler to expand a stale pill size', () => {
    const { win, send } = runGeometry('pill', { w: 72, h: 72 })
    runCollapse(win)
    send('set-window-mode', 'overlay', { w: 72, h: 73 })
    expect(win.size).toEqual([600,720]); expect(win.max).toEqual([0,0]); expect(win.resizable).toBe(true)
  })
  it('re-enables dashboard mouse input and resize without resetting existing app bounds', () => {
    const { win, scope, send } = runGeometry('app')
    win.size = [980, 680]
    win.resizable = false
    win.max = [72, 72]
    win.clickThrough = true
    send('set-window-mode', 'app')
    expect(win.size).toEqual([980,680])
    expect(win.resizable).toBe(true)
    expect(win.max).toEqual([0,0])
    expect(win.clickThrough).toBe(false)
    expect(scope.clickThroughForcedOff).toBe(true)
  })

  it('restores the renderer preference without rounding a normal overlay up to the default', () => {
    const app = readSource(new URL('../src/App.jsx', import.meta.url))
    const init = app.slice(app.indexOf('const [panelSize, setPanelSize]'), app.indexOf('const [opacity, setOpacity]'))
    const loadSize = raw => vm.runInNewContext(`${init}\npanelSize`, {
      useState: initialize => [initialize()], localStorage: { getItem: () => raw },
    })
    expect(loadSize('{"w":420,"h":320}')).toEqual({ w: 420, h: 320 })
    expect(loadSize('{"w":72,"h":73}')).toEqual({ w: 600, h: 720 })
    expect(loadSize(null)).toEqual({ w: 600, h: 720 })
  })

  it('persists a large normal resize and excludes camera and dashboard dimensions', () => {
    const { win, scope, commands, send } = runGeometry('overlay', { w: 420, h: 320 })
    send('window-resize', { w: 1000, h: 920 })
    expect(win.size).toEqual([1000, 920])
    expect(scope.lastOverlaySize).toEqual({ w: 1000, h: 920 })

    send('set-window-mode', 'teleprompter')
    send('window-resize', { w: 620, h: 200 })
    expect(win.size).toEqual([620, 200])
    send('set-window-mode', 'overlay')
    expect(win.size).toEqual([1000, 920])

    send('set-window-mode', 'app')
    send('window-resize', { w: 900, h: 600 })
    expect(win.size).toEqual([900, 600])
    expect(commands.filter(command => command.type === 'overlay-size')).toEqual([{ type: 'overlay-size', width: 1000, height: 920 }])
  })

  it('restores the normal overlay in the same move when dragging away from the camera', () => {
    const { win, scope, commands, send } = runGeometry('teleprompter', { w: 420, h: 320 })
    win.position = [500, 20]
    win.size = [760, 240]
    send('window-drag', { dx: 95, dy: 65 })
    expect(scope.lastWindowMode).toBe('overlay')
    expect(win.getBounds()).toEqual({ x: 595, y: 85, width: 420, height: 320 })
    expect(commands).toEqual([{ type: 'teleprompter', active: false, width: 420, height: 320 }])
  })

  it('fits the new display without overwriting a larger normal preference', () => {
    const smaller = { x: -800, y: 20, width: 800, height: 560 }
    const { win, scope, send } = runGeometry('teleprompter', { w: 1000, h: 920 }, bounds => bounds.x + bounds.width / 2 < 0 ? smaller : primary)
    win.position = [220, 20]
    win.size = [760, 240]
    send('window-drag', { dx: -900, dy: 70 })
    expect(win.getBounds()).toEqual({ x: -800, y: 20, width: 800, height: 560 })
    expect(scope.lastOverlaySize).toEqual({ w: 1000, h: 920 })
    send('window-drag', { dx: 900, dy: 0 })
    send('set-window-mode', 'overlay')
    expect(win.getBounds()).toEqual({ x: 100, y: 20, width: 1000, height: 920 })
  })

  it('bounds an explicit normal resize and reports the size applied on that display', () => {
    const area = { x: 1920, y: 80, width: 800, height: 600 }
    const { win, scope, commands, send } = runGeometry('overlay', { w: 420, h: 320 }, () => area)
    win.position = [2200, 280]
    win.size = [420, 320]
    send('window-resize', { w: 1200, h: 920 })
    expect(win.getBounds()).toEqual({ x: 1920, y: 80, width: 800, height: 600 })
    expect(scope.lastOverlaySize).toEqual({ w: 800, h: 600 })
    expect(commands).toEqual([{ type: 'overlay-size', width: 800, height: 600 }])
  })

  it('keeps a native resize when the renderer restores before processing its size event', () => {
    const { win, send } = runGeometry('app')
    const app = readSource(new URL('../src/App.jsx', import.meta.url))
    const modeCall = app.indexOf("window.electronAPI?.setWindowMode?.(mode, preference)")
    expect(modeCall).toBeGreaterThan(-1)
    const modeStart = app.lastIndexOf('  useLayoutEffect(', modeCall)
    const modeEffect = app.slice(modeStart, app.indexOf('\n\n', modeCall))
    const scope = vm.createContext({
      view: 'companion', companionPhase: 'live', showWelcome: false, minimized: false,
      panelSize: { w: 420, h: 320 }, overlayPreferenceSent: { current: false },
      stopResize: () => {},
      useLayoutEffect: effect => effect(),
      window: { electronAPI: { setWindowMode: (...args) => send('set-window-mode', ...args) } },
    })
    vm.runInContext(modeEffect, scope)
    expect(win.size).toEqual([420, 320])

    send('window-resize', { w: 920, h: 610 })
    scope.minimized = true
    vm.runInContext(modeEffect, scope)
    expect(win.size).toEqual([72, 72])
    scope.minimized = false
    vm.runInContext(modeEffect, scope)
    expect(win.size).toEqual([920, 610])
  })
})
