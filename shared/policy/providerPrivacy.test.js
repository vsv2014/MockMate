import { describe, expect, it } from 'vitest'
import {
  DEFAULT_GATEWAY_PROVIDER_PREFERENCES,
  OPENROUTER_PROVIDER_PREFERENCES_KEY,
  applyGatewayProviderPreferences,
  gatewayProviderPreferences,
  shouldPreferZeroDataRetention,
} from './providerPrivacy.js'

describe('gateway provider privacy policy', () => {
  it('denies data collection and prefers zero-retention providers by default', () => {
    const preferences = gatewayProviderPreferences()
    expect(preferences).toEqual({ data_collection: 'deny', zdr: true })
    // The defaults are frozen: a caller must not be able to mutate the policy
    // for every later request in the process.
    expect(Object.isFrozen(DEFAULT_GATEWAY_PROVIDER_PREFERENCES)).toBe(true)
  })

  it('returns a fresh object so one request cannot mutate another', () => {
    const first = gatewayProviderPreferences()
    first.zdr = false
    expect(gatewayProviderPreferences().zdr).toBe(true)
    expect(first).not.toBe(gatewayProviderPreferences())
  })

  it('applies the preferences under the provider key', () => {
    const body = applyGatewayProviderPreferences({ model: 'openrouter/free' })
    expect(body[OPENROUTER_PROVIDER_PREFERENCES_KEY]).toEqual({ data_collection: 'deny', zdr: true })
    // Existing fields survive.
    expect(body.model).toBe('openrouter/free')
  })

  it('never clobbers an explicit caller preference', () => {
    const explicit = { data_collection: 'allow', only: ['example/one'] }
    const body = applyGatewayProviderPreferences({ model: 'x', provider: explicit })
    expect(body.provider).toBe(explicit)
    expect(body.provider.data_collection).toBe('allow')
  })

  it('omits preferences entirely when privacy-first is turned off explicitly', () => {
    expect(gatewayProviderPreferences({ privacyFirst: false })).toBeNull()
    const body = applyGatewayProviderPreferences({ model: 'x' }, { privacyFirst: false })
    expect(body).toEqual({ model: 'x' })
    expect(OPENROUTER_PROVIDER_PREFERENCES_KEY in body).toBe(false)
  })

  it('tolerates a missing or non-object body instead of throwing mid-request', () => {
    expect(applyGatewayProviderPreferences(undefined)).toBeUndefined()
    expect(applyGatewayProviderPreferences(null)).toBeNull()
    expect(applyGatewayProviderPreferences('nope')).toBe('nope')
  })

  it('reports the zero-retention stance for the UI', () => {
    expect(shouldPreferZeroDataRetention()).toBe(true)
  })

  it('sends exactly the two documented OpenRouter keys and nothing else', () => {
    // Guards against a future edit adding an option OpenRouter does not accept,
    // which would 400 every free-tier request.
    expect(Object.keys(gatewayProviderPreferences()).sort()).toEqual(['data_collection', 'zdr'])
  })
})
