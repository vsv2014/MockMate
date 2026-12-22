import { describe, it, expect } from 'vitest'
import { preferredEfficientModel, MODEL_LIFECYCLE, modelDisplayName, isExcludedModel, configuredModel, MODEL_PRIORITIES, modelPreferenceScore } from './modelRegistry.js'
import { isCurrentChatModel, isDiscoveredChatModel, isCurrentProviderChoice } from './currentModels.js'
describe('documented provider lifecycle overrides', () => {
  it('rejects deprecated Cerebras GLM in picker, saved selection and id-only discovery', () => {
    const id = 'zai-glm-4.7'
    expect(isCurrentChatModel('cerebras', id)).toBe(false)
    expect(isCurrentProviderChoice(`cerebras::${id}`)).toBe(false)
    expect(isDiscoveredChatModel('cerebras', id, { id })).toBe(false)
    expect(isDiscoveredChatModel('cerebras', id, { status: 'active', capabilities: { chat: true } })).toBe(false)
    expect(preferredEfficientModel('cerebras', [id])).toBeNull()
    expect(preferredEfficientModel('cerebras', [id, 'gpt-oss-120b'])).toBe('gpt-oss-120b')
  })
  it('preserves the supported default and scopes the exclusion to its provider', () => {
    expect(isCurrentChatModel('cerebras', 'gpt-oss-120b')).toBe(true)
    expect(isDiscoveredChatModel('openrouter', 'z-ai/glm-4.7')).toBe(true)
    expect(MODEL_LIFECYCLE.cerebras['zai-glm-4.7'].source).toMatch(/^https:/)
  })
  it('shows the exact routed model instead of its generic gateway label', () => {
    expect(modelDisplayName('anthropic/claude-sonnet-5.5')).toBe('anthropic/claude-sonnet-5.5')
  })
})

