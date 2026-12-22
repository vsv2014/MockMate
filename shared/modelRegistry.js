export const OPENROUTER_FREE_ROUTE = 'openrouter::openrouter/free'

// Provider-specific lifecycle exclusions override discovery, including id-only records.
// Deprecated is not the same as retired: exclude from new automatic selections.
export const MODEL_LIFECYCLE = {
  gemini: {
    'gemini-4-argon': { status: 'deprecated', suggestedAlternative: 'gemini-4-carbon', source: 'https://ai.google.dev/gemini-api/docs/deprecations' },
    'gemini-3.7-flash': { status: 'deprecated', suggestedAlternative: 'gemini-3.8-flash', source: 'https://ai.google.dev/gemini-api/docs/deprecations' },
    'gemini-3.5-flash': { status: 'deprecated', suggestedAlternative: 'gemini-3.6-flash', source: 'https://ai.google.dev/gemini-api/docs/deprecations' },
    'gemini-3.1-flash-lite': { status: 'deprecated', retirementAt: '2027-05-07', suggestedAlternative: 'gemini-3.5-flash-lite', source: 'https://ai.google.dev/gemini-api/docs/deprecations' },
    'gemini-2.5-pro': { status: 'deprecated', retirementAt: '2026-12-01', suggestedAlternative: 'gemini-3.8-flash', source: 'https://ai.google.dev/gemini-api/docs/deprecations' },
    'gemini-2.5-flash': { status: 'deprecated', suggestedAlternative: 'gemini-3.5-flash-lite', source: 'https://ai.google.dev/gemini-api/docs/deprecations' },
  },
  openai: {
    ...Object.fromEntries(['gpt-5', 'gpt-5-2025-08-07', 'gpt-5-mini', 'gpt-5-mini-2025-08-07', 'gpt-5-nano', 'gpt-5-nano-2025-08-07', 'gpt-5-pro', 'gpt-5-pro-2025-10-06', 'o3', 'o3-2025-04-16', 'o3-pro', 'o3-pro-2025-06-10'].map(id => [id, { status: 'retired', retirementAt: '2026-12-11', announcedAt: '2026-06-11', source: 'https://developers.openai.com/api/docs/deprecations' }])),
    ...Object.fromEntries(['gpt-4.1-nano', 'gpt-4.1-nano-2025-04-14', 'gpt-4o-2024-05-13'].map(id => [id, { status: 'retired', retirementAt: '2026-10-23', announcedAt: '2026-04-22', source: 'https://developers.openai.com/api/docs/deprecations' }])),
    ...Object.fromEntries(['gpt-4o', 'gpt-4o-2024-08-06', 'gpt-4o-2024-11-20', 'gpt-4o-mini', 'gpt-4o-mini-2024-07-18', 'gpt-4.1', 'gpt-4.1-2025-04-14', 'gpt-4.1-mini', 'gpt-4.1-mini-2025-04-14'].map(id => [id, { status: 'deprecated', retirementAt: '2027-01-14', announcedAt: '2026-10-14', suggestedAlternative: 'gpt-6-luna', source: 'https://developers.openai.com/api/docs/deprecations' }])),
  },
  openrouter: {
    'mistralai/codestral-2508': { status: 'deprecated', retirementAt: '2026-12-31', verifiedAt: '2026-12-22', source: 'https://openrouter.ai/mistralai/codestral-2508' },
    'anthropic/claude-opus-4.1': { status: 'deprecated', retirementAt: '2027-01-08', verifiedAt: '2026-12-22', source: 'https://openrouter.ai/anthropic/claude-opus-4.1' },
    'z-ai/glm-4.5': { status: 'deprecated', retirementAt: '2026-12-31', verifiedAt: '2026-12-18', source: 'https://openrouter.ai/z-ai/glm-4.5' },
  },
  claude_sonnet: {
    ...Object.fromEntries(['claude-opus-4-5', 'claude-opus-4-5-20251101'].map(id => [id, { status: 'deprecated', retirementAt: '2027-01-22', announcedAt: '2026-11-23', suggestedAlternative: 'claude-opus-5-5', source: 'https://platform.claude.com/docs/en/about-claude/model-deprecations' }])),
    ...Object.fromEntries(['claude-sonnet-4-5', 'claude-sonnet-4-5-20250929'].map(id => [id, { status: 'retired', retirementAt: '2026-11-30', source: 'https://platform.claude.com/docs/en/about-claude/model-deprecations' }])),
    ...Object.fromEntries(['claude-opus-4-1', 'claude-opus-4-1-20250805', 'claude-opus-4-20250514', 'claude-sonnet-4-20250514', 'claude-3-7-sonnet-20250219', 'claude-3-5-haiku-20241022', 'claude-3-haiku-20240307'].map(id => [id, { status: 'retired', source: 'https://platform.claude.com/docs/en/about-claude/model-deprecations' }])),
  },
  groq: {
    ...Object.fromEntries(['groq/compound', 'groq/compound-mini', 'qwen/qwen3-32b', 'meta-llama/llama-4-scout-17b-16e-instruct'].map(id => [id, { status: 'retired', source: 'https://console.groq.com/docs/changelog' }])),
    ...Object.fromEntries(['qwen/qwen3.6-27b', 'llama-3.1-8b-instant', 'llama-3.3-70b-versatile'].map(id => [id, { status: 'deprecated', source: 'https://console.groq.com/docs/changelog', note: 'Enterprise committed-spend contracts may retain access' }])),
  },
  cerebras: {
    'zai-glm-4.7': {
      status: 'deprecated', announcedAt: '2026-08-17', verifiedAt: '2026-11-11',
      source: 'https://inference-docs.cerebras.ai/support/deprecation',
      // App-selected active candidate, not a claimed provider migration directive.
      suggestedAlternative: 'gpt-oss-120b',
    },
  },
}
export function isExcludedModel(provider, model) {
  return ['deprecated', 'retired'].includes(MODEL_LIFECYCLE[provider]?.[String(model || '').trim().toLowerCase()]?.status)
}

