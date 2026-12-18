// Preference ownership and merge rules. "Account" means account-scoped; it does
// not imply that every local desktop setting is uploaded. Hosted sync is an
// explicit allowlist, and theme/STT language never cross that boundary.

export const DEVICE_ONLY_PREFERENCE_KEYS = Object.freeze(['theme', 'sttLanguage', 'desktopTheme'])
export const HOSTED_PREFERENCE_KEYS = Object.freeze(['mobilePlaybook', 'mobileResponseStyle'])
export const HOSTED_PREFERENCE_LIMITS = Object.freeze({ mobilePlaybook: 8000, encodedPreferences: 32_000 })
export const PREFERENCE_DEFAULTS = Object.freeze({
  answerStyle: 'concise',
  mobilePlaybook: '',
  mobileResponseStyle: 'concise',
  screenshotSpeed: 'quality',
  autoSkip: 'on',
  docThreshold: 0.2,
})
export const PREFERENCE_STORAGE_KEYS = Object.freeze({
  answerStyle: 'mm-answer-style',
  screenshotSpeed: 'mm-screenshot-speed',
  autoSkip: 'mm-auto-skip',
  docThreshold: 'mm-doc-threshold',
})
export const RESPONSE_STYLE_VALUES = Object.freeze(['concise', 'balanced', 'detailed'])

const DEVICE_ONLY = new Set(DEVICE_ONLY_PREFERENCE_KEYS)
const HOSTED = new Set(HOSTED_PREFERENCE_KEYS)
const UNSAFE_KEYS = new Set(['__proto__', 'prototype', 'constructor'])
const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key)

export class PreferenceError extends Error {
  constructor(message, { code = 'preferences_invalid', fields = [], conflicts = [] } = {}) {
    super(message)
    this.name = 'PreferenceError'
    this.code = code
    this.fields = fields
    this.conflicts = conflicts
  }
}

export function isPreferenceRecord(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

export function isDeviceOnlyPreference(key) {
  return DEVICE_ONLY.has(key)
}

export function partitionPreferences(input) {
  if (!isPreferenceRecord(input)) throw new PreferenceError('preferences must be an object.')
  const account = {}
  const deviceOnly = {}
  const unsafe = []
  for (const [key, value] of Object.entries(input)) {
    if (UNSAFE_KEYS.has(key)) unsafe.push(key)
    else if (isDeviceOnlyPreference(key)) deviceOnly[key] = value
    else account[key] = value
  }
  if (unsafe.length) {
    throw new PreferenceError('preferences contain unsupported keys.', {
      code: 'preferences_invalid_keys', fields: unsafe,
    })
  }
  return { account, deviceOnly }
}

function sanitizedRecord(value, name) {
  if (!isPreferenceRecord(value)) throw new PreferenceError(`${name} must be an object.`)
  // Partitioning also rejects prototype-mutating keys. Both sides are retained
  // for local adapters; hosted adapters call mergeAccountPreferences instead.
  const { account, deviceOnly } = partitionPreferences(value)
  return { ...account, ...deviceOnly }
}

/**
 * strategy=patch: only explicit patch keys change (hosted PATCH default).
 * strategy=replace: intentional whole-preference replacement.
 * strategy=optimistic: patch keys conflict when existing differs from base.
 */
export function mergePreferences(existing, patch, { strategy = 'patch', base = null } = {}) {
  const current = sanitizedRecord(existing || {}, 'existing preferences')
  const next = sanitizedRecord(patch || {}, 'preference patch')
  if (strategy === 'replace') return next
  if (!['patch', 'optimistic'].includes(strategy)) {
    throw new PreferenceError('Unknown preference conflict strategy.', { code: 'preference_strategy_invalid' })
  }
  if (strategy === 'optimistic') {
    const baseline = sanitizedRecord(base || {}, 'base preferences')
    const conflicts = Object.keys(next).filter(key => !Object.is(current[key], baseline[key])
      && !Object.is(next[key], baseline[key]) && !Object.is(current[key], next[key]))
    if (conflicts.length) {
      throw new PreferenceError('Preferences changed on another device. Refresh before saving again.', {
        code: 'preference_conflict', conflicts,
      })
    }
  }
  return { ...current, ...next }
}

/** Strict hosted PATCH input: unknown/local keys and invalid values are rejected. */
export function normalizeHostedPreferencePatch(input) {
  if (!isPreferenceRecord(input)) throw new PreferenceError('preferences must be an object.')
  // Reuse the unsafe-key and device-local classification before allowlisting.
  partitionPreferences(input)
  const keys = Object.keys(input)
  const deviceOnly = keys.filter(isDeviceOnlyPreference)
  if (deviceOnly.length) {
    throw new PreferenceError('theme and language preferences are device-only.', {
      code: 'device_only_preference', fields: deviceOnly,
    })
  }
  const unsupported = keys.filter(key => !HOSTED.has(key))
  if (unsupported.length) {
    throw new PreferenceError('preferences contain keys that are not hosted.', {
      code: 'preferences_invalid_keys', fields: unsupported,
    })
  }

  const value = {}
  if (own(input, 'mobilePlaybook')) {
    if (typeof input.mobilePlaybook !== 'string') {
      throw new PreferenceError('mobilePlaybook must be text.', {
        code: 'preference_value_invalid', fields: ['mobilePlaybook'],
      })
    }
    value.mobilePlaybook = input.mobilePlaybook.trim().slice(0, HOSTED_PREFERENCE_LIMITS.mobilePlaybook)
  }
  if (own(input, 'mobileResponseStyle')) {
    if (!RESPONSE_STYLE_VALUES.includes(input.mobileResponseStyle)) {
      throw new PreferenceError('mobileResponseStyle is invalid.', {
        code: 'preference_value_invalid', fields: ['mobileResponseStyle'],
      })
    }
    value.mobileResponseStyle = input.mobileResponseStyle
  }
  return value
}

/** Lenient read serializer for legacy records; invalid/local values are omitted. */
export function hostedPreferences(input) {
  if (!isPreferenceRecord(input)) return {}
  const value = {}
  if (typeof input.mobilePlaybook === 'string') {
    value.mobilePlaybook = input.mobilePlaybook.trim().slice(0, HOSTED_PREFERENCE_LIMITS.mobilePlaybook)
  }
  if (RESPONSE_STYLE_VALUES.includes(input.mobileResponseStyle)) {
    value.mobileResponseStyle = input.mobileResponseStyle
  }
  return value
}

/** Hosted boundary: only explicit hosted keys are merged or returned. */
export function mergeAccountPreferences(existing, patch, options = {}) {
  const next = normalizeHostedPreferencePatch(patch)
  const { base, ...mergeOptions } = options
  return mergePreferences(hostedPreferences(existing), next, {
    ...mergeOptions,
    ...(base ? { base: hostedPreferences(base) } : {}),
  })
}

export function normalizeAnswerStyle(value) {
  return RESPONSE_STYLE_VALUES.includes(value) ? value : PREFERENCE_DEFAULTS.answerStyle
}

export function normalizeScreenshotSpeed(value) {
  return ['fast', 'quality'].includes(value) ? value : PREFERENCE_DEFAULTS.screenshotSpeed
}

export function normalizeAutoSkip(value) {
  return ['on', 'off'].includes(value) ? value : PREFERENCE_DEFAULTS.autoSkip
}

export function normalizeDocThreshold(value) {
  const parsed = Number.parseFloat(value)
  return Number.isFinite(parsed)
    ? Math.min(0.6, Math.max(0, parsed))
    : PREFERENCE_DEFAULTS.docThreshold
}
