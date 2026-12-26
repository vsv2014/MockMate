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
  it('excludes the upcoming GPT-4o and GPT-4.1 deprecations from picker and discovery', () => {
    for (const id of ['gpt-4o', 'gpt-4o-2024-08-06', 'gpt-4o-mini', 'gpt-4.1', 'gpt-4.1-2025-04-14', 'gpt-4.1-mini']) {
      expect(isExcludedModel('openai', id)).toBe(true)
      expect(isCurrentChatModel('openai', id)).toBe(false)
      expect(isCurrentProviderChoice(`openai::${id}`)).toBe(false)
      expect(preferredEfficientModel('openai', [id, 'gpt-6-luna'])).toBe('gpt-6-luna')
      expect(MODEL_LIFECYCLE.openai[id]).toMatchObject({ status: 'deprecated', suggestedAlternative: 'gpt-6-luna' })
    }
    // The exclusion is scoped to OpenAI ids; the same text on other providers stays eligible.
    expect(isExcludedModel('groq', 'gpt-4o')).toBe(false)
  })

  it('excludes deprecated OpenRouter gateway routes', () => {
    for (const id of ['mistralai/codestral-2508', 'anthropic/claude-opus-4.1']) {
      expect(isExcludedModel('openrouter', id)).toBe(true)
      expect(isCurrentChatModel('openrouter', id)).toBe(false)
      expect(isCurrentProviderChoice(`openrouter::${id}`)).toBe(false)
    }
    expect(isCurrentChatModel('openrouter', 'anthropic/claude-sonnet-5.5')).toBe(true)
  })

  it('excludes retired and deprecated Anthropic 4.x records even for affirmative capability metadata', () => {
    expect(isExcludedModel('claude_sonnet', 'claude-sonnet-4-5')).toBe(true)
    expect(isExcludedModel('claude_sonnet', 'claude-opus-4-5-20251101')).toBe(true)
    expect(isExcludedModel('claude_sonnet', 'claude-3-5-haiku-20241022')).toBe(true)
    expect(isCurrentProviderChoice('claude_sonnet::claude-sonnet-4-5')).toBe(false)
    // Discovery metadata that would otherwise admit the model cannot bypass the lifecycle map.
    expect(isDiscoveredChatModel('claude_sonnet', 'claude-sonnet-4-5', {
      type: 'model', line: 'sonnet', capabilities: { structured_outputs: { supported: true } },
    })).toBe(false)
    // Current 5.x generations stay eligible.
    expect(isCurrentChatModel('claude_sonnet', 'claude-sonnet-5-5')).toBe(true)
    expect(isCurrentChatModel('claude_sonnet', 'claude-sonnet-5-6')).toBe(true)
  })

  it('excludes Groq retired and deprecated ids while keeping active catalog models routable', () => {
    for (const id of ['qwen/qwen3-32b', 'meta-llama/llama-4-scout-17b-16e-instruct', 'llama-3.3-70b-versatile', 'llama-3.1-8b-instant']) {
      expect(isExcludedModel('groq', id)).toBe(true)
      // Positive chat capability alone must not resurrect a lifecycle-excluded id.
      expect(isDiscoveredChatModel('groq', id, { capabilities: { chat: true } })).toBe(false)
    }
    expect(isCurrentChatModel('groq', 'openai/gpt-oss-120b')).toBe(true)
    expect(preferredEfficientModel('groq', ['llama-3.3-70b-versatile', 'openai/gpt-oss-120b'])).toBe('openai/gpt-oss-120b')
  })

  it('trims whitespace before applying lifecycle exclusions to configured overrides', () => {
    expect(isExcludedModel('openai', '  gpt-4o ')).toBe(true)
    // A deprecated env override falls back to the managed default instead of routing.
    expect(configuredModel('openai', { OPENAI_MODEL: ' gpt-4o ' })).toBe('gpt-6.1-sol')
    expect(configuredModel('claude_sonnet', { ANTHROPIC_SONNET_MODEL: 'claude-sonnet-4-5' })).toBe('claude-sonnet-5-5')
    expect(configuredModel('groq', { GROQ_MODEL: 'llama-3.1-8b-instant' })).toBe('openai/gpt-oss-120b')
    // Non-excluded overrides still win.
    expect(configuredModel('openai', { OPENAI_MODEL: 'gpt-6.2-sol' })).toBe('gpt-6.2-sol')
  })

  it('scores the newest OpenAI and Claude generations above the retained defaults', () => {
    const score = (provider, model) => modelPreferenceScore({ provider, model })
    expect(score('openai', 'gpt-6.3-astra')).toBeGreaterThan(score('openai', 'gpt-6.1-sol'))
    expect(score('openai', 'gpt-6.2-sol')).toBeGreaterThan(score('openai', 'gpt-6.1-sol'))
    expect(score('openai', 'gpt-6.2-sol')).toBeGreaterThan(score('openai', 'gpt-6-sol'))
    expect(score('claude_sonnet', 'claude-opus-5-6')).toBeGreaterThan(score('claude_sonnet', 'claude-sonnet-5-5'))
    expect(score('claude_sonnet', 'claude-sonnet-5-6')).toBeGreaterThan(score('claude_sonnet', 'claude-sonnet-5-5'))
    // Efficient-order preference picks the newest accessible id first.
    expect(preferredEfficientModel('openai', ['gpt-6-luna', 'gpt-6.2-sol'])).toBe('gpt-6.2-sol')
    expect(preferredEfficientModel('claude_sonnet', ['claude-fable-5', 'claude-sonnet-5-6'])).toBe('claude-sonnet-5-6')
    expect(MODEL_PRIORITIES.best.openai[0]).toBe('gpt-6.3-astra')
  })
})
