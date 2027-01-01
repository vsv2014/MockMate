import { describe, it, expect } from 'vitest'
import {
  preferredEfficientModel, MODEL_LIFECYCLE, LIFECYCLE_STATUSES, MODEL_CATALOG,
  MODEL_PRIORITIES, EFFICIENT_MODEL_ORDER, CURRENT_MODELS,
  isExcludedModel, isAutoSelectableModel, modelLifecycleStatus, modelDisplayName,
  configuredModel, modelPreferenceScore, claudeLowLatencyThinking,
} from './modelRegistry.js'
import { isCurrentChatModel, isDiscoveredChatModel, isCurrentProviderChoice, isEligibleDiscoveredModelId } from './currentModels.js'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
const today = () => new Date().toISOString().slice(0, 10)
const entries = () => Object.entries(MODEL_LIFECYCLE).flatMap(([family, models]) =>
  Object.entries(models).map(([id, record]) => ({ family, id, ...record })))
const familyOf = record => (record.envKey === 'ANTHROPIC_API_KEY'
  ? 'claude_sonnet'
  : record.envKey.replace('_API_KEY', '').toLowerCase())
// Families reachable from a configured catalog alias. An entry under any other
// key is dead: configuredModel/isExcludedModel only ever look up these.
const reachableFamilies = new Set(Object.values(MODEL_CATALOG).map(familyOf))
const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..')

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

describe('lifecycle vocabulary', () => {
  it('defines exactly the seven states the routing policy uses', () => {
    expect(Object.values(LIFECYCLE_STATUSES).sort()).toEqual(
      ['deprecated', 'legacy', 'preferred', 'preview', 'retired', 'supported', 'unavailable'])
  })

  it('uses only known statuses and scopes', () => {
    const known = new Set(Object.values(LIFECYCLE_STATUSES))
    for (const { family, id, status, scope } of entries()) {
      expect(known, `${family}::${id} has unknown status ${status}`).toContain(status)
      if (scope !== undefined) expect(['provider', 'tier'], `${family}::${id} scope`).toContain(scope)
    }
  })

  it('reads every entry through a family a catalog alias can actually reach', () => {
    // A key such as `claude:` would never be consulted: modelFamily() reports
    // claude_sonnet for Anthropic, so entries under it are silently dead.
    expect([...reachableFamilies].sort()).toEqual(Object.keys(MODEL_LIFECYCLE).sort())
  })
})

