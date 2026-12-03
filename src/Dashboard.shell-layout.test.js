import { describe, expect, it } from 'vitest'
import React from 'react'
import { renderToString } from 'react-dom/server'
import { AppShell, SessionsTable } from './Dashboard.jsx'

describe('full-window workspace navigation', () => {
  it('reserves a full icon column and keeps labels separate', () => {
    const html = renderToString(React.createElement(AppShell, {
      active: 'ready-room',
      auth: { guest: true },
      stealth: true,
      onNav: () => {},
      onStealth: () => {},
      onMinimize: () => {},
      onClose: () => {},
    }, React.createElement('div', null, 'Content area')))
    expect(html).toContain('aria-label="Ready Room"')
    expect(html).toMatch(/<nav[^>]*aria-label="Workspace"/)
    expect(html).toMatch(/aria-label="Ready Room" aria-current="page"/)
    expect(html).toContain('aria-controls="workspace-navigation"')
    expect(html).toContain('Interview Kits')
    expect(html).toContain('Content area')
    expect(html).toContain('min-width:30px')
    expect(html).toContain('flex-shrink:0')
    expect(html).not.toContain('width:18px;text-align:center')
  })

  it('uses the saved Kit name to identify practice feedback in Sessions', () => {
    const html = renderToString(React.createElement(SessionsTable, {
      sessions: [{ id: 'practice-1', label: 'Company · Platform Engineer', kitSnapshot: { name: 'Final round practice' }, ts: 0 }],
    }))
    expect(html).toContain('aria-label="Open session Final round practice"')
    expect(html).toContain('Company · Platform Engineer')
  })
})
