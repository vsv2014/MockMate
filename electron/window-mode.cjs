// Apply constraints BEFORE native bounds. Otherwise Electron can retain the
// dashboard minimum size while React renders only the collapsed badge.
const PILL_SIZE = 72
const MIN_OVERLAY_WIDTH = 240
const MIN_OVERLAY_HEIGHT = 180
const DEFAULT_OVERLAY_SIZE = { w: 600, h: 720 }

// Windows-only trap this guards against:
//  - electron#41190: a small frameless *transparent* window gets a phantom strip
//    below it whose size varies with the display, so the OS window is taller than
//    what was requested.
//  - electron#13043: with `resizable: false`, Electron re-applies min/max from the
//    *observed* bounds on every move. Feeding an already-drifted size back in makes
//    the badge grow a little on each drag — the "background keeps increasing" report.
// Pinning min AND max to the badge while collapsed removes both, and pillDragBounds
// below never reads the observed size into the next bounds.
function prepareWindowMode(win, mode, platform = process.platform) {
  const pill = mode === 'pill'
  // Windows may reapply cached constraints when toggling resizability. Expand first,
  // then release the pill maximum before raising the expanded minimum.
  if (!pill) {
    win.setResizable(true)
    win.setMaximumSize(0, 0)
    win.setMinimumSize(MIN_OVERLAY_WIDTH, MIN_OVERLAY_HEIGHT)
  } else win.setMinimumSize(PILL_SIZE, PILL_SIZE)
  // (0, 0) is Electron's "no maximum" default (max_width/max_height unset — see
  // electron#33025), so leaving pill mode restores the normal, screen-bounded window.
  if (pill) win.setMaximumSize(PILL_SIZE, PILL_SIZE)
  // Expanded windows must permit native resizing; only the badge is fixed.
  if (pill) win.setResizable(false)
  win.setHasShadow(!pill)
  win.setBackgroundColor(platform === 'linux' ? '#08090e' : '#00000000')
}

/**
 * Next bounds for a collapsed badge being dragged.
 *
 * Always returns exactly `size`×`size`, computed from the requested delta only —
 * the observed width/height are never fed back into the window. The caller can log
 * `drift` to prove the OS disagreed with the requested size, which turns any future
 * "the black area grew" report into evidence instead of a guess.
 *
 * @returns {{ bounds: {x:number,y:number,width:number,height:number},
 *             drifted: boolean, observed: {width:number,height:number} }}
 */
function pillDragBounds(current = {}, dx = 0, dy = 0, size = PILL_SIZE) {
  const number = value => (Number.isFinite(Number(value)) ? Math.round(Number(value)) : 0)
  const observed = {
    width: number(current.width) || size,
    height: number(current.height) || size,
  }
  return {
    bounds: { x: number(current.x) + number(dx), y: number(current.y) + number(dy), width: size, height: size },
    // Native DIP rounding can report one extra pixel at fractional display scaling.
    drifted: Math.abs(observed.width - size) > 1 || Math.abs(observed.height - size) > 1,
    observed,
  }
}

function normalizeOverlaySize(size) {
  if (Number.isFinite(size?.w) && size.w >= MIN_OVERLAY_WIDTH
    && Number.isFinite(size?.h) && size.h >= MIN_OVERLAY_HEIGHT) {
    return { w: Math.round(size.w), h: Math.round(size.h) }
  }
  return { ...DEFAULT_OVERLAY_SIZE }
}

// Clamp the applied bounds for this screen without changing the size preference.
function expandedOverlaySize(size, area = {}) {
  const { w, h } = normalizeOverlaySize(size)
  return {
    w: Math.min(w, Math.max(MIN_OVERLAY_WIDTH, area.width || 1280)),
    h: Math.min(h, Math.max(MIN_OVERLAY_HEIGHT, area.height || 800)),
  }
}

function fitOverlayBounds(position, size, area) {
  const { w, h } = expandedOverlaySize(size, area)
  return {
    x: Math.max(area.x, Math.min(position.x, area.x + area.width - w)),
    y: Math.max(area.y, Math.min(position.y, area.y + area.height - h)),
    width: w,
    height: h,
  }
}

module.exports = {
  prepareWindowMode, pillDragBounds, normalizeOverlaySize, expandedOverlaySize, fitOverlayBounds,
  DEFAULT_OVERLAY_SIZE, MIN_OVERLAY_WIDTH, MIN_OVERLAY_HEIGHT, PILL_SIZE,
}