describe('lifecycle entry hygiene', () => {
  it('cites a provider page and the date it was last verified', () => {
    for (const { family, id, source, verifiedAt } of entries()) {
      expect(source, `${family}::${id} source`).toMatch(/^https:\/\//)
      expect(verifiedAt, `${family}::${id} verifiedAt`).toMatch(ISO_DATE)
    }
  })

  it('publishes well-formed, non-inverted dates', () => {
    for (const { family, id, announcedAt, retirementAt } of entries()) {
      if (announcedAt !== undefined) expect(announcedAt, `${family}::${id} announcedAt`).toMatch(ISO_DATE)
      if (retirementAt !== undefined) {
        expect(retirementAt, `${family}::${id} retirementAt`).toMatch(ISO_DATE)
        if (announcedAt !== undefined) {
          expect(announcedAt <= retirementAt, `${family}::${id} announced ${announcedAt} after it retires ${retirementAt}`).toBe(true)
        }
      }
    }
  })

  it('flips a model to retired once its published shutdown date has passed', () => {
    // When this fails the date has simply arrived: re-read the provider's
    // deprecation page and move the entry from deprecated to retired/unavailable.
    const past = today()
    for (const { family, id, status, retirementAt } of entries()) {
      if (!retirementAt || retirementAt > past) continue
      expect(['retired', 'unavailable'], `${family}::${id} retired on ${retirementAt} but is still "${status}"`).toContain(status)
    }
  })

  it('keeps future shutdowns announced rather than already retired', () => {
    const future = today()
    for (const { family, id, status, retirementAt } of entries()) {
      if (!retirementAt || retirementAt <= future) continue
      expect(status, `${family}::${id} still serving until ${retirementAt} must be deprecated`).toBe('deprecated')
    }
  })

  it('never marks a provider-wide retirement as tier-scoped or the reverse', () => {
    for (const { family, id, status, scope } of entries()) {
      if (scope === 'tier') expect(status, `${family}::${id}`).toBe('unavailable')
      if (status === 'unavailable' && scope === undefined) expect(isExcludedModel(family, id)).toBe(true)
    }
  })
})

describe('no dead ids in the routing tables', () => {
  it('classifies every catalog default as preferred and selectable', () => {
    for (const [alias, record] of Object.entries(MODEL_CATALOG)) {
      const family = familyOf(record)
      expect(modelLifecycleStatus(family, record.defaultModel), `${alias} default`).toBe(LIFECYCLE_STATUSES.PREFERRED)
      expect(isExcludedModel(family, record.defaultModel), `${alias} default excluded`).toBe(false)
      expect(isAutoSelectableModel(family, record.defaultModel), `${alias} default blocked from automatic selection`).toBe(true)
      expect(isCurrentChatModel(family, record.defaultModel), `${alias} default not a current chat model`).toBe(true)
      expect(configuredModel(alias, {})).toBe(record.defaultModel)
    }
  })

  it('keeps every managed priority list free of excluded or restricted ids', () => {
    for (const [lane, families] of Object.entries(MODEL_PRIORITIES)) {
      for (const [family, ids] of Object.entries(families)) {
        for (const id of ids) {
          expect(isAutoSelectableModel(family, id), `${lane}.${family} lists ${id}`).toBe(true)
        }
      }
    }
    for (const [family, ids] of Object.entries(EFFICIENT_MODEL_ORDER)) {
      for (const id of ids) {
        expect(isAutoSelectableModel(family, id), `EFFICIENT_MODEL_ORDER.${family} lists ${id}`).toBe(true)
      }
    }
  })

  it('resolves the previous Claude generation as a legacy fallback', () => {
    for (const id of ['claude-sonnet-5', 'claude-haiku-4-5-20251001', 'claude-opus-5', 'claude-fable-5']) {
      expect(modelLifecycleStatus('claude_sonnet', id), id).toBe(LIFECYCLE_STATUSES.LEGACY)
      expect(isAutoSelectableModel('claude_sonnet', id), id).toBe(true)
      expect(isCurrentChatModel('claude_sonnet', id), id).toBe(true)
    }
  })

  it('classifies a current but non-default model as supported and an unknown id as unclassified', () => {
    expect(modelLifecycleStatus('claude_sonnet', 'claude-sonnet-5-6')).toBe(LIFECYCLE_STATUSES.SUPPORTED)
    expect(modelLifecycleStatus('openai', 'gpt-6.1-sol')).toBe(LIFECYCLE_STATUSES.SUPPORTED)
    expect(modelLifecycleStatus('gemini', 'gemini-4-neon')).toBeNull()
    expect(modelLifecycleStatus('openai', '')).toBeNull()
  })

  it('agrees with the curated picker on which ids are current', () => {
    for (const [family, pattern] of Object.entries(CURRENT_MODELS)) {
      const sample = Object.values(MODEL_CATALOG)
        .map(record => record.defaultModel)
        .filter(id => pattern.test(id))
      expect(sample.length, `${family} has no catalog default matching CURRENT_MODELS`).toBeGreaterThan(0)
      for (const id of sample) expect(isCurrentChatModel(family, id), `${family}::${id}`).toBe(true)
    }
  })

  it('documents only live model ids in .env.example', () => {
    const envExample = readFileSync(join(repoRoot, '.env.example'), 'utf8')
    const families = new Map(Object.values(MODEL_CATALOG).map(record => [record, familyOf(record)]))
    const overrides = new Map()
    for (const [record, family] of families) {
      for (const name of record.envOverrides) overrides.set(name, family)
    }
    const documented = [...envExample.matchAll(/^\s*#\s*([A-Z0-9_]+)=([A-Za-z0-9][A-Za-z0-9._/-]*)/gm)]
      .filter(([, name]) => overrides.has(name))
    // Guards against the sample config silently advertising a dead default again.
    expect(documented.length).toBeGreaterThanOrEqual(14)
    for (const [, name, id] of documented) {
      const family = overrides.get(name)
      expect(isCurrentChatModel(family, id), `.env.example ${name}=${id} is ${modelLifecycleStatus(family, id)}`).toBe(true)
      expect(isAutoSelectableModel(family, id), `.env.example ${name}=${id} is excluded`).toBe(true)
    }
  })
})

describe('catalog upgrades keep the superseded generation reachable', () => {
  it('ranks each new default above the generation it replaced', () => {
    const score = (provider, model) => modelPreferenceScore({ provider, model })
    // Same list price as 6.1 Sol but a higher quality index; 6.3 Astra undercuts
    // 6 Astra ($8/$40 vs $10/$50); Fable 5.2 and Opus 5.5 both cut their list.
    expect(score('openai', 'gpt-6.2-sol')).toBeGreaterThan(score('openai', 'gpt-6.1-sol'))
    expect(score('openai', 'gpt-6.3-astra')).toBeGreaterThan(score('openai', 'gpt-6-astra'))
    expect(score('claude_sonnet', 'claude-fable-5-2')).toBeGreaterThan(score('claude_sonnet', 'claude-fable-5'))
    expect(score('claude_sonnet', 'claude-opus-5-5')).toBeGreaterThan(score('claude_sonnet', 'claude-opus-5'))
  })

  it('still routes to a superseded default when that is all a key discovers', () => {
    expect(MODEL_PRIORITIES.best.openai).toContain('gpt-6.1-sol')
    expect(MODEL_PRIORITIES.strong.openai).toContain('gpt-6.1-sol')
    expect(MODEL_PRIORITIES.best.claude_sonnet).toContain('claude-fable-5')
    expect(preferredEfficientModel('openai', ['gpt-6.1-sol'])).toBe('gpt-6.1-sol')
    expect(preferredEfficientModel('openai', ['gpt-6-astra', 'gpt-6.3-astra'])).toBe('gpt-6.3-astra')
    // Balanced still wins over max-quality when both are on the efficient lane.
    expect(preferredEfficientModel('claude_sonnet', ['claude-fable-5', 'claude-sonnet-5-5'])).toBe('claude-sonnet-5-5')
  })
})

describe('a freshly shipped model stays selectable before it becomes a default', () => {
  it('keeps the Claude 5.6 line off the managed defaults', () => {
    // claude-*-5-6 shipped 2026-12-21, inside the seven-day bake window. Anthropic
    // made thinking mandatory on 5.6 (disabling it returns 400), and MockMate calls
    // Anthropic through the OpenAI-compatible endpoint where thinking is never
    // returned yet still counts toward max_tokens and is billed as output — which
    // inflates latency and cost on the latency-bound live lane. So 5.6 stays a
    // supported, explicitly selectable candidate and never a managed default.
    for (const id of ['claude-sonnet-5-6', 'claude-opus-5-6']) {
      expect(isCurrentChatModel('claude_sonnet', id), id).toBe(true)
      expect(modelLifecycleStatus('claude_sonnet', id), id).toBe(LIFECYCLE_STATUSES.SUPPORTED)
      expect(claudeLowLatencyThinking(id), `${id} must not be asked to disable thinking`).toBeNull()
      expect(EFFICIENT_MODEL_ORDER.claude_sonnet, `${id} must not be auto-selected yet`).not.toContain(id)
    }
    expect(MODEL_CATALOG.claude_sonnet.defaultModel).toBe('claude-sonnet-5-5')
    expect(MODEL_CATALOG.claude_opus.defaultModel).toBe('claude-opus-5-5')
    expect(MODEL_PRIORITIES.strong.claude_sonnet).toEqual(['claude-sonnet-5-5', 'claude-sonnet-5'])
    // The 5.5 lane keeps a suppressible setting, which is why it stays the default.
    expect(claudeLowLatencyThinking('claude-sonnet-5-5')).toEqual({ type: 'between_tools' })
  })
})

describe('access permissions stay separate from lifecycle', () => {
  it('drops tier-scoped models from automatic selection but not from explicit configuration', () => {
    const tierScoped = entries().filter(entry => entry.scope === 'tier')
    expect(tierScoped.length).toBeGreaterThan(0)
    for (const { family, id } of tierScoped) {
      expect(isExcludedModel(family, id), `${family}::${id} must survive explicit config`).toBe(false)
      expect(isAutoSelectableModel(family, id), `${family}::${id} must not be auto-selected`).toBe(false)
      expect(isEligibleDiscoveredModelId(family, id), `${family}::${id} discovery`).toBe(false)
    }
    // An enterprise account that pins the model keeps it; a free-tier account
    // never auto-selects it.
    expect(configuredModel('groq', { GROQ_MODEL: 'llama-3.3-70b-versatile' })).toBe('llama-3.3-70b-versatile')
    expect(configuredModel('groq', { GROQ_MODEL: 'groq/compound' })).toBe('openai/gpt-oss-120b')
    expect(preferredEfficientModel('groq', ['llama-3.3-70b-versatile', 'openai/gpt-oss-120b'])).toBe('openai/gpt-oss-120b')
  })

  it('refuses provider-wide retirements even from explicit configuration', () => {
    expect(configuredModel('openrouter', { OPENROUTER_MODEL: 'z-ai/glm-4.5' })).toBe('anthropic/claude-sonnet-5.5')
    expect(configuredModel('openai', { OPENAI_MODEL: 'gpt-4o' })).toBe('gpt-6.2-sol')
    expect(configuredModel('claude_sonnet', { ANTHROPIC_SONNET_MODEL: 'claude-sonnet-4-5' })).toBe('claude-sonnet-5-5')
  })

  it('never offers a preview-tier model as a managed default', () => {
    const previews = entries().filter(entry => entry.status === LIFECYCLE_STATUSES.PREVIEW)
    expect(previews.length).toBeGreaterThan(0)
    const defaults = new Set(Object.values(MODEL_CATALOG).map(record => record.defaultModel))
    for (const { family, id } of previews) {
      expect(defaults.has(id), `${family}::${id} is preview and must not be a catalog default`).toBe(false)
      expect(isCurrentChatModel(family, id), `${family}::${id} preview stays selectable`).toBe(true)
    }
  })

  it('keeps gateway availability route-specific', () => {
    // The same upstream model id is retired on Cerebras but still served by
    // other OpenRouter providers, so only the openrouter-keyed entry is excluded
    // and the openrouter-keyed entry for z-ai/glm-4.5 must not leak to other gateways.
    expect(isExcludedModel('cerebras', 'zai-glm-4.7')).toBe(true)
    expect(isExcludedModel('openrouter', 'z-ai/glm-4.7')).toBe(false)
    expect(isExcludedModel('openrouter', 'z-ai/glm-4.5')).toBe(true)
    expect(isExcludedModel('cerebras', 'z-ai/glm-4.5')).toBe(false)
    expect(isExcludedModel('groq', 'anthropic/claude-opus-4.1')).toBe(false)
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
    for (const id of ['gpt-4.1-nano', 'gpt-4.1-nano-2025-04-14', 'gpt-4o-2024-05-13']) {
      expect(MODEL_LIFECYCLE.openai[id]).toMatchObject({ status: 'retired', retirementAt: '2026-10-23' })
      expect(isCurrentChatModel('openai', id)).toBe(false)
    }
    // The exclusion is scoped to OpenAI ids; the same text on other providers stays eligible.
    expect(isExcludedModel('groq', 'gpt-4o')).toBe(false)
  })

  it('excludes deprecated OpenRouter gateway routes', () => {
    for (const id of ['mistralai/codestral-2508', 'anthropic/claude-opus-4.1', 'z-ai/glm-4.5']) {
      expect(isExcludedModel('openrouter', id)).toBe(true)
      expect(isCurrentChatModel('openrouter', id)).toBe(false)
      expect(isCurrentProviderChoice(`openrouter::${id}`)).toBe(false)
    }
    for (const id of ['mistralai/codestral-2508', 'mistralai/codestral-2508:batch', 'microsoft/phi-4']) {
      expect(MODEL_LIFECYCLE.openrouter[id]).toMatchObject({ status: 'unavailable', retirementAt: '2026-12-31' })
      expect(isAutoSelectableModel('openrouter', id)).toBe(false)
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

  it('excludes Groq retired ids and drops tier-restricted ids from automatic discovery', () => {
    for (const id of ['qwen/qwen3-32b', 'meta-llama/llama-4-scout-17b-16e-instruct']) {
      expect(isExcludedModel('groq', id)).toBe(true)
      // Positive chat capability alone must not resurrect a lifecycle-excluded id.
      expect(isDiscoveredChatModel('groq', id, { capabilities: { chat: true } })).toBe(false)
    }
    for (const id of ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant']) {
      expect(isExcludedModel('groq', id)).toBe(false)
      expect(isAutoSelectableModel('groq', id)).toBe(false)
      expect(isDiscoveredChatModel('groq', id, { capabilities: { chat: true } })).toBe(false)
    }
    expect(isCurrentChatModel('groq', 'openai/gpt-oss-120b')).toBe(true)
    expect(preferredEfficientModel('groq', ['llama-3.3-70b-versatile', 'openai/gpt-oss-120b'])).toBe('openai/gpt-oss-120b')
  })

  it('excludes restricted and deprecated Gemini models from automatic discovery while preserving valid tier pins', () => {
    for (const id of ['gemini-2.5-pro', 'gemini-2.5-flash']) {
      expect(isExcludedModel('gemini', id)).toBe(false)
      expect(isAutoSelectableModel('gemini', id)).toBe(false)
      expect(isDiscoveredChatModel('gemini', id, { capabilities: { chat: true } })).toBe(false)
      expect(configuredModel('gemini', { GEMINI_MODEL: id })).toBe(id)
    }
    expect(isExcludedModel('gemini', 'gemini-3.1-flash-lite')).toBe(true)
    expect(isCurrentChatModel('gemini', 'gemini-3.1-flash-lite')).toBe(false)
    expect(isDiscoveredChatModel('gemini', 'gemini-3.1-flash-lite', { capabilities: { chat: true } })).toBe(false)
    expect(isCurrentChatModel('gemini', 'gemini-3.8-flash')).toBe(true)
  })

  it('records the native-audio lifecycle chain so a future Live attempt cannot pin a dead ID', () => {
    // The competitor's headline feature broke because it pinned a native-audio
    // model that was retired. These entries are the guard against repeating it;
    // see docs/NATIVE_VOICE_DECISION.md.
    const retired = MODEL_LIFECYCLE.gemini['gemini-live-2.5-flash-native-audio']
    expect(retired).toMatchObject({ status: 'retired', suggestedAlternative: 'gemini-3.8-live' })
    expect(isCurrentChatModel('gemini', 'gemini-live-2.5-flash-native-audio')).toBe(false)

    const preview = MODEL_LIFECYCLE.gemini['gemini-2.5-flash-native-audio-preview-12-2025']
    expect(preview).toMatchObject({ retirementAt: '2027-03-31', suggestedAlternative: 'gemini-3.8-live' })

    // The GA replacement is the only native-audio ID anyone should build on, and
    // it is explicitly not wired today.
    const ga = MODEL_LIFECYCLE.gemini['gemini-3.8-live']
    expect(ga.status).toBe('supported')
    expect(ga.note).toMatch(/NOT wired/)
    for (const id of ['gemini-live-2.5-flash-native-audio', 'gemini-2.5-flash-native-audio-preview-12-2025', 'gemini-3.8-live', 'gemini-3.8-flash-tts']) {
      expect(MODEL_LIFECYCLE.gemini[id].verifiedAt).toBe('2027-01-01')
    }
    // Marking a model 'supported' is a LIFECYCLE statement, not a modality one:
    // isAutoSelectableModel() only answers "not excluded", so it stays true for
    // these. What must hold is that neither chat gate admits them, on the
    // curated path or via provider discovery, or a text request would be routed
    // to an audio model and fail.
    for (const id of ['gemini-3.8-live', 'gemini-3.8-flash-tts']) {
      expect(isCurrentChatModel('gemini', id)).toBe(false)
      expect(isDiscoveredChatModel('gemini', id, { capabilities: { chat: true }, supportedGenerationMethods: ['generateContent'] })).toBe(false)
    }
    expect(isCurrentChatModel('gemini', 'gemini-3.8-flash')).toBe(true)
  })

  it('trims whitespace before applying lifecycle exclusions to configured overrides', () => {
    expect(isExcludedModel('openai', '  GPT-4o ')).toBe(true)
    // A deprecated env override falls back to the managed default instead of routing.
    expect(configuredModel('openai', { OPENAI_MODEL: ' gpt-4o ' })).toBe('gpt-6.2-sol')
    expect(configuredModel('claude_sonnet', { ANTHROPIC_SONNET_MODEL: 'claude-sonnet-4-5' })).toBe('claude-sonnet-5-5')
    expect(configuredModel('groq', { GROQ_MODEL: ' llama-3.1-8b-instant ' })).toBe('llama-3.1-8b-instant')
    // Non-excluded overrides still win.
    expect(configuredModel('openai', { OPENAI_MODEL: ' gpt-6.2-sol ' })).toBe('gpt-6.2-sol')
    expect(configuredModel('claude_sonnet', { ANTHROPIC_SONNET_MODEL: 'claude-sonnet-5-6' })).toBe('claude-sonnet-5-6')
  })

  it('scores the new stable defaults above older models without promoting Claude 5.6', () => {
    const score = (provider, model) => modelPreferenceScore({ provider, model })
    expect(score('openai', 'gpt-6.3-astra')).toBeGreaterThan(score('openai', 'gpt-6.1-sol'))
    expect(score('openai', 'gpt-6.2-sol')).toBeGreaterThan(score('openai', 'gpt-6.1-sol'))
    expect(score('openai', 'gpt-6.2-sol')).toBeGreaterThan(score('openai', 'gpt-6-sol'))
    expect(score('claude_sonnet', 'claude-opus-5-5')).toBeGreaterThan(score('claude_sonnet', 'claude-opus-5'))
    expect(score('claude_sonnet', 'claude-sonnet-5-5')).toBeGreaterThan(score('claude_sonnet', 'claude-sonnet-5-6'))
    // A 5.6 model remains selectable, but the live lane prefers the stable default.
    expect(preferredEfficientModel('openai', ['gpt-6-luna', 'gpt-6.2-sol'])).toBe('gpt-6.2-sol')
    expect(preferredEfficientModel('claude_sonnet', ['claude-sonnet-5-5', 'claude-sonnet-5-6'])).toBe('claude-sonnet-5-5')
    expect(preferredEfficientModel('claude_sonnet', ['claude-sonnet-5-6'])).toBe('claude-sonnet-5-6')
    expect(MODEL_PRIORITIES.best.openai[0]).toBe('gpt-6.3-astra')
  })
})

describe('OpenAI audio/Realtime/transcription mappings (official deprecations page)', () => {
  it('maps each Jan 20, 2027 row to its official replacement', () => {
    const expected = {
      'gpt-realtime': 'gpt-realtime-2.1',
      'gpt-realtime-2025-08-28': 'gpt-realtime-2.1',
      'gpt-realtime-mini': 'gpt-realtime-2.1-mini',
      'gpt-4o-realtime': 'gpt-realtime-2.1',
      'gpt-4o-mini-realtime': 'gpt-realtime-2.1-mini',
      'gpt-audio': 'gpt-audio-1.5',
      'gpt-4o-audio': 'gpt-audio-1.5',
      'gpt-audio-mini': 'gpt-audio-1.5',
      'gpt-4o-mini-audio': 'gpt-audio-1.5',
    }
    for (const [id, alt] of Object.entries(expected)) {
      expect(MODEL_LIFECYCLE.openai[id], id).toMatchObject({ suggestedAlternative: alt, retirementAt: '2027-01-20' })
      expect(isExcludedModel('openai', id), id).toBe(true)
    }
  })

  it('holds the conflicting Dec 2025 mini-transcribe snapshot to the earlier Jan 20 deadline', () => {
    expect(MODEL_LIFECYCLE.openai['gpt-4o-mini-transcribe-2025-12-15']).toMatchObject({
      retirementAt: '2027-01-20', suggestedAlternative: 'gpt-live-transcribe',
    })
    expect(MODEL_LIFECYCLE.openai['gpt-4o-mini-transcribe-2025-03-20']).toMatchObject({
      retirementAt: '2027-01-20', suggestedAlternative: 'gpt-4o-mini-transcribe-2025-12-15',
    })
  })

  it('keeps batch transcription replacements batch-compatible', () => {
    for (const id of ['whisper-1', 'gpt-4o-transcribe', 'gpt-4o-transcribe-diarize']) {
      expect(MODEL_LIFECYCLE.openai[id], id).toMatchObject({ suggestedAlternative: 'gpt-transcribe', retirementAt: '2027-02-26' })
    }
  })

  it('covers image and far-future realtime/live retirements', () => {
    expect(MODEL_LIFECYCLE.openai['gpt-image-2']).toMatchObject({ retirementAt: '2027-02-10', suggestedAlternative: 'gpt-image-2.6-sunburst' })
    expect(isExcludedModel('openai', 'gpt-image-2')).toBe(true)
    expect(MODEL_LIFECYCLE.openai['gpt-realtime-2']).toMatchObject({ retirementAt: '2027-06-01', suggestedAlternative: 'gpt-realtime-2.1' })
    expect(MODEL_LIFECYCLE.openai['gpt-live-1']).toMatchObject({ retirementAt: '2027-06-01', suggestedAlternative: 'gpt-live-1.1' })
  })

  it('marks the replacement audio models themselves as supported', () => {
    for (const id of ['gpt-audio-1.5', 'gpt-realtime-2.1', 'gpt-realtime-2.1-mini', 'gpt-transcribe', 'gpt-live-transcribe', 'gpt-live-1.1']) {
      expect(modelLifecycleStatus('openai', id), id).toBe(LIFECYCLE_STATUSES.SUPPORTED)
      expect(isExcludedModel('openai', id), id).toBe(false)
    }
  })

  it('does not invent a concrete successor for the cyber preview', () => {
    expect(MODEL_LIFECYCLE.openai['gpt-5.5-cyber-preview'].suggestedAlternative).toBeUndefined()
    expect(isExcludedModel('openai', 'gpt-5.5-cyber-preview')).toBe(true)
  })
})

describe('OpenRouter expiration_route entries', () => {
  it('excludes route-expiring models with route-scoped replacements', () => {
    expect(MODEL_LIFECYCLE.openrouter['google/gemini-3.6-flash']).toMatchObject({ retirementAt: '2027-01-28', suggestedAlternative: 'google/gemini-3.8-flash' })
    expect(isExcludedModel('openrouter', 'google/gemini-3.6-flash')).toBe(true)
    // Route-scoped only: the first-party Gemini model stays selectable direct.
    expect(isExcludedModel('gemini', 'gemini-3.6-flash')).toBe(false)
    expect(MODEL_LIFECYCLE.openrouter['moonshotai/kimi-k2.5']).toMatchObject({ retirementAt: '2027-01-26', suggestedAlternative: 'moonshotai/kimi-k2.6' })
    expect(MODEL_LIFECYCLE.openrouter['anthropic/claude-sonnet-4.5']).toMatchObject({ retirementAt: '2027-03-30' })
  })

  it('never silently converts an expired :free selection into a paid default', () => {
    expect(isExcludedModel('openrouter', 'poolside/laguna-s-2.1:free')).toBe(true)
    expect(configuredModel('openrouter', { OPENROUTER_MODEL: 'poolside/laguna-s-2.1:free' })).toBe('openrouter/free')
    // A live explicit choice still wins untouched.
    expect(configuredModel('openrouter', { OPENROUTER_MODEL: 'some/provider-model-1' })).toBe('some/provider-model-1')
  })
})