// Provider/model configuration shared by UI and execution. Keys remain server-side.
export const MODEL_CATALOG = {
  openai: { score: 220, label: 'OpenAI · GPT-6.1 Sol (balanced)', envKey: 'OPENAI_API_KEY', baseURL: 'https://api.openai.com/v1', envOverrides: ['OPENAI_MODEL', 'OPENAI_BALANCED_MODEL'], defaultModel: 'gpt-6.1-sol' },
  openai_mini: { score: 210, label: 'OpenAI · GPT-6 Luna (fast)', envKey: 'OPENAI_API_KEY', baseURL: 'https://api.openai.com/v1', envOverrides: ['OPENAI_MINI_MODEL', 'OPENAI_FAST_MODEL'], defaultModel: 'gpt-6-luna' },
  gpt_6_astra: { score: 240, label: 'OpenAI · GPT-6 Astra (maximum quality)', envKey: 'OPENAI_API_KEY', baseURL: 'https://api.openai.com/v1', envOverrides: ['OPENAI_MAX_MODEL'], defaultModel: 'gpt-6-astra' },
  gemini_flash_lite: { score: 190, label: 'Gemini 3.5 Flash-Lite (fast)', envKey: 'GEMINI_API_KEY', baseURL: 'https://generativelanguage.googleapis.com/v1beta/openai/', envOverrides: ['GEMINI_FLASH_LITE_MODEL'], defaultModel: 'gemini-3.5-flash-lite' },
  gemini_3_flash: { score: 220, label: 'Gemini 3.8 Flash (quality)', envKey: 'GEMINI_API_KEY', baseURL: 'https://generativelanguage.googleapis.com/v1beta/openai/', envOverrides: ['GEMINI_3_MODEL'], defaultModel: 'gemini-3.8-flash' },
  gemini: { score: 200, label: 'Gemini 3.6 Flash (balanced)', envKey: 'GEMINI_API_KEY', baseURL: 'https://generativelanguage.googleapis.com/v1beta/openai/', envOverrides: ['GEMINI_MODEL'], defaultModel: 'gemini-3.6-flash' },
  groq: { score: 180, label: 'Groq · GPT-OSS 120B', envKey: 'GROQ_API_KEY', baseURL: 'https://api.groq.com/openai/v1', envOverrides: ['GROQ_MODEL'], defaultModel: 'openai/gpt-oss-120b' },
  cerebras: { score: 170, label: 'Cerebras · GPT-OSS 120B', envKey: 'CEREBRAS_API_KEY', baseURL: 'https://api.cerebras.ai/v1', envOverrides: ['CEREBRAS_MODEL'], defaultModel: 'gpt-oss-120b' },
  openrouter: { score: 200, label: 'OpenRouter · multi-model gateway', envKey: 'OPENROUTER_API_KEY', baseURL: 'https://openrouter.ai/api/v1', envOverrides: ['OPENROUTER_MODEL'], defaultModel: 'anthropic/claude-sonnet-5.5' },
  claude_fable: { score: 240, label: 'Claude Fable 5 (maximum quality)', envKey: 'ANTHROPIC_API_KEY', baseURL: 'https://api.anthropic.com/v1/', envOverrides: ['ANTHROPIC_FABLE_MODEL'], defaultModel: 'claude-fable-5' },
  claude_opus: { score: 220, label: 'Claude Opus 5', envKey: 'ANTHROPIC_API_KEY', baseURL: 'https://api.anthropic.com/v1/', envOverrides: ['ANTHROPIC_OPUS_MODEL'], defaultModel: 'claude-opus-5' },
  claude_sonnet: { score: 200, label: 'Claude Sonnet 5.5 (balanced)', envKey: 'ANTHROPIC_API_KEY', baseURL: 'https://api.anthropic.com/v1/', envOverrides: ['ANTHROPIC_SONNET_MODEL', 'ANTHROPIC_SONNET5_MODEL'], defaultModel: 'claude-sonnet-5-5' },
  claude_haiku: { score: 130, label: 'Claude Haiku 5.5 (fast)', envKey: 'ANTHROPIC_API_KEY', baseURL: 'https://api.anthropic.com/v1/', envOverrides: ['ANTHROPIC_HAIKU_MODEL'], defaultModel: 'claude-haiku-5-5' },
}

