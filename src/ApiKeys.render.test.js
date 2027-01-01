import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import React from 'react'
import { renderToString } from 'react-dom/server'

// Provider status never resolves here: this is a render smoke test of the BYOK layout.
vi.mock('./lib/apiClient', () => ({ apiFetch: vi.fn(() => new Promise(() => {})) }))
vi.mock('./lib/aiMode', () => ({
  MANAGED_AVAILABLE: true,
  isGuestMode: vi.fn(),
  getAiMode: vi.fn(),
  setAiMode: vi.fn(),
}))
const { default: ApiKeysPanel } = await import('./ApiKeys.jsx')
const aiMode = await import('./lib/aiMode')

beforeEach(() => {
  vi.resetAllMocks()
  aiMode.isGuestMode.mockReturnValue(false)
  aiMode.getAiMode.mockReturnValue('byok')
})

function selectMode(requested) {
  const source = readFileSync(new URL('./ApiKeys.jsx', import.meta.url), 'utf8')
  const handler = source.slice(source.indexOf('  const setMode ='), source.indexOf('  // BYOK settings'))
  const setModeState = vi.fn()
  const setModeError = vi.fn()
  const onModeChange = vi.fn()
  new Function('setAiMode', 'getAiMode', 'setModeState', 'setModeError', 'onModeChange', 'requested',
    handler + '\nsetMode(requested)')(
    aiMode.setAiMode, aiMode.getAiMode, setModeState, setModeError, onModeChange, requested,
  )
  return { setModeState, setModeError, onModeChange }
}

describe('ApiKeysPanel (bring your own key)', () => {
  it('starts first-run setup with just the answer-provider key form', () => {
    const html = renderToString(React.createElement(ApiKeysPanel, { firstRun: true }))
    expect(html).toContain('id="mm-add-api-key"')
    expect(html).toContain('id="mm-add-api-key-provider"')
    expect(html).toContain('AI answer key')
    expect(html).toContain('Skip for now')
    expect(html).not.toContain('DEEPGRAM_API_KEY')
    expect(html).not.toContain('id="mm-key-deepgram"')
    expect(html).not.toContain('aria-label="AI mode"')
    expect(html).not.toContain('No unsaved key changes')
  })

  it('shows a routing summary, the saved-key list and one add-key box instead of a field per provider', () => {
    const html = renderToString(React.createElement(ApiKeysPanel))
    expect(html).toContain('Which model answers')
    expect(html).toContain('Saved AI keys')
    expect(html).toContain('Add API key')
    expect(html).toContain('id="mm-add-api-key"')
    expect(html).toContain('id="mm-add-api-key-provider"')
    expect(html).toContain('The key is not sent anywhere to identify it.')
    for (const name of ['Google Gemini', 'Anthropic (Claude)', 'OpenAI', 'Groq', 'Cerebras', 'OpenRouter (multi-model gateway)']) {
      expect(html).toContain(`>${name}</option>`)
    }
    // The old one-input-per-provider stack is gone; Deepgram keeps its own voice field.
    expect(html).not.toContain('id="mm-key-anthropic"')
    expect(html).not.toContain('id="mm-key-google-gemini"')
    expect(html).toContain('id="mm-key-deepgram"')
  })

  it('states free tiers accurately (Cerebras is an expiring trial credit)', () => {
    // Cerebras publishes a $5 trial credit that requires a payment method, expires in 30 days and
    // is documented as "not intended for production" — there is no standing free tier
    // (https://inference-docs.cerebras.ai/support/rate-limits). Advertising one costs a user the
    // surprise of a dead key mid-interview.
    const source = readFileSync(new URL('./ApiKeys.jsx', import.meta.url), 'utf8')
    expect(source).not.toMatch(/Gemini \/ Cerebras free tiers/)
    expect(source).toMatch(/Cerebras<\/strong>[^]{0,400}?trial credit[^]{0,200}?30 days/i)
  })

  it('lays the panel out with the shared design-system container, not Tailwind utilities', () => {
    const html = renderToString(React.createElement(ApiKeysPanel))
    expect(html).toContain('class="mm-content-medium"')
    expect(html).not.toContain('max-w-[1000px]')
  })
})

describe('ApiKeysPanel mode selection', () => {
  it('keeps Hosted status separate from keys on the device', () => {
    aiMode.getAiMode.mockReturnValue('managed')
    const html = renderToString(React.createElement(ApiKeysPanel, { showStatus: true }))
    expect(html).toContain('Managed AI service status')
    expect(html).toContain('Checking Hosted availability…')
    expect(html).not.toContain('Keys detected on this device')
  })

  it('keeps Managed unavailable for a guest even when the hosted mode is configured', () => {
    aiMode.isGuestMode.mockReturnValue(true)
    const html = renderToString(React.createElement(ApiKeysPanel))
    const [managedOption] = html.match(/<input\b[^>]+value="managed"[^>]*>/)
    expect(managedOption).toContain('disabled=""')
    expect(html).toContain('Sign in to use Managed AI')
  })

  it('uses the effective stored mode for the selection and parent notification', () => {
    aiMode.setAiMode.mockReturnValue(true)
    const result = selectMode('managed')
    expect(result.setModeState).toHaveBeenCalledWith('byok')
    expect(result.onModeChange).toHaveBeenCalledWith('byok')
  })

  it('keeps the current route and displays an error if saving the preference fails', () => {
    aiMode.setAiMode.mockReturnValue(false)
    const result = selectMode('managed')
    expect(result.setModeState).not.toHaveBeenCalled()
    expect(result.onModeChange).not.toHaveBeenCalled()
    expect(result.setModeError).toHaveBeenCalledWith(expect.stringContaining('Could not save'))
  })
})
