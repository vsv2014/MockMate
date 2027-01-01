import { describe, expect, it } from 'vitest'
import { isCurrentChatModel, isCurrentProviderChoice, isActiveModelRecord, isDiscoveredChatModel, isModelUnavailableError } from './currentModels.js'

describe('current model policy', () => {
  it.each([
    ['openai', 'gpt-6-sol'],
    ['openai', 'gpt-6-luna'],
    ['openai', 'gpt-6-astra'],
    ['openai', 'gpt-6.1-sol'],
    ['gemini', 'gemini-3.8-flash'],
    ['gemini', 'gemini-3.6-flash'],
    ['gemini', 'gemini-3.5-flash-lite'],
    ['claude_sonnet', 'claude-fable-5'],
    ['claude_sonnet', 'claude-sonnet-5'],
    ['claude_sonnet', 'claude-haiku-4-5-20251001'],
    ['groq', 'openai/gpt-oss-120b'],
    ['cerebras', 'gpt-oss-120b'],
  ])('accepts %s::%s', (provider, model) => {
    expect(isCurrentChatModel(provider, model)).toBe(true)
    expect(isCurrentProviderChoice(`${provider}::${model}`)).toBe(true)
  })

  it.each([
    ['openai', 'gpt-4o-mini'],
    ['openai', 'gpt-5.6-terra'],
    ['gemini', 'gemini-2.5-flash'],
    ['gemini', 'gemini-3-flash-preview'],
    ['gemini', 'gemini-3.5-flash'],
    ['claude_sonnet', 'claude-3-7-sonnet-20250219'],
    ['groq', 'llama-3.3-70b-versatile'],
    ['groq', 'groq/compound'],
    ['cerebras', 'llama-3.3-70b'],
    ['cerebras', 'zai-glm-4.7'],
  ])('excludes old, unavailable or retired %s::%s', (provider, model) => {
    expect(isCurrentChatModel(provider, model)).toBe(false)
    expect(isCurrentProviderChoice(`${provider}::${model}`)).toBe(false)
  })

  it('retains supported stable aliases but resets discontinued ones', () => {
    for (const base of ['openai', 'openai_mini', 'gpt_6_astra', 'gemini_3_flash', 'claude_sonnet', 'groq', 'custom']) {
      expect(isCurrentProviderChoice(base)).toBe(true)
    }
    for (const base of ['gpt_5', 'gpt_56_sol', 'gpt_56_terra', 'claude_sonnet_5']) {
      expect(isCurrentProviderChoice(base)).toBe(false)
    }
    expect(isCurrentProviderChoice('')).toBe(true)
  })
})