// Previous Claude generation, still active at Anthropic. Kept as discovery-time
// fallbacks for keys/workspaces that cannot reach the 5.5 models yet.
const CLAUDE_PREVIOUS = { sonnet: 'claude-sonnet-5', haiku: 'claude-haiku-4-5-20251001' }

export function configuredModel(alias, env = {}) {
  const record = MODEL_CATALOG[alias]
  if (!record) return undefined
  const family = record.envKey === 'ANTHROPIC_API_KEY' ? 'claude_sonnet' : record.envKey.replace('_API_KEY', '').toLowerCase()
  return record.envOverrides.map(name => env[name]).find(id => typeof id === 'string' && id.trim() && !isExcludedModel(family, id.trim()))?.trim() || record.defaultModel
}

export const MODEL_PRIORITIES = {
  fast: { gemini: [MODEL_CATALOG.gemini_flash_lite.defaultModel], openai: [MODEL_CATALOG.openai_mini.defaultModel], claude_sonnet: [MODEL_CATALOG.claude_haiku.defaultModel, CLAUDE_PREVIOUS.haiku] },
  strong: { openai: ['gpt-6.2-sol', MODEL_CATALOG.openai.defaultModel, 'gpt-6-sol'], claude_sonnet: ['claude-sonnet-5-6', MODEL_CATALOG.claude_sonnet.defaultModel, CLAUDE_PREVIOUS.sonnet], gemini: [MODEL_CATALOG.gemini_3_flash.defaultModel, MODEL_CATALOG.gemini.defaultModel], openrouter: [MODEL_CATALOG.openrouter.defaultModel] },
  best: { openai: ['gpt-6.3-astra', MODEL_CATALOG.gpt_6_astra.defaultModel, MODEL_CATALOG.openai.defaultModel, 'gpt-6-sol'], claude_sonnet: [MODEL_CATALOG.claude_fable.defaultModel, 'claude-opus-5-6', MODEL_CATALOG.claude_opus.defaultModel, MODEL_CATALOG.claude_sonnet.defaultModel], gemini: [MODEL_CATALOG.gemini_3_flash.defaultModel, MODEL_CATALOG.gemini.defaultModel], openrouter: [MODEL_CATALOG.openrouter.defaultModel] },
}

