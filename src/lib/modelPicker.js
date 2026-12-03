import { MODEL_CATALOG, OPENROUTER_FREE_ROUTE, modelPreferenceScore as score } from '../../shared/modelRegistry.js'
import { getScopedItem, setScopedItem, removeScopedItem } from './accountScope'
import { isCurrentChatModel, isCurrentProviderChoice, isEligibleDiscoveredModelId } from '../../shared/currentModels.js'

const PROVIDER_LABELS = {
  openai: 'OpenAI', claude_sonnet: 'Anthropic', gemini: 'Gemini',
  groq: 'Groq', cerebras: 'Cerebras', openrouter: 'OpenRouter', custom: 'Custom',
}


// Show only current, key-discovered text models; audio/preview/deprecated
// models never belong in the interview-answer picker.
export function curateModelOptions(models = [], { maxPerProvider = 3, includeDiscovered = false } = {}) {
  const groups = new Map()
  for (const model of models) {
    if (!model?.id || !model?.provider) continue
    if (includeDiscovered ? !isExactLiveChoice(model.id) : !isCurrentChatModel(model.provider, model.model)) continue
    if (!groups.has(model.provider)) groups.set(model.provider, [])
    groups.get(model.provider).push(model)
  }
  const out = []
  for (const [provider, list] of groups) {
    const chosen = [...list].sort((a, b) => score(b) - score(a) || String(a.model).localeCompare(String(b.model))).slice(0, maxPerProvider)
    for (const model of chosen) out.push({ ...model, providerLabel: PROVIDER_LABELS[provider] || provider })
  }
  return out
}

export function configuredProviderNames(models = [], providers = []) {
  const names = new Set()
  for (const model of models) {
    if (isCurrentChatModel(model.provider, model.model)) names.add(PROVIDER_LABELS[model.provider] || model.provider)
  }
  if (!names.size) {
    for (const p of providers) {
      const id = String(p.id || '')
      const family = id.startsWith('openai') || id === 'gpt_6_astra' ? 'OpenAI'
        : id.startsWith('claude') ? 'Anthropic'
          : id.startsWith('gemini') ? 'Gemini'
            : PROVIDER_LABELS[id] || p.label || id
      if (family) names.add(family)
    }
  }
  return [...names]
}

export function curateProviderFallbacks(providers = []) {
  const preferred = { openai: 'openai_mini', anthropic: 'claude_haiku', gemini: 'gemini_flash_lite' }
  const family = id => String(id || '').startsWith('openai') || id === 'gpt_6_astra' ? 'openai'
    : String(id || '').startsWith('claude') ? 'anthropic'
      : String(id || '').startsWith('gemini') ? 'gemini' : String(id || '')
  const ordered = [...providers].filter(p => isCurrentProviderChoice(p.id))
    .sort((a, b) => Number(b.id === preferred[family(b.id)]) - Number(a.id === preferred[family(a.id)]))
  const seen = new Set(); const out = []
  for (const provider of ordered) {
    const group = family(provider.id)
    if (!group || seen.has(group)) continue
    seen.add(group); out.push(provider)
  }
  return out
}

function isExactLiveChoice(id) {
  if (typeof id !== 'string' || id === OPENROUTER_FREE_ROUTE) return false
  const parts = id.split('::')
  if (parts.length !== 2) return false
  const [provider, model] = parts
  // Exact choices come from backend-confirmed rows or a saved discovery selection.
  return provider !== 'custom' && Object.hasOwn(PROVIDER_LABELS, provider)
    && isEligibleDiscoveredModelId(provider, model)
}

function isLiveChoice(id) {
  return typeof id === 'string' && (id.includes('::') ? isExactLiveChoice(id) : isCurrentProviderChoice(id))
}

function liveProviderFamily(id) {
  const key = MODEL_CATALOG[id]?.envKey
  if (key === 'ANTHROPIC_API_KEY') return 'claude_sonnet'
  return key?.replace('_API_KEY', '').toLowerCase() || id
}

export function liveModelOptions(providers, discovery, preferred, { query = '' } = {}) {
  const aliases = providers.filter(row => isLiveChoice(row?.id) && row.id && !row.id.includes('::'))
  const families = new Set(aliases.map(({ id }) => liveProviderFamily(id)))
  const confirmed = Array.isArray(discovery?.models) && Array.isArray(discovery?.discoveredProviders)
  const checked = new Set(confirmed ? discovery.discoveredProviders : [])
  const isConfigured = row => row && row.id === `${row.provider}::${row.model}` && families.has(row.provider)
  const listed = confirmed ? discovery.models.filter(row => isConfigured(row) && checked.has(row.provider)) : []
  const cached = confirmed && Array.isArray(discovery.cachedModels)
    ? discovery.cachedModels.filter(row => isConfigured(row) && !checked.has(row.provider))
      .map(row => ({ ...row, unconfirmed: true, cached: true }))
    : []
  const models = [...new Map([...listed, ...cached].map(row => [row.id, row])).values()]
  const search = query.trim().toLowerCase()
  const matches = search ? models.filter(row => `${row.model} ${row.label || ''}`.toLowerCase().includes(search)) : models
  const exact = curateModelOptions(matches, { includeDiscovered: true }).map(row => ({ ...row, label: row.label || `${row.providerLabel} · ${row.model}` }))
  if (preferred && isExactLiveChoice(preferred) && !exact.some(row => row.id === preferred)) {
    const [provider, model] = preferred.split('::')
    const modelRecord = models.find(row => row.id === preferred)
    if (modelRecord || (families.has(provider) && !checked.has(provider))) {
      exact.push({
        id: preferred, provider, label: modelRecord?.label || `${PROVIDER_LABELS[provider]} · ${model}`,
        unconfirmed: !modelRecord || modelRecord.unconfirmed === true, cached: modelRecord?.cached === true,
      })
    }
  }
  return [...exact, ...aliases.map(row => {
    const family = liveProviderFamily(row.id)
    const label = row.model ? `${PROVIDER_LABELS[family]} · ${row.model}` : `${PROVIDER_LABELS[family]} · ${row.id.replaceAll('_', ' ')}`
    return { ...row, label: `${label} (provider route)` }
  })]
}

export function loadModelSelection() {
  const selected = getScopedItem('llmProvider', '') || ''
  if (isLiveChoice(selected) && isCurrentProviderChoice(selected)) return selected
  if (selected.startsWith('{')) {
    try {
      const { discoveredModel } = JSON.parse(selected)
      if (isExactLiveChoice(discoveredModel)) return discoveredModel
    } catch {}
  }
  removeScopedItem('llmProvider')
  return ''
}

export function persistModelSelection(value, { discovered = false } = {}) {
  if (!value || !isLiveChoice(value)) return removeScopedItem('llmProvider')
  if (isCurrentProviderChoice(value)) return setScopedItem('llmProvider', value)
  if (discovered) return setScopedItem('llmProvider', JSON.stringify({ discoveredModel: value }))
  return removeScopedItem('llmProvider')
}

// A saved primary model must still belong to a currently configured provider.
// If its key was removed or the model retired, Live must use healthy auto routing.
export function resolveLiveProviderSelection(preferred, providers = []) {
  if (!preferred || !isLiveChoice(preferred)) return ''
  return providers.some(p => p?.id === preferred) ? preferred : ''
}
