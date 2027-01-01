// Offline lifecycle-routing fixture (network boundary stubbed).
//
// Stubs global fetch at the provider /models boundary so listModels()
// exercises its real request construction and response parsing. Same fixture
// expectations on the affected revision (main pre-fix) vs this branch:
//   - RED on main: wrong audio replacement mappings, expired OpenRouter
//     routes still discovered, expired :free env choice not protected.
//   - GREEN here: official mappings, expiration-aware discovery, free guard.
//   - Healthy neighbors (gpt-6.2-sol, Groq GPT-OSS, OR Claude Sonnet) pass on both.
//
// No live credentials are used; keys below are inert fixture strings.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { listModels } from './core.js'
import { MODEL_LIFECYCLE, configuredModel } from '../../shared/modelRegistry.js'

const PROVIDER_KEYS = ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'GROQ_API_KEY', 'CEREBRAS_API_KEY', 'OPENROUTER_API_KEY']
const PAST = '2020-01-01'

function modelsResponse(rows) {
  return { ok: true, status: 200, json: async () => ({ data: rows }) }
}

let savedEnv

beforeEach(() => {
  savedEnv = {}
  for (const k of PROVIDER_KEYS) { savedEnv[k] = process.env[k]; delete process.env[k] }
  process.env.OPENAI_API_KEY = 'fixture-openai-key'
  process.env.GROQ_API_KEY = 'fixture-groq-key'
  process.env.OPENROUTER_API_KEY = 'fixture-openrouter-key'

  vi.stubGlobal('fetch', vi.fn(async url => {
    const u = String(url)
    if (u.includes('api.openai.com')) {
      return modelsResponse([
        { id: 'gpt-4o' }, // deprecated Jan 14, 2027 — must not be discovered
        { id: 'gpt-6.2-sol' }, // healthy neighbor — must be discovered
        { id: 'gpt-6-luna', expiration_date: PAST }, // expired route metadata — must not be discovered
        { id: 'gpt-audio' }, // audio modality — never a chat candidate
        { id: 'gpt-audio-1.5' }, // replacement audio model — still not a chat candidate
      ])
    }
    if (u.includes('api.groq.com')) {
      return modelsResponse([{ id: 'openai/gpt-oss-120b', capabilities: { chat: true } }]) // healthy neighbor
    }
    if (u.includes('openrouter.ai')) {
      return modelsResponse([
        { id: 'anthropic/claude-sonnet-5.5', architecture: { input_modalities: ['text'], output_modalities: ['text'] } }, // healthy neighbor
        { id: 'poolside/laguna-s-2.1:free', expiration_date: PAST, architecture: { input_modalities: ['text'], output_modalities: ['text'] } }, // expired :free route
      ])
    }
    return { ok: false, status: 404, json: async () => ({}) }
  }))
})

afterEach(() => {
  vi.unstubAllGlobals()
  for (const k of PROVIDER_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k]
    else process.env[k] = savedEnv[k]
  }
})

describe('lifecycle routing fixture (stubbed provider boundary)', () => {
  it('discovers healthy neighbors and excludes retired, expired, and non-chat models', async () => {
    const models = await listModels()
    const ids = new Set(models.map(m => `${m.provider}::${m.model}`))

    // Healthy neighboring cases (must pass before and after the fix).
    expect(ids.has('openai::gpt-6.2-sol')).toBe(true)
    expect(ids.has('groq::openai/gpt-oss-120b')).toBe(true)
    expect(ids.has('openrouter::anthropic/claude-sonnet-5.5')).toBe(true)

    // Retired/deprecated chat models are never offered.
    expect(ids.has('openai::gpt-4o')).toBe(false)
    // Expired routes (expiration_date in the past) are never offered.
    expect(ids.has('openai::gpt-6-luna')).toBe(false)
    expect(ids.has('openrouter::poolside/laguna-s-2.1:free')).toBe(false)
    // Audio models are never chat candidates, including their replacements:
    // catalog suggestions stay separate from automatic chat fallbacks.
    expect(ids.has('openai::gpt-audio')).toBe(false)
    expect(ids.has('openai::gpt-audio-1.5')).toBe(false)
  })

  it('maps Jan 20, 2027 audio/realtime retirements to endpoint-compatible replacements', () => {
    expect(MODEL_LIFECYCLE.openai['gpt-audio'].suggestedAlternative).toBe('gpt-audio-1.5')
    expect(MODEL_LIFECYCLE.openai['gpt-4o-audio'].suggestedAlternative).toBe('gpt-audio-1.5')
    expect(MODEL_LIFECYCLE.openai['gpt-realtime'].suggestedAlternative).toBe('gpt-realtime-2.1')
    expect(MODEL_LIFECYCLE.openai['gpt-realtime-mini'].suggestedAlternative).toBe('gpt-realtime-2.1-mini')
    expect(MODEL_LIFECYCLE.openai['gpt-4o-mini-realtime'].suggestedAlternative).toBe('gpt-realtime-2.1-mini')
  })

  it('holds the conflicting mini-transcribe snapshot to the earlier Jan 20 deadline', () => {
    expect(MODEL_LIFECYCLE.openai['gpt-4o-mini-transcribe-2025-12-15']).toMatchObject({
      retirementAt: '2027-01-20',
      suggestedAlternative: 'gpt-live-transcribe',
    })
  })

  it('never silently converts an expired :free selection into a paid route', () => {
    expect(configuredModel('openrouter', { OPENROUTER_MODEL: 'poolside/laguna-s-2.1:free' })).toBe('openrouter/free')
  })
})
