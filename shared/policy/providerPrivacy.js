// Provider-side privacy policy.
//
// A request that carries a résumé, a job description or an interview transcript
// must not be routed by a gateway to a backend that stores or trains on it
// unless the user has been told. OpenRouter is the only gateway we use that
// forwards to third-party model providers on our behalf, and its default for
// the free-model router is `data_collection: "allow"`.
//
// This module is the single place that decides the gateway routing options for
// a request. It is pure: no network, no environment reads, no provider calls.
// The transport layer (api/_lib/core.js) applies the result.
//
// Reference: https://openrouter.ai/docs/features/provider-routing (the
// `provider.data_collection` and `provider.zdr` options).

/** OpenRouter's provider-routing preference key. */
export const OPENROUTER_PROVIDER_PREFERENCES_KEY = 'provider'

/**
 * The strongest privacy stance OpenRouter accepts.
 *
 * `data_collection: "deny"` asks the router to skip providers that collect
 * data. `zdr: true` asks it to skip providers that do not operate under a
 * zero-data-retention policy, which is the stricter of the two.
 */
export const DEFAULT_GATEWAY_PROVIDER_PREFERENCES = Object.freeze({
  data_collection: 'deny',
  zdr: true,
})

/**
 * Build the gateway provider-routing preferences for a request.
 *
 * @param {object} [opts]
 * @param {boolean} [opts.privacyFirst=true] When false, no preferences are
 *   applied and the gateway's own defaults are used. This exists so a user who
 *   has explicitly accepted a gateway's default can opt back in; it is never
 *   selected implicitly.
 * @returns {object|null} The preferences to merge into the request body, or
 *   null when no preference should be sent.
 */
export function gatewayProviderPreferences({ privacyFirst = true } = {}) {
  if (!privacyFirst) return null
  return { ...DEFAULT_GATEWAY_PROVIDER_PREFERENCES }
}

/**
 * Apply the gateway preferences to a request body.
 *
 * The body is mutated in place (callers build it inline) and returned so the
 * call reads naturally.
 *
 * @param {object} body The request body.
 * @param {object} [opts] See {@link gatewayProviderPreferences}.
 */
export function applyGatewayProviderPreferences(body, opts = {}) {
  const preferences = gatewayProviderPreferences(opts)
  if (!preferences || !body || typeof body !== 'object') return body
  // Never clobber an explicit caller-supplied preference: an explicit choice
  // is more specific than the default policy.
  if (body[OPENROUTER_PROVIDER_PREFERENCES_KEY] === undefined) {
    body[OPENROUTER_PROVIDER_PREFERENCES_KEY] = preferences
  }
  return body
}

/**
 * Whether a request should ask the gateway to prefer zero-data-retention
 * providers. Surfaced in the UI so the user can see the stance rather than
 * having to trust it.
 */
export function shouldPreferZeroDataRetention() {
  return gatewayProviderPreferences()?.zdr === true
}
