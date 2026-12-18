import { readFileSync } from 'node:fs'
import React from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { readableTextSize, workspaceTextSize } from './lib/typography.js'

vi.mock('./lib/apiClient', () => ({ apiFetch: vi.fn(() => new Promise(() => {})) }))

const managementFiles = [
  'Jobs.jsx', 'Career.jsx', 'Account.jsx', 'ApiKeys.jsx', 'WhatsNew.jsx',
  'Duo.jsx', 'Documents.jsx', 'settings/SettingsScreen.jsx', 'lib/secondaryUi.jsx',
]

describe('management workspace typography', () => {
  it.each(managementFiles)('%s uses the compact workspace scale rather than Live answer sizing', file => {
    const source = readFileSync(new URL('./' + file, import.meta.url), 'utf8')
    expect(source).toContain('workspaceTextSize')
    expect(source).not.toContain('readableTextSize')
  })

  it('keeps the Live scale independent and readable', () => {
    expect(readableTextSize(13)).toBe(26)
    expect(workspaceTextSize(13)).toBe(16)
  })

  it('renders API settings with compact labels and inputs', async () => {
    const { default: ApiKeysPanel } = await import('./ApiKeys.jsx')
    const html = renderToString(React.createElement(ApiKeysPanel))
    expect(html).toContain(`font-size:${workspaceTextSize(13)}px`)
    expect(html).not.toContain(`font-size:${readableTextSize(13)}px`)
  })
})
