import { describe, expect, it } from 'vitest'
import { curateModelOptions, configuredProviderNames, curateProviderFallbacks, persistModelSelection, loadModelSelection, resolveLiveProviderSelection, liveModelOptions } from './modelPicker.js'

describe('current model picker', () => {
  it('pins only a currently configured Live primary provider, never a removed key', () => {
    const configured = [{ id: 'groq', label: 'Groq · GPT-OSS 120B' }]
    expect(resolveLiveProviderSelection('groq', configured)).toBe('groq')
    expect(resolveLiveProviderSelection('openai', configured)).toBe('')
    expect(resolveLiveProviderSelection('groq::llama-3.3-70b-versatile', configured)).toBe('')
    expect(resolveLiveProviderSelection('', configured)).toBe('')
  })

  it('offers latest compatible exact choices and labels fallback routes with the effective model', () => {
    const providers = [{ id: 'gemini_flash_lite', label: 'Gemini 3.5 Flash-Lite (fast)', model: 'gemini-4.0-flash' }]
    const model = { id: 'gemini::gemini-4.0-flash', model: 'gemini-4.0-flash', provider: 'gemini', label: 'Gemini 4.0 Flash' }
    const catalog = {
      models: [model, model, { ...model, id: 'openai::gpt-6-luna' }],
      discoveredProviders: ['gemini'],
    }
    const options = liveModelOptions(providers, catalog, '')
    expect(options).toHaveLength(2)
    expect(options).toContainEqual(expect.objectContaining({ id: model.id, label: model.label }))
    expect(options.find(option => option.id === 'gemini_flash_lite').label).toContain('gemini-4.0-flash')
    expect(options.find(option => option.id === 'gemini_flash_lite').label).not.toContain('3.5')
    expect(resolveLiveProviderSelection(model.id, options)).toBe(model.id)
  })

  it('retains a saved exact choice until a successful refresh for its key family rules it out', () => {
    const preferred = 'openai::gpt-6-luna'
    const providers = [{ id: 'openai_mini', label: 'OpenAI Luna' }]
    const inconclusive = { models: [], discoveredProviders: ['gemini'] }
    const options = liveModelOptions(providers, inconclusive, preferred)
    expect(options).toContainEqual(expect.objectContaining({ id: preferred, unconfirmed: true }))
    expect(resolveLiveProviderSelection(preferred, options)).toBe(preferred)

    const empty = { models: [], discoveredProviders: ['openai'] }
    expect(resolveLiveProviderSelection(preferred, liveModelOptions(providers, empty, preferred))).toBe('')
    expect(resolveLiveProviderSelection(preferred, liveModelOptions([], inconclusive, preferred))).toBe('')
    expect(liveModelOptions(providers, { models: null, discoveredProviders: ['openai'] }, preferred))
      .toContainEqual(expect.objectContaining({ id: preferred, unconfirmed: true }))
  })

  it('finds a compatible exact model beyond the default shortlist while keeping the selected option', () => {
    const providers = [{ id: 'openrouter' }]
    const names = ['anthropic/claude-sonnet-5.5', 'openai/gpt-6-sol', 'google/gemini-3.8-flash', 'x-ai/grok-fixture']
    const models = names.map(model => ({ id: `openrouter::${model}`, provider: 'openrouter', model }))
    const catalog = { models, discoveredProviders: ['openrouter'] }
    const selected = models[0].id
    expect(liveModelOptions(providers, catalog, selected, { query: 'grok' }).map(row => row.id))
      .toEqual([models[3].id, selected, 'openrouter'])
  })

  it('keeps last known backend-confirmed IDs selectable with a stale status', () => {
    const alias = { id: 'openrouter', model: 'vendor/default' }
    const model = 'vendor/omni-fixture'
    const exact = { id: `openrouter::${model}`, provider: 'openrouter', model, label: model }
    const options = liveModelOptions([alias], { models: [], discoveredProviders: [], cachedModels: [exact, exact] }, '')
    expect(options.filter(row => row.id === exact.id)).toEqual([expect.objectContaining({ id: exact.id, unconfirmed: true })])
    expect(resolveLiveProviderSelection(exact.id, options)).toBe(exact.id)
  })

  it.each([
    ['openai', 'gpt-6.1-terra'],
    ['gemini', 'gemini-4-hydrogen'],
    ['gemini', 'gemini-4-neon'],
    ['gemini', 'gemini-4-carbon'],
  ])('offers the confirmed %s exact model %s without repointing its route', (provider, model) => {
    const alias = { id: provider, model: 'configured-default' }
    const exact = { id: `${provider}::${model}`, provider, model, label: model }
    const options = liveModelOptions([alias], { models: [exact], discoveredProviders: [provider] }, '')
    expect(resolveLiveProviderSelection(exact.id, options)).toBe(exact.id)
    expect(options.find(option => option.id === provider)?.model).toBe(alias.model)
  })
  it('limits each configured provider to three supported choices', () => {
    const ids = ['gpt-6.1-sol', 'gpt-6-astra', 'gpt-6-sol', 'gpt-6-luna']
    const out = curateModelOptions(ids.map(model => ({ id: `openai::${model}`, provider: 'openai', model, label: model })))
    expect(out).toHaveLength(3)
    expect(out.every(m => m.provider === 'openai')).toBe(true)
    expect(out.map(m => m.model)).toContain('gpt-6-astra')
    expect(out.map(m => m.model)).toContain('gpt-6-luna')
    expect(out.map(m => m.model)).not.toContain('gpt-6-sol')
  })

  it('excludes retired, legacy, preview, audio and image models even if API discovery returns them', () => {
    const input = [
      ['groq', 'llama-3.3-70b-versatile'],
      ['groq', 'openai/gpt-oss-120b'],
      ['openai', 'gpt-4o-mini'],
      ['openai', 'gpt-6-luna'],
      ['gemini', 'gemini-2.5-flash'],
      ['gemini', 'gemini-3-flash-preview'],
      ['gemini', 'gemini-3.5-flash'],
      ['gemini', 'gemini-3.8-flash'],
      ['claude_sonnet', 'claude-3-7-sonnet-20250219'],
      ['claude_sonnet', 'claude-fable-5'],
    ].map(([provider, model]) => ({ id: `${provider}::${model}`, provider, model }))
    const out = curateModelOptions(input, { maxPerProvider: 5 })
    expect(out.map(x => x.model)).toEqual(['openai/gpt-oss-120b', 'gpt-6-luna', 'gemini-3.8-flash', 'claude-fable-5'])
  })

  it('gives every supported provider a human label instead of its raw id', () => {
    // One current model per provider family (see shared/currentModels.js).
    const currentSample = {
      openai: 'gpt-6.1-sol',
      claude_sonnet: 'claude-sonnet-5-5',
      gemini: 'gemini-3.6-flash',
      groq: 'openai/gpt-oss-120b',
      cerebras: 'gpt-oss-120b',
      openrouter: 'anthropic/claude-sonnet-5.5',
    }
    for (const [provider, model] of Object.entries(currentSample)) {
      const names = configuredProviderNames([{ provider, model }])
      expect(names, `${provider} produced no label`).toHaveLength(1)
      expect(names[0], `${provider} fell back to its raw id`).not.toBe(provider)
      expect(names[0]).toMatch(/^[A-Z]/)
    }
    expect(configuredProviderNames([{ provider: 'openrouter', model: 'anthropic/claude-sonnet-5.5' }])).toEqual(['OpenRouter'])
  })

  it('groups multiple model aliases backed by one key as one provider', () => {
    expect(configuredProviderNames([], [
      { id: 'gpt_6_astra', label: 'GPT-6 Astra' }, { id: 'openai', label: 'GPT-6 Sol' }, { id: 'openai_mini', label: 'Luna' },
    ])).toEqual(['OpenAI'])
  })

  it('shows only one automatic fallback per provider key family', () => {
    const out = curateProviderFallbacks([
      { id: 'gpt_6_astra' }, { id: 'openai' }, { id: 'openai_mini' }, { id: 'gpt_5' },
      { id: 'claude_opus' }, { id: 'claude_haiku' },
    ])
    expect(out.map(x => x.id)).toEqual(['openai_mini', 'claude_haiku'])
  })

  it('removes a stale saved model on load and when Automatic is selected', () => {
    const values = new Map()
    globalThis.localStorage = {
      getItem: key => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, String(value)),
      removeItem: key => values.delete(key),
    }
    localStorage.setItem('llmProvider', 'openai::gpt-4o-mini')
    expect(loadModelSelection()).toBe('')
    persistModelSelection('openai::gpt-6-luna')
    expect(loadModelSelection()).toBe('openai::gpt-6-luna')
    persistModelSelection('groq::llama-3.3-70b-versatile')
    expect(loadModelSelection()).toBe('')
    persistModelSelection('gemini::gemini-4.0-flash', { discovered: true })
    expect(loadModelSelection()).toBe('gemini::gemini-4.0-flash')
    persistModelSelection('')
    expect(loadModelSelection()).toBe('')
  })

  it('prefers current Gemini stable models over retired/preview entries', () => {
    const out = curateModelOptions([
      { id: 'gemini::gemini-3.5-flash-lite', provider: 'gemini', model: 'gemini-3.5-flash-lite' },
      { id: 'gemini::gemini-3.6-flash', provider: 'gemini', model: 'gemini-3.6-flash' },
      { id: 'gemini::gemini-3.8-flash', provider: 'gemini', model: 'gemini-3.8-flash' },
      { id: 'gemini::gemini-3-flash-preview', provider: 'gemini', model: 'gemini-3-flash-preview' },
    ], { maxPerProvider: 3 })
    expect(out[0].model).toBe('gemini-3.8-flash')
    expect(out.some(m => m.model === 'gemini-3-flash-preview')).toBe(false)
  })

  it('surfaces current OpenAI and Claude options returned by each configured key', () => {
    const out = curateModelOptions([
      { id: 'openai::gpt-6-astra', provider: 'openai', model: 'gpt-6-astra' },
      { id: 'openai::gpt-6-luna', provider: 'openai', model: 'gpt-6-luna' },
      { id: 'claude_sonnet::claude-fable-5', provider: 'claude_sonnet', model: 'claude-fable-5' },
      { id: 'claude_sonnet::claude-sonnet-5', provider: 'claude_sonnet', model: 'claude-sonnet-5' },
    ], { maxPerProvider: 2 })
    expect(out.find(m => m.provider === 'openai').model).toBe('gpt-6-astra')
    expect(out.find(m => m.provider === 'claude_sonnet').model).toBe('claude-fable-5')
  })
})