// Curated secondary candidates share policy with the preferred defaults above.
const EXTRA_SCORES = {
  openai: { 'gpt-6.3-astra': 245, 'gpt-6.2-sol': 225, 'gpt-6-sol': 190 },
  groq: { 'qwen/qwen3.8-27b': 160, 'openai/gpt-oss-20b': 125 },

  claude_sonnet: { 'claude-opus-5-6': 225, 'claude-sonnet-5-6': 205, [CLAUDE_PREVIOUS.sonnet]: 190, [CLAUDE_PREVIOUS.haiku]: 120 },
}
// Anthropic publishes undated aliases and dated snapshots (claude-haiku-4-5-20251001).
const withoutAnthropicDate = id => String(id || '').replace(/-\d{8}$/, '')
export function modelPreferenceScore(model) {
  const id = String(model.model || model.id || '')
  const family = model.provider
  const match = Object.values(MODEL_CATALOG).find(record => {
    const anthropic = record.envKey === 'ANTHROPIC_API_KEY'
    const recordFamily = anthropic ? 'claude_sonnet' : record.envKey.replace('_API_KEY', '').toLowerCase()
    return recordFamily === family && (record.defaultModel === id
      || (anthropic && withoutAnthropicDate(record.defaultModel) === withoutAnthropicDate(id)))
  })
  const extra = EXTRA_SCORES[family]
  return match?.score || extra?.[id]
    || (family === 'claude_sonnet' && Object.entries(extra || {}).find(([known]) => withoutAnthropicDate(known) === withoutAnthropicDate(id))?.[1])
    || 20
}

// A balanced, interview-oriented order: prefer capable fast/balanced models over
// expensive maximum-reasoning models. This is a curated preference, NOT a live
// pricing, latency, or answer-quality benchmark. Only provider-discovered model
// IDs are eligible; the runtime must still successfully probe the chosen model.
export const EFFICIENT_MODEL_ORDER = {
  openai: ['gpt-6.2-sol', 'gpt-6.1-sol', 'gpt-6-luna', 'gpt-6-sol', 'gpt-6.3-astra', 'gpt-6-astra'],
  gemini: ['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite'],
  claude_sonnet: ['claude-sonnet-5-6', 'claude-sonnet-5-5', 'claude-sonnet-5', 'claude-haiku-5-5', 'claude-haiku-4-5-20251001', 'claude-opus-5-6', 'claude-opus-5', 'claude-fable-5'],
  groq: ['openai/gpt-oss-120b', 'qwen/qwen3.8-27b', 'openai/gpt-oss-20b'],
  cerebras: ['gpt-oss-120b'],
  openrouter: [MODEL_CATALOG.openrouter.defaultModel],
}

export function preferredEfficientModel(provider, discoveredIds = []) {
  const ids = [...new Set(discoveredIds.filter(id => typeof id === 'string' && id.trim() && !isExcludedModel(provider, id)))]
  if (!ids.length) return null
  const order = EFFICIENT_MODEL_ORDER[provider] || []
  const priority = id => {
    const index = order.findIndex(preferred => withoutAnthropicDate(preferred) === withoutAnthropicDate(id))
    return index < 0 ? Number.POSITIVE_INFINITY : index
  }
  return ids.sort((a, b) => priority(a) - priority(b)
    || modelPreferenceScore({ provider, model: b }) - modelPreferenceScore({ provider, model: a })
    || a.localeCompare(b))[0]
}

// Claude 5-generation models think by default. Through the OpenAI-compatible
// endpoint that thinking is never returned, still counts toward max_tokens, is
// billed as output, and reasoning_effort is ignored. Live answers are latency
// bound, so request the lowest thinking mode each model accepts:
//  - "disabled": Sonnet 5, Opus 5 (at effort high or below), Haiku 5.5 (at effort
//    high or below), and the 4.x models where thinking is already off by default.
//  - "between_tools": Sonnet 5.5 rejects "enabled" and "disabled"; this is the
//    only way to suppress up-front thinking on 5.5. It does NOT accept
//    budget_tokens — that field is legacy (deprecated on 4.6, rejected on 4.7+).
//    A 400 does not establish which field was rejected. The adapter records
//    bounded diagnostic categories and retries without thinking once.
//    All these models still have a total completion cap. completionBudget in
//    core.js can add heuristic headroom, including on the adaptive retry.
// Fable, Mythos, Opus 5.5, Opus 5.6 and Sonnet 5.6 cannot turn thinking off:
// return null and send nothing (Anthropic Dec 21, 2026: turning thinking off on
// Opus 5.6 / Sonnet 5.6 returns an error).
export function claudeLowLatencyThinking(model) {
  const id = withoutAnthropicDate(String(model || '').toLowerCase())
  if (id === 'claude-sonnet-5-5') return { type: 'between_tools' }
  if (/^claude-(?:sonnet-5|opus-5|haiku-5-5|haiku-4-5|sonnet-4-[56]|opus-4-[5-8])$/.test(id)) return { type: 'disabled' }
  return null
}

/**
 * Detect whether a provider/model combination uses internal reasoning that
 * counts against the completion cap. A larger floor adds headroom; it cannot
 * guarantee visible output or reserve a separate reasoning/text allocation.
 */