describe('Dec 22 provider retirement and deprecation coverage', () => {
  it('excludes upcoming OpenAI GPT-4o / GPT-4.1 deprecations and retired snapshots scoped to openai', () => {
    for (const id of ['gpt-4o', 'gpt-4o-2024-08-06', 'gpt-4o-mini', 'gpt-4.1', 'gpt-4.1-2025-04-14', 'gpt-4.1-mini']) {
      expect(isExcludedModel('openai', id)).toBe(true)
      expect(isCurrentChatModel('openai', id)).toBe(false)
      expect(isCurrentProviderChoice(`openai::${id}`)).toBe(false)
      expect(preferredEfficientModel('openai', [id, 'gpt-6-luna'])).toBe('gpt-6-luna')
      expect(MODEL_LIFECYCLE.openai[id]).toMatchObject({ status: 'deprecated', suggestedAlternative: 'gpt-6-luna' })
    }
    for (const id of ['gpt-4.1-nano', 'gpt-4.1-nano-2025-04-14', 'gpt-4o-2024-05-13']) {
      expect(MODEL_LIFECYCLE.openai[id]).toMatchObject({ status: 'retired', retirementAt: '2026-10-23' })
      expect(isCurrentChatModel('openai', id)).toBe(false)
    }
    expect(isExcludedModel('groq', 'gpt-4o')).toBe(false)
  })

  it('excludes deprecated OpenRouter gateway routes while preserving active routes', () => {
    for (const id of ['mistralai/codestral-2508', 'anthropic/claude-opus-4.1', 'z-ai/glm-4.5']) {
      expect(isExcludedModel('openrouter', id)).toBe(true)
      expect(isCurrentChatModel('openrouter', id)).toBe(false)
      expect(isCurrentProviderChoice(`openrouter::${id}`)).toBe(false)
    }
    expect(isCurrentChatModel('openrouter', 'anthropic/claude-sonnet-5.5')).toBe(true)
  })

  it('excludes retired and deprecated Anthropic 4.x records even with affirmative capability metadata', () => {
    expect(isExcludedModel('claude_sonnet', 'claude-sonnet-4-5')).toBe(true)
    expect(isExcludedModel('claude_sonnet', 'claude-opus-4-5-20251101')).toBe(true)
    expect(isExcludedModel('claude_sonnet', 'claude-3-5-haiku-20241022')).toBe(true)
    expect(isCurrentProviderChoice('claude_sonnet::claude-sonnet-4-5')).toBe(false)
    expect(isDiscoveredChatModel('claude_sonnet', 'claude-sonnet-4-5', {
      type: 'model', line: 'sonnet', capabilities: { structured_outputs: { supported: true } },
    })).toBe(false)
    expect(isCurrentChatModel('claude_sonnet', 'claude-sonnet-5-5')).toBe(true)
    expect(isCurrentChatModel('claude_sonnet', 'claude-sonnet-5-6')).toBe(true)
  })

  it('excludes Groq retired/deprecated IDs despite affirmative chat capability metadata', () => {
    for (const id of ['qwen/qwen3-32b', 'meta-llama/llama-4-scout-17b-16e-instruct', 'llama-3.3-70b-versatile', 'llama-3.1-8b-instant']) {
      expect(isExcludedModel('groq', id)).toBe(true)
      expect(isDiscoveredChatModel('groq', id, { capabilities: { chat: true } })).toBe(false)
    }
    expect(isCurrentChatModel('groq', 'openai/gpt-oss-120b')).toBe(true)
    expect(preferredEfficientModel('groq', ['llama-3.3-70b-versatile', 'openai/gpt-oss-120b'])).toBe('openai/gpt-oss-120b')
  })

  it('excludes deprecated Gemini models from discovery and picker while keeping current models', () => {
    for (const id of ['gemini-2.5-pro', 'gemini-2.5-flash', 'gemini-3.1-flash-lite']) {
      expect(isExcludedModel('gemini', id)).toBe(true)
      expect(isCurrentChatModel('gemini', id)).toBe(false)
      expect(isDiscoveredChatModel('gemini', id, { capabilities: { chat: true } })).toBe(false)
    }
    expect(isCurrentChatModel('gemini', 'gemini-3.8-flash')).toBe(true)
  })

  it('trims whitespace for configuredModel exclusions and preserves non-excluded overrides', () => {
    expect(isExcludedModel('openai', '  gpt-4o ')).toBe(true)
    expect(configuredModel('openai', { OPENAI_MODEL: ' gpt-4o ' })).toBe('gpt-6.1-sol')
    expect(configuredModel('claude_sonnet', { ANTHROPIC_SONNET_MODEL: 'claude-sonnet-4-5' })).toBe('claude-sonnet-5-5')
    expect(configuredModel('groq', { GROQ_MODEL: 'llama-3.1-8b-instant' })).toBe('openai/gpt-oss-120b')
    expect(configuredModel('openai', { OPENAI_MODEL: 'gpt-6.2-sol' })).toBe('gpt-6.2-sol')
  })

  it('ranks newest active OpenAI and Claude generations above retained defaults', () => {
    const score = (provider, model) => modelPreferenceScore({ provider, model })
    expect(score('openai', 'gpt-6.3-astra')).toBeGreaterThan(score('openai', 'gpt-6.1-sol'))
    expect(score('openai', 'gpt-6.2-sol')).toBeGreaterThan(score('openai', 'gpt-6.1-sol'))
    expect(score('openai', 'gpt-6.2-sol')).toBeGreaterThan(score('openai', 'gpt-6-sol'))
    expect(score('claude_sonnet', 'claude-opus-5-6')).toBeGreaterThan(score('claude_sonnet', 'claude-sonnet-5-5'))
    expect(score('claude_sonnet', 'claude-sonnet-5-6')).toBeGreaterThan(score('claude_sonnet', 'claude-sonnet-5-5'))
    expect(preferredEfficientModel('openai', ['gpt-6-luna', 'gpt-6.2-sol'])).toBe('gpt-6.2-sol')
    expect(preferredEfficientModel('claude_sonnet', ['claude-fable-5', 'claude-sonnet-5-6'])).toBe('claude-sonnet-5-6')
    expect(MODEL_PRIORITIES.best.openai[0]).toBe('gpt-6.3-astra')
  })
})
