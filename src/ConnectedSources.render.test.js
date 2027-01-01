import { describe, expect, it } from 'vitest'
import React from 'react'
import { renderToString } from 'react-dom/server'
import ConnectedSources, { sourceSyncHealth } from './ConnectedSources.jsx'
import { AppShell } from './Dashboard.jsx'
import { JourneyHome } from './journey/JourneyScreens.jsx'

describe('Track B Sources & ARCH navigation', () => {
  it('shows the Sources and ARCH workspace shortcut on Home', () => {
    const html = renderToString(React.createElement(JourneyHome, {
      auth: { guest: true }, onOpenSources: () => {}, kits: [], sessions: [],
    }))
    expect(html).toMatch(/<button[^>]*aria-label="Open Sources &amp; ARCH"[^>]*>Sources &amp; ARCH<\/button>/)
  })
  it('exposes a real workspace entry in desktop navigation', () => {
    const html = renderToString(React.createElement(AppShell, {
      active: 'sources', auth: { guest: true }, stealth: true,
      onNav: () => {}, onStealth: () => {}, onMinimize: () => {}, onClose: () => {},
    }, React.createElement('div', null, 'Sources workspace')))
    expect(html).toContain('aria-label="Sources &amp; ARCH"')
    expect(html).toContain('Sources workspace')
  })
  it('makes disabled-auto-sync failures, missing sources and pending manual changes visible', () => {
    expect(sourceSyncHealth({ autoSync: false, lastError: 'Network failed',
      nextRetryAt: '2026-11-10T09:00:00Z' })).toMatch(/Sync needs attention: Network failed/)
    expect(sourceSyncHealth({ autoSync: false, tombstone: true })).toMatch(/Remote source missing/)
    expect(sourceSyncHealth({ autoSync: false, pendingSha: 'a'.repeat(64) })).toMatch(/waiting for local apply/)
    expect(sourceSyncHealth({ autoSync: false })).toMatch(/manual refresh available/)
  })

  it('shows manual review, explicit consent and honest OAuth status', () => {
    const html = renderToString(React.createElement(ConnectedSources, { auth: { guest: true } }))
    expect(html).toContain('Connected accounts')
    expect(html).toContain('Sign in to connect accounts')
    expect(html).toContain('Accounts &amp; OAuth')
    expect(html).toContain('ARCH graph')
    expect(html).toContain('Google Drive is also available via Composio')
    expect(html).toContain('Activepieces workflow automation is not connected')
    expect(html).toContain('Google Drive via Composio')
    expect(html).toContain('Authorize external account')
    expect(html).toContain('Connected accounts')
    expect(html).toContain('ARCH professional evidence graph')
    expect(html).toContain('Import one selected source')
    expect(html).toContain('Synchronization &amp; indexing')
    expect(html).toContain('Check approved sources now')
    expect(html).toContain('Recent sync runs')
    expect(html).toContain('awaiting apply')
    expect(html).toContain('A source update is not considered retrieval-ready')
    expect(html).toContain('Preview selected source')
    expect(html).toContain('ARCH professional profile')
    expect(html).toContain('No source imports yet')
    expect(html).not.toContain('dangerouslySetInnerHTML')
  })

  it('labels source browsing and exposes focus targets for section navigation', () => {
    const html = renderToString(React.createElement(ConnectedSources, { auth: { guest: true } }))
    expect(html).toMatch(/<label[^>]*>Repository owner\/name<input/)
    expect(html).toMatch(/<section[^>]*id="mm-sources-review"[^>]*tabindex="-1"/)
    expect(html.indexOf('Source type')).toBeLessThan(html.indexOf('Browse selected source'))
  })
})