export function isThinkingModel(providerId, model) {
  const prov = String(providerId || '')
  const id = String(model || '').toLowerCase()
  // Identify model families rather than assuming every model at a host reasons.
  // Handles both bare model ids (gpt-oss-120b) and provider-prefixed ids from
  // gateways like OpenRouter (openai/gpt-oss-120b, anthropic/claude-sonnet-5.5).
  if (/(?:^|\/)gpt-oss-/.test(id)) return true
  if (/(?:^|\/)gpt-6(?:\.\d+)?-(?:astra|sol)(?:$|-)/.test(id)) return true
  if (/(?:^|\/)claude-(?:fable|mythos|opus-5|sonnet-5|haiku-5)/.test(id)) return true
  // Provider-level: OpenRouter serves thinking models from many providers.
  if (prov === 'openrouter') return true
  return false
}

// Human-readable model name for settings and diagnostics UI. Catalog defaults reuse
// their curated label without the routing hint; other ids are formatted directly.
export function modelDisplayName(model) {
  const id = String(model || '').trim()
  if (!id) return ''
  const record = Object.values(MODEL_CATALOG).find(r => (r.envKey !== 'OPENROUTER_API_KEY' && r.defaultModel === id)
    || (r.envKey === 'ANTHROPIC_API_KEY' && withoutAnthropicDate(r.defaultModel) === withoutAnthropicDate(id)))
  if (record) return record.label.replace(/^OpenAI · /, '').replace(/\s*\([^)]*\)\s*$/, '')
  const claude = withoutAnthropicDate(id).match(/^claude-([a-z]+)-(\d+)(?:-(\d+))?$/i)
  if (claude) return `Claude ${claude[1][0].toUpperCase()}${claude[1].slice(1)} ${claude[2]}${claude[3] ? `.${claude[3]}` : ''}`
  const gemini = id.match(/^gemini-([\d.]+)-(flash-lite|flash|pro)$/i)
  if (gemini) return `Gemini ${gemini[1]} ${gemini[2].split('-').map(w => w[0].toUpperCase() + w.slice(1)).join('-')}`
  const gpt = id.match(/^gpt-([\d.]+)-([a-z]+)$/i)
  if (gpt) return `GPT-${gpt[1]} ${gpt[2][0].toUpperCase()}${gpt[2].slice(1)}`
  return id
}


export const CURRENT_MODELS = {
  openai: /^(?:gpt-6(?:\.\d+)?-(?:astra|sol|luna))$/i,
  claude_sonnet: /^claude-(?:(?:fable|opus|sonnet)-5(?:-\d+)?|haiku-[45]-5(?:-\d{8})?)$/i,
  gemini: /^gemini-(?:3\.8-flash|3\.6-flash|3\.5-flash-lite)$/i,
  groq: /^(?:openai\/gpt-oss-(?:120b|20b)|qwen\/qwen3\.8-27b)$/i,
  cerebras: /^gpt-oss-120b$/i,
  openrouter: /^[a-z][a-z0-9._-]*\/[a-z][a-z0-9._-]*$/i,
}

export const EMBEDDING_MODELS = { openai: "text-embedding-3-small", gemini: "gemini-embedding-001" }

export function usesCompletionTokenBudget(baseURL, model) {
  return /^https:\/\/api\.openai\.com\/v1\/?$/i.test(String(baseURL || ''))
    && /^gpt-(?:[6-9]|[1-9]\d+)(?:\.\d+)?-/i.test(String(model || ''))
}

// Official key-management destinations. Keys identify provider accounts/projects,
// while the execution registry resolves models separately.
export const PROVIDER_KEY_LINKS = {
  groq: { href: 'https://console.groq.com/keys', label: 'Create Groq API key' },
  gemini: { href: 'https://aistudio.google.com/apikey', label: 'Create Gemini API key' },
  openai: { href: 'https://platform.openai.com/api-keys', label: 'Create OpenAI API key' },
  anthropic: { href: 'https://platform.claude.com/settings/keys', label: 'Create Claude API key' },
  cerebras: { href: 'https://cloud.cerebras.ai', label: 'Cerebras Console → API Keys' },
  openrouter: { href: 'https://openrouter.ai/keys', label: 'Create OpenRouter API key' },
  deepgram: { href: 'https://console.deepgram.com', label: 'Deepgram Console → Settings → API Keys' },
}