describe('automatic provider model lifecycle', () => {
  it('accepts active or metadata-free provider records', () => {
    expect(isActiveModelRecord({ id: 'gpt-6-luna' })).toBe(true)
    expect(isActiveModelRecord({ id: 'claude-sonnet-5', lifecycle: 'active', deprecated_at: null })).toBe(true)
  })

  it('excludes deprecated, retired, sunset and explicitly disabled models', () => {
    for (const record of [
      { id: 'claude-sonnet-5', lifecycle: 'deprecated' },
      { id: 'claude-sonnet-5', lifecycle: 'retired' },
      { id: 'gpt-6-luna', status: 'sunset' },
      { id: 'gpt-6-luna', deprecated: true },
      { id: 'gpt-6-luna', deprecated_at: '2026-10-01T00:00:00Z' },
      { id: 'gpt-6-luna', is_retired: true },
    ]) expect(isActiveModelRecord(record)).toBe(false)
  })

  it('honors OpenRouter expiration_date, including :free variants, but ignores the 2098 sentinel', () => {
    const today = new Date().toISOString().slice(0, 10)
    const past = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10)
    const future = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)
    expect(isActiveModelRecord({ id: 'some/model', expiration_date: past })).toBe(false)
    expect(isActiveModelRecord({ id: 'some/model:free', expiration_date: past })).toBe(false)
    expect(isActiveModelRecord({ id: 'some/model', expires_at: `${past}T00:00:00Z` })).toBe(false)
    expect(isActiveModelRecord({ id: 'some/model', expiration_date: today })).toBe(false)
    expect(isActiveModelRecord({ id: 'some/model', expiration_date: future })).toBe(true)
    expect(isActiveModelRecord({ id: 'some/model', expiration_date: '2098-01-01' })).toBe(true)
    expect(isActiveModelRecord({ id: 'some/model', expiration_date: 'not-a-date' })).toBe(true)
    expect(isActiveModelRecord({ id: 'some/model', expiration_date: null })).toBe(true)
    // Discovery integration: an expired route is not discoverable even when
    // the id matches a supported chat family.
    expect(isDiscoveredChatModel('openrouter', 'anthropic/claude-sonnet-5.5', { id: 'anthropic/claude-sonnet-5.5', expiration_date: past })).toBe(false)
  })

  it('honors the Groq active flag even for a curated model', () => {
    const id = 'openai/gpt-oss-120b'
    expect(isActiveModelRecord({ id, active: false })).toBe(false)
    expect(isDiscoveredChatModel('groq', id, { id, active: false })).toBe(false)
    expect(isDiscoveredChatModel('groq', id, { id, active: true })).toBe(true)
  })

  it('excludes explicitly incompatible OpenRouter modalities despite a valid model ID', () => {
    const id = 'vendor/model-fixture'
    const record = (input_modalities, output_modalities) => ({ id, architecture: { input_modalities, output_modalities } })
    expect(isDiscoveredChatModel('openrouter', id, record(['text'], ['image']))).toBe(false)
    expect(isDiscoveredChatModel('openrouter', id, record(['image'], ['text']))).toBe(false)
    expect(isDiscoveredChatModel('openrouter', id, record(['text', 'image'], ['text', 'image']))).toBe(true)
    expect(isDiscoveredChatModel('openrouter', id, { id })).toBe(true)
  })

  it('prefers explicit OpenRouter text capability over broad model-name heuristics', () => {
    const id = 'vendor/omni-fixture'
    const architecture = { input_modalities: ['text', 'image'], output_modalities: ['text'] }
    expect(isDiscoveredChatModel('openrouter', id, { architecture })).toBe(true)
    expect(isDiscoveredChatModel('openrouter', id)).toBe(false)
    expect(isDiscoveredChatModel('openrouter', id + '-preview', { architecture })).toBe(false)
    expect(isDiscoveredChatModel('openrouter', id, { architecture, active: false })).toBe(false)
  })

  it.each([
    ['openai', 'gpt-6.1-terra'],
    ['gemini', 'gemini-4-hydrogen'],
    ['gemini', 'gemini-4-neon'],
    ['gemini', 'gemini-4-carbon'],
  ])('admits the documented %s model %s only through exact discovery', (provider, id) => {
    expect(isCurrentChatModel(provider, id)).toBe(false)
    expect(isDiscoveredChatModel(provider, id, { id })).toBe(true)
    expect(isDiscoveredChatModel(provider, id, { id, status: 'deprecated' })).toBe(false)
    expect(isDiscoveredChatModel(provider, id + '-preview', { id })).toBe(false)
  })

  it('excludes the renamed Argon route and non-generation Gemini records', () => {
    expect(isDiscoveredChatModel('gemini', 'gemini-4-argon')).toBe(false)
    expect(isDiscoveredChatModel('gemini', 'gemini-4-carbon', { supportedGenerationMethods: ['embedContent'] })).toBe(false)
  })

  it('quarantines exact unavailable models but not generic endpoint, auth, or parameter errors', () => {
    for (const error of [
      { status: 404, code: 'model_not_found', message: 'not found' },
      { status: 400, message: 'The model gpt-6-luna is deprecated' },
      { status: 410, message: 'Model no longer available' },
      { status: 404, error: { code: 'model_retired' } },
    ]) expect(isModelUnavailableError(error)).toBe(true)

    for (const error of [
      { status: 404, message: 'Route not found' },
      { status: 400, message: 'Invalid response_format' },
      { status: 400, message: 'Model does not support this response format' },
      { status: 401, message: 'Unknown API key for model' },
      { status: 403, message: 'Model access forbidden' },
      { status: 429, code: 'model_not_found' },
      { status: 500, message: 'Model not available' },
    ]) expect(isModelUnavailableError(error)).toBe(false)
  })
})
