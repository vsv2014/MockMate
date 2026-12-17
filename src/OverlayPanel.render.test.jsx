import React from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { OverlayPanel } from './components/OverlayPanel.jsx'

describe('readable Live overlay chrome', () => {
  it('keeps content opaque and places optional settings behind a named toggle', () => {
    const html = renderToString(<OverlayPanel panelSize={{ w: 320, h: 240 }} opacity={0.35}
      onOpacity={() => {}} onMinimize={() => {}} onClose={() => {}} confirmClose
      extra={<span>Listening</span>}>
      <p>Practice answer</p>
    </OverlayPanel>)
    expect(html).toContain('class="mm-overlay-frame"')
    expect(html).not.toMatch(/(?:;|")opacity:0\.35(?:;|")/)
    expect(html).toMatch(/aria-label="Panel options"[^>]*aria-expanded="false"/)
    expect(html).toContain('aria-label="End interview"')
    expect(html).toMatch(/aria-label="Panel options" hidden="" class="mm-overlay-settings"/)
  })

  it('offers the collapsed badge as a keyboard-named restore control', () => {
    const html = renderToString(<OverlayPanel minimized onMinimize={() => {}} />)
    expect(html).toContain('aria-label="Expand MockMate"')
    expect(html).toContain('class="mm-overlay-badge"')
  })

  it('keeps a visible recording indicator on the minimized badge', () => {
    const html = renderToString(<OverlayPanel minimized recordingIndicator onMinimize={() => {}} />)
    expect(html).toContain('aria-label="Expand MockMate — local recording active; no participant notification is sent"')
    expect(html).toContain('aria-label="Local recording active; MockMate sends no participant notification"')
    expect(html).toContain('no recording notification is sent to participants')
    expect(html).toContain('background:#ef4444')
  })

  it('places session settings under the shared panel options even without native window controls', () => {
    const html = renderToString(<OverlayPanel panelSize={{ w: 240, h: 180 }}
      options={<label>Answer length<select><option>Balanced</option></select></label>}>
      <p>Live feed</p>
    </OverlayPanel>)
    expect(html).toMatch(/aria-label="Panel options"[^>]*aria-expanded="false"/)
    expect(html).toMatch(/class="mm-overlay-settings"[^>]*><label>Answer length/)
  })
})
