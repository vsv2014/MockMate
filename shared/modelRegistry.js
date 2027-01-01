export const OPENROUTER_FREE_ROUTE = 'openrouter::openrouter/free'

// ── Centralized model lifecycle ──────────────────────────────────────────────
// This is the single source of truth for *what state a model is in*. It extends
// the existing registry (it is not a second registry): everything else in this
// file and in shared/currentModels.js derives from it.
//
// Three neighbouring concerns stay deliberately separate:
//   * operational health  — api/_lib/core.js decides whether a key, quota,
//                           streaming route or model id works right now;
//   * access permissions  — `scope` records *who* a change applies to;
//   * recommendation      — MODEL_CATALOG.defaultModel and the score tables
//                           say what MockMate prefers to run.
//
// status vocabulary — every state is defined in LIFECYCLE_STATUSES and used:
//   preferred   the default for its catalog route: the newest stable model that
//               wins on quality, latency, cost and reliability together. Always
//               equals MODEL_CATALOG.<alias>.defaultModel (asserted in tests).
//   supported   served and current, selectable, but not a default.
//   legacy      older, still served, retained as an explicit fallback so saved
//               sessions and keys that cannot reach the newest models keep working.
//   preview     the provider labels it preview/evaluation-only. Eligible through
//               live discovery, but it must never become a managed default.
//   deprecated  announced shutdown. Still answering today, but never chosen for a
//               new session and never accepted from persisted configuration.
//   retired     the provider no longer serves it. Excluded everywhere, including
//               explicit environment overrides.
//   unavailable published as no longer available. Excluded from automatic
//               selection; with scope:'provider' it is also refused from
//               explicit configuration, with scope:'tier' explicit configuration
//               still wins because the account may sit on a retained tier.
//
// scope (only meaningful for `unavailable`):
//   'provider'  applies to every account (default when omitted).
//   'tier'      applies to the Free/Developer tiers only — Groq Enterprise and
//               Enterprise+ keep those models under committed-spend contracts,
//               and Google keeps 2.5 access for accounts that already used them.
//
// retirementAt is the provider-published shutdown/expiration date (ISO date,
// provider timezone unspecified) and may be absent when a provider announces a
// deprecation without one. note carries routing behaviour and migration traps
// that a bare status cannot express. source is the provider's own page and
// verifiedAt is the last date we re-read it.
//
// suggestedAlternative is ADVISORY ONLY: a curated hint for humans and for
// tests, never an automatic routing target. No runtime path consumes it —
// automatic fallbacks (quarantine replacement, catalog defaults, discovery)
// only ever select same-provider, same-endpoint, same-modality candidates
// through their own capability checks. Several official replacements change
// endpoint or modality (legacy TTS → Realtime API, batch transcribe → live
// transcribe); routing to those automatically from a string field would
// break the request contract. Keep them separate.
export const LIFECYCLE_STATUSES = Object.freeze({
  PREFERRED: 'preferred',
  SUPPORTED: 'supported',
  LEGACY: 'legacy',
  PREVIEW: 'preview',
  DEPRECATED: 'deprecated',
  RETIRED: 'retired',
  UNAVAILABLE: 'unavailable',
})
const EXCLUDED_STATUSES = ['deprecated', 'retired']
const SCOPED_UNAVAILABLE = 'unavailable'
const lifecycleKey = model => String(model || '').trim().toLowerCase()
// 'anthropic' is the UI provider id for the same family the catalog calls claude_sonnet;
// resolving both here keeps lifecycle entries from silently going unread.
const lifecycleFamily = provider => (provider === 'anthropic' ? 'claude_sonnet' : provider)
const lifecycleRecord = (provider, model) => MODEL_LIFECYCLE[lifecycleFamily(provider)]?.[lifecycleKey(model)]
// Catalog records are keyed by env var; this is the family name everything else uses.
const catalogFamily = record => (record.envKey === 'ANTHROPIC_API_KEY'
  ? 'claude_sonnet'
  : record.envKey.replace('_API_KEY', '').toLowerCase())

// OpenAI (https://developers.openai.com/api/docs/deprecations)
const OPENAI_DEPRECATIONS = {
  retired_2026_12_11: ['gpt-5', 'gpt-5-2025-08-07', 'gpt-5-mini', 'gpt-5-mini-2025-08-07', 'gpt-5-nano', 'gpt-5-nano-2025-08-07', 'gpt-5-pro', 'gpt-5-pro-2025-10-06', 'o3', 'o3-2025-04-16', 'o3-pro', 'o3-pro-2025-06-10'],
}
const OPENAI_DEPRECATION_SOURCE = 'https://developers.openai.com/api/docs/deprecations'
// Each group carries the provider's own notice date, shutdown date and replacement.
// The retired/deprecated flip follows the calendar (matching the lifecycle
// policy tests' dynamic tripwires): once a published shutdown date passes the
// entry reads 'retired' without waiting for the next curation pass. Both
// states are excluded from routing either way; this keeps the label — and
// anything keyed on it — honest as time moves.
const todayISO = () => new Date().toISOString().slice(0, 10)
const openaiEntries = (ids, { announcedAt, retirementAt, suggestedAlternative, note } = {}) =>
  Object.fromEntries(ids.map(id => [id, {
    status: retirementAt && retirementAt <= todayISO() ? 'retired' : 'deprecated',
    ...(announcedAt ? { announcedAt } : {}),
    ...(retirementAt ? { retirementAt } : {}),
    ...(suggestedAlternative ? { suggestedAlternative } : {}),
    source: OPENAI_DEPRECATION_SOURCE, verifiedAt: '2026-12-22',
    ...(note ? { note } : {}),
  }]))

export const MODEL_LIFECYCLE = {
  // ── Google Gemini (Gemini API surface; Vertex/Agent Platform publishes its own dates) ──
  gemini: {
    'gemini-4-argon': {
      status: 'retired', announcedAt: '2026-12-01', retirementAt: '2026-12-15',
      suggestedAlternative: 'gemini-4-carbon',
      source: 'https://ai.google.dev/gemini-api/docs/deprecations', verifiedAt: '2026-12-22',
      note: 'Requests from existing projects auto-route to gemini-4-carbon at Carbon rates; new projects cannot call Argon.',
    },
    'gemini-3.7-flash': {
      status: 'deprecated', announcedAt: '2026-10-08', suggestedAlternative: 'gemini-3.8-flash',
      source: 'https://ai.google.dev/gemini-api/docs/deprecations', verifiedAt: '2026-12-22',
      note: 'No shutdown date: the endpoint stays up and auto-routes to gemini-3.8-flash.',
    },
    'gemini-3.5-flash': {
      status: 'deprecated', announcedAt: '2026-10-08', suggestedAlternative: 'gemini-3.6-flash',
      source: 'https://ai.google.dev/gemini-api/docs/deprecations', verifiedAt: '2026-12-22',
      note: 'No shutdown date: the endpoint stays up and auto-routes to gemini-3.6-flash.',
    },
    'gemini-3.1-flash-lite': {
      status: 'deprecated', retirementAt: '2027-05-07', suggestedAlternative: 'gemini-3.5-flash-lite',
      source: 'https://ai.google.dev/gemini-api/docs/deprecations', verifiedAt: '2026-12-22',
    },
    'gemini-2.5-pro': {
      status: 'unavailable', scope: 'tier', announcedAt: '2026-11-02', suggestedAlternative: 'gemini-3.8-flash',
      source: 'https://ai.google.dev/gemini-api/docs/deprecations', verifiedAt: '2026-12-22',
      note: 'Not a provider-wide shutdown: Google limits 2.5 access to accounts that have actively used them, and requests have auto-routed to gemini-3.8-flash since 2026-12-01.',
    },
    'gemini-2.5-flash': {
      status: 'unavailable', scope: 'tier', announcedAt: '2026-11-02', suggestedAlternative: 'gemini-3.5-flash-lite',
      source: 'https://ai.google.dev/gemini-api/docs/deprecations', verifiedAt: '2026-12-22',
      note: 'Not a provider-wide shutdown: Google limits 2.5 access to accounts that have actively used them, and requests have auto-routed to gemini-3.5-flash-lite since 2026-12-01.',
    },
    'gemini-2.0-flash': { status: 'retired', retirementAt: '2026-06-01', suggestedAlternative: 'gemini-3.6-flash', source: 'https://ai.google.dev/gemini-api/docs/deprecations', verifiedAt: '2026-12-22' },
    'gemini-2.0-flash-lite': { status: 'retired', retirementAt: '2026-06-01', suggestedAlternative: 'gemini-3.5-flash-lite', source: 'https://ai.google.dev/gemini-api/docs/deprecations', verifiedAt: '2026-12-22' },
    'gemini-embedding-001': {
      status: 'deprecated', retirementAt: '2028-05-14', suggestedAlternative: 'gemini-embedding-2',
      source: 'https://ai.google.dev/gemini-api/docs/deprecations', verifiedAt: '2026-12-22',
      note: 'Migration is NOT automatic for MockMate: gemini-embedding-2 ships an incompatible embedding space, so switching requires a full re-embed of every stored vector. Keep gemini-embedding-001 until the corpus can be rebuilt.',
    },
    'text-embedding-004': { status: 'retired', retirementAt: '2026-01-14', suggestedAlternative: 'gemini-embedding-001', source: 'https://ai.google.dev/gemini-api/docs/deprecations', verifiedAt: '2026-12-22' },
    'gemini-3.1-flash-tts-preview': { status: 'deprecated', retirementAt: '2027-01-30', suggestedAlternative: 'gemini-3.8-flash-tts', source: 'https://ai.google.dev/gemini-api/docs/deprecations', verifiedAt: '2026-12-22', note: 'Preview TTS model; production replacement is gemini-3.8-flash-tts (or gemini-3.8-flash-lite-tts). MockMate has no TTS calls today — defensive entry.' },

    // ── Native bidirectional (speech-to-speech) audio ───────────────────────
    // MockMate does NOT call the Live API: Solo practice speaks interviewer
    // turns with the browser's speechSynthesis and shows answers as text, which
    // keeps the transcript exactly equal to what was generated — the thing
    // evaluateSolo/groundedSoloGaps grade. These entries exist so that a future
    // native-audio attempt cannot repeat the mistake that broke a competitor's
    // headline feature: wiring a model ID that had already been retired.
    'gemini-live-2.5-flash-native-audio': {
      status: 'retired', retirementAt: '2026-12-13', suggestedAlternative: 'gemini-3.8-live',
      source: 'https://docs.cloud.google.com/gemini/platform/models/model-versions', verifiedAt: '2027-01-01',
      note: 'Vertex AI publisher model; calls have returned 404 since 2026-12-13. A native-audio implementation copied from a 2026 tutorial would fail on its first request. No MockMate call path — defensive entry.',
    },
    'gemini-2.5-flash-native-audio-preview-12-2025': {
      status: 'deprecated', retirementAt: '2027-03-31', suggestedAlternative: 'gemini-3.8-live',
      source: 'https://ai.google.dev/gemini-api/docs/deprecations', verifiedAt: '2027-01-01',
      note: 'Gemini API Live endpoint shuts down 2027-03-31. Google already refuses it for new API keys. Do not build on this ID. No MockMate call path — defensive entry.',
    },
    'gemini-3.8-live': {
      status: 'supported',
      source: 'https://docs.cloud.google.com/gemini/platform/models/model-versions', verifiedAt: '2027-01-01',
      note: 'GA real-time voice model, the replacement Google names for every retired native-audio ID. NOT wired: adopting native audio is an open experiment (docs/NATIVE_VOICE_DECISION.md), not a supported path, because it would require transcribing the interviewer back to text before grading.',
    },
    'gemini-3.8-flash-tts': {
      status: 'supported',
      source: 'https://ai.google.dev/gemini-api/docs/deprecations', verifiedAt: '2027-01-01',
      note: 'Server-side TTS replacement for the retiring preview models. Not used: Solo speaks through the browser, which costs nothing and needs no audio provider. Listed so the deprecation chain resolves.',
    },
  },

  // ── OpenAI ────────────────────────────────────────────────────────────────
  openai: {
    // Shutdown 2026-12-11 (notice 2026-06-11).
    ...openaiEntries(OPENAI_DEPRECATIONS.retired_2026_12_11, {
      announcedAt: '2026-06-11', retirementAt: '2026-12-11', suggestedAlternative: 'gpt-6.2-sol',
      note: 'OpenAI maps Pro tier requests to gpt-6.2-sol with reasoning mode "pro".',
    }),
    // Shutdown 2026-10-23 (notice 2026-04-22).
    ...openaiEntries(['gpt-4.1-nano', 'gpt-4.1-nano-2025-04-14', 'gpt-4o-2024-05-13', 'gpt-4-turbo', 'gpt-4-turbo-2024-04-09', 'o1', 'o1-2024-12-17', 'o1-pro', 'o1-pro-2025-03-19', 'o3-mini', 'o3-mini-2025-01-31', 'o4-mini', 'o4-mini-2025-04-16', 'gpt-4', 'gpt-4-0613', 'gpt-3.5-turbo', 'gpt-3.5-turbo-0125', 'computer-use-preview'], {
      announcedAt: '2026-04-22', retirementAt: '2026-10-23', suggestedAlternative: 'gpt-6.1-terra',
    }),
    ...openaiEntries(['gpt-5-nano'], { announcedAt: '2026-04-22', retirementAt: '2026-10-23', suggestedAlternative: 'gpt-6-luna' }),
    // Deprecated, shutdown 2027-01-14 (notice 2026-10-14).
    ...openaiEntries(['gpt-4o', 'gpt-4o-2024-08-06', 'gpt-4o-2024-11-20', 'gpt-4o-mini', 'gpt-4o-mini-2024-07-18', 'gpt-4.1', 'gpt-4.1-2025-04-14', 'gpt-4.1-mini', 'gpt-4.1-mini-2025-04-14'], {
      announcedAt: '2026-10-14', retirementAt: '2027-01-14', suggestedAlternative: 'gpt-6-luna',
    }),
    // Deprecated, shutdown 2027-04-01 (notice 2026-10-01). Per official rows the
    // replacements split: GPT-5.1/GPT-5.3-Codex → GPT-6.2 Sol, GPT-5.4 nano → GPT-6 Luna.
    ...openaiEntries(['gpt-5.1', 'gpt-5.1-2025-11-13', 'gpt-5.3-codex'], {
      announcedAt: '2026-10-01', retirementAt: '2027-04-01', suggestedAlternative: 'gpt-6.2-sol',
    }),
    ...openaiEntries(['gpt-5.4-nano', 'gpt-5.4-nano-2026-03-17'], {
      announcedAt: '2026-10-01', retirementAt: '2027-04-01', suggestedAlternative: 'gpt-6-luna',
    }),
    // Deprecated, shutdown 2027-02-01 (notice 2026-11-05). Official replacement is
    // "the most capable cyber model available to you" — no concrete id, so no
    // suggestedAlternative (a guessed remap would silently change capability).
    ...openaiEntries(['gpt-5.5-cyber-preview'], {
      announcedAt: '2026-11-05', retirementAt: '2027-02-01',
      note: 'Official replacement: the most capable cyber model available to the account; no concrete successor id published.',
    }),
    // Speech generation, shutdown 2027-01-06 (notice 2026-10-01). The listed
    // replacement runs on the Realtime API, NOT /v1/audio/speech — adopting it
    // is an endpoint migration, never a string-only model swap. No shipped code
    // path calls the legacy TTS endpoint today; these entries are defensive.
    ...openaiEntries(['tts-1', 'tts-1-hd', 'gpt-4o-mini-tts', 'gpt-4o-mini-tts-2025-03-20', 'gpt-4o-mini-tts-2025-12-15'], {
      announcedAt: '2026-10-01', retirementAt: '2027-01-06', suggestedAlternative: 'gpt-realtime-2.1-mini',
    }),
    // Realtime, shutdown 2027-01-20 (notice 2026-07-20). Official rows split by
    // variant: full realtime → 2.1, mini realtime → 2.1-mini.
    ...openaiEntries(['gpt-realtime', 'gpt-realtime-2025-08-28'], {
      announcedAt: '2026-07-20', retirementAt: '2027-01-20', suggestedAlternative: 'gpt-realtime-2.1',
    }),
    ...openaiEntries(['gpt-realtime-mini', 'gpt-realtime-mini-2025-12-15'], {
      announcedAt: '2026-07-20', retirementAt: '2027-01-20', suggestedAlternative: 'gpt-realtime-2.1-mini',
    }),
    ...openaiEntries(['gpt-4o-realtime'], {
      announcedAt: '2026-07-20', retirementAt: '2027-01-20', suggestedAlternative: 'gpt-realtime-2.1',
    }),
    ...openaiEntries(['gpt-4o-mini-realtime'], {
      announcedAt: '2026-07-20', retirementAt: '2027-01-20', suggestedAlternative: 'gpt-realtime-2.1-mini',
    }),
    // Audio (chat-completions audio models), same shutdown/notice → GPT-Audio 1.5.
    ...openaiEntries(['gpt-audio', 'gpt-audio-2025-08-28', 'gpt-4o-audio', 'gpt-audio-mini', 'gpt-audio-mini-2025-12-15', 'gpt-4o-mini-audio'], {
      announcedAt: '2026-07-20', retirementAt: '2027-01-20', suggestedAlternative: 'gpt-audio-1.5',
    }),
    // Transcription snapshot chain: the 2025-03-20 snapshot retires Jan 20 with
    // the 2025-12-15 snapshot as its official replacement…
    ...openaiEntries(['gpt-4o-mini-transcribe-2025-03-20'], {
      announcedAt: '2026-07-20', retirementAt: '2027-01-20', suggestedAlternative: 'gpt-4o-mini-transcribe-2025-12-15',
    }),
    // …but that snapshot carries conflicting Jan 20 vs Feb 26, 2027 shutdown
    // dates (realtime-group notice vs transcription-group notice). Hold the
    // EARLIER date conservatively until OpenAI confirms one.
    ...openaiEntries(['gpt-4o-mini-transcribe-2025-12-15'], {
      announcedAt: '2026-08-26', retirementAt: '2027-01-20', suggestedAlternative: 'gpt-live-transcribe',
      note: 'Conflicting Jan 20 vs Feb 26, 2027 shutdown dates published for this snapshot; holding the earlier Jan 20 date until OpenAI confirms.',
    }),
    // Batch transcription, shutdown 2027-02-26 (notice 2026-08-26). gpt-transcribe
    // is the batch-compatible replacement; gpt-live-transcribe is the live one.
    ...openaiEntries(['whisper-1', 'gpt-4o-transcribe', 'gpt-4o-transcribe-diarize'], {
      announcedAt: '2026-08-26', retirementAt: '2027-02-26', suggestedAlternative: 'gpt-transcribe',
    }),
    ...openaiEntries(['gpt-4o-mini-transcribe'], {
      announcedAt: '2026-08-26', retirementAt: '2027-02-26', suggestedAlternative: 'gpt-live-transcribe',
    }),
    // Image generation, shutdown 2027-02-10 (notice 2026-11-10).
    ...openaiEntries(['gpt-image-2', 'gpt-image-2-2026-04-21'], {
      announcedAt: '2026-11-10', retirementAt: '2027-02-10', suggestedAlternative: 'gpt-image-2.6-sunburst',
      note: 'Official replacements: gpt-image-2.6-sunburst or gpt-image-2.6-flare.',
    }),
    // Realtime/Live, shutdown 2027-06-01 (notice 2026-12-01).
    ...openaiEntries(['gpt-realtime-2'], {
      announcedAt: '2026-12-01', retirementAt: '2027-06-01', suggestedAlternative: 'gpt-realtime-2.1',
    }),
    ...openaiEntries(['gpt-live-1'], {
      announcedAt: '2026-12-01', retirementAt: '2027-06-01', suggestedAlternative: 'gpt-live-1.1',
    }),
    // Replacement targets above are supported current models (no shutdown
    // announced on the official deprecations page as of verification).
    'gpt-audio-1.5': { status: 'supported', source: OPENAI_DEPRECATION_SOURCE, verifiedAt: '2026-12-22', note: 'Recommended replacement for retiring GPT-Audio models (Jan 20, 2027 rows).' },
    'gpt-realtime-2.1': { status: 'supported', source: OPENAI_DEPRECATION_SOURCE, verifiedAt: '2026-12-22', note: 'Recommended replacement for retiring Realtime models (Jan 20 and Jun 1, 2027 rows).' },
    'gpt-realtime-2.1-mini': { status: 'supported', source: OPENAI_DEPRECATION_SOURCE, verifiedAt: '2026-12-22', note: 'Recommended replacement for retiring mini Realtime models and legacy TTS (endpoint migration required for TTS).' },
    'gpt-transcribe': { status: 'supported', source: OPENAI_DEPRECATION_SOURCE, verifiedAt: '2026-12-22', note: 'Batch transcription replacement for Whisper/GPT-4o Transcribe (Feb 26, 2027 rows); gpt-live-transcribe is the live-streaming sibling.' },
    'gpt-live-transcribe': { status: 'supported', source: OPENAI_DEPRECATION_SOURCE, verifiedAt: '2026-12-22', note: 'Live transcription replacement for GPT-4o mini Transcribe rows (Feb 26, 2027; Dec 2025 snapshot held to Jan 20 conservatively).' },
    'gpt-live-1.1': { status: 'supported', source: OPENAI_DEPRECATION_SOURCE, verifiedAt: '2026-12-22', note: 'Recommended replacement for gpt-live-1 (Jun 1, 2027 row).' },
  },

  // ── Anthropic (https://platform.claude.com/docs/en/about-claude/model-deprecations) ──
  // Undated aliases point at the dated snapshots they rename, so both carry an entry.
  claude_sonnet: {
    'claude-opus-4-5': { status: 'deprecated', announcedAt: '2026-11-23', retirementAt: '2027-01-22', suggestedAlternative: 'claude-opus-5-5', source: 'https://platform.claude.com/docs/en/about-claude/model-deprecations', verifiedAt: '2026-12-22' },
    'claude-opus-4-5-20251101': { status: 'deprecated', announcedAt: '2026-11-23', retirementAt: '2027-01-22', suggestedAlternative: 'claude-opus-5-5', source: 'https://platform.claude.com/docs/en/about-claude/model-deprecations', verifiedAt: '2026-12-22' },
    'claude-sonnet-4-5': { status: 'retired', announcedAt: '2026-09-30', retirementAt: '2026-11-30', suggestedAlternative: 'claude-sonnet-5-5', source: 'https://platform.claude.com/docs/en/about-claude/model-deprecations', verifiedAt: '2026-12-22' },
    'claude-sonnet-4-5-20250929': { status: 'retired', announcedAt: '2026-09-30', retirementAt: '2026-11-30', suggestedAlternative: 'claude-sonnet-5-5', source: 'https://platform.claude.com/docs/en/about-claude/model-deprecations', verifiedAt: '2026-12-22' },
    'claude-opus-4-1': { status: 'retired', announcedAt: '2026-06-05', retirementAt: '2026-08-05', suggestedAlternative: 'claude-opus-4-8', source: 'https://platform.claude.com/docs/en/about-claude/model-deprecations', verifiedAt: '2026-12-22' },
    'claude-opus-4-1-20250805': { status: 'retired', announcedAt: '2026-06-05', retirementAt: '2026-08-05', suggestedAlternative: 'claude-opus-4-8', source: 'https://platform.claude.com/docs/en/about-claude/model-deprecations', verifiedAt: '2026-12-22' },
    'claude-opus-4': { status: 'retired', announcedAt: '2026-04-14', retirementAt: '2026-06-15', suggestedAlternative: 'claude-opus-4-8', source: 'https://platform.claude.com/docs/en/about-claude/model-deprecations', verifiedAt: '2026-12-22' },
    'claude-opus-4-20250514': { status: 'retired', announcedAt: '2026-04-14', retirementAt: '2026-06-15', suggestedAlternative: 'claude-opus-4-8', source: 'https://platform.claude.com/docs/en/about-claude/model-deprecations', verifiedAt: '2026-12-22' },
    'claude-sonnet-4': { status: 'retired', announcedAt: '2026-04-14', retirementAt: '2026-06-15', suggestedAlternative: 'claude-sonnet-5-5', source: 'https://platform.claude.com/docs/en/about-claude/model-deprecations', verifiedAt: '2026-12-22' },
    'claude-sonnet-4-20250514': { status: 'retired', announcedAt: '2026-04-14', retirementAt: '2026-06-15', suggestedAlternative: 'claude-sonnet-5-5', source: 'https://platform.claude.com/docs/en/about-claude/model-deprecations', verifiedAt: '2026-12-22' },
    'claude-3-7-sonnet': { status: 'retired', announcedAt: '2025-10-28', retirementAt: '2026-02-19', suggestedAlternative: 'claude-sonnet-5-5', source: 'https://platform.claude.com/docs/en/about-claude/model-deprecations', verifiedAt: '2026-12-22' },
    'claude-3-7-sonnet-20250219': { status: 'retired', announcedAt: '2025-10-28', retirementAt: '2026-02-19', suggestedAlternative: 'claude-sonnet-5-5', source: 'https://platform.claude.com/docs/en/about-claude/model-deprecations', verifiedAt: '2026-12-22' },
    'claude-3-5-sonnet-20241022': { status: 'retired', announcedAt: '2025-08-13', retirementAt: '2025-10-28', suggestedAlternative: 'claude-sonnet-5-5', source: 'https://platform.claude.com/docs/en/about-claude/model-deprecations', verifiedAt: '2026-12-22' },
    'claude-3-5-sonnet-20240620': { status: 'retired', announcedAt: '2025-08-13', retirementAt: '2025-10-28', suggestedAlternative: 'claude-sonnet-5-5', source: 'https://platform.claude.com/docs/en/about-claude/model-deprecations', verifiedAt: '2026-12-22' },
    'claude-3-5-haiku': { status: 'retired', announcedAt: '2025-12-19', retirementAt: '2026-02-19', suggestedAlternative: 'claude-haiku-4-5-20251001', source: 'https://platform.claude.com/docs/en/about-claude/model-deprecations', verifiedAt: '2026-12-22' },
    'claude-3-5-haiku-20241022': { status: 'retired', announcedAt: '2025-12-19', retirementAt: '2026-02-19', suggestedAlternative: 'claude-haiku-4-5-20251001', source: 'https://platform.claude.com/docs/en/about-claude/model-deprecations', verifiedAt: '2026-12-22' },
    'claude-3-haiku': { status: 'retired', announcedAt: '2026-02-19', retirementAt: '2026-04-20', suggestedAlternative: 'claude-haiku-4-5-20251001', source: 'https://platform.claude.com/docs/en/about-claude/model-deprecations', verifiedAt: '2026-12-22' },
    'claude-3-haiku-20240307': { status: 'retired', announcedAt: '2026-02-19', retirementAt: '2026-04-20', suggestedAlternative: 'claude-haiku-4-5-20251001', source: 'https://platform.claude.com/docs/en/about-claude/model-deprecations', verifiedAt: '2026-12-22' },
    'claude-3-opus-20240229': { status: 'retired', announcedAt: '2025-06-30', retirementAt: '2026-01-05', suggestedAlternative: 'claude-opus-4-8', source: 'https://platform.claude.com/docs/en/about-claude/model-deprecations', verifiedAt: '2026-12-22' },
    'claude-3-sonnet-20240229': { status: 'retired', announcedAt: '2025-01-21', retirementAt: '2025-07-21', suggestedAlternative: 'claude-sonnet-5-5', source: 'https://platform.claude.com/docs/en/about-claude/model-deprecations', verifiedAt: '2026-12-22' },
  },

  // ── Groq (https://console.groq.com/docs/deprecations, https://console.groq.com/docs/models) ──
  // The deprecations page publishes one date; the models page shows llama-3.1-8b-instant
  // and llama-3.3-70b-versatile as "Enterprise / ContactSales". Those two retire for the
  // Free and Developer tiers on the published date while Groq Enterprise and Enterprise+
  // keep them under committed-spend contracts, so they are scope:'tier'. MockMate is BYOK
  // and overwhelmingly free-tier, so automatic selection drops them for every user while an
  // explicit environment override for an enterprise account still wins.
  groq: {
    'llama-3.1-8b-instant': { status: 'unavailable', scope: 'tier', announcedAt: '2026-06-17', retirementAt: '2026-08-16', suggestedAlternative: 'openai/gpt-oss-20b', source: 'https://console.groq.com/docs/deprecations', verifiedAt: '2026-12-22', note: 'Free and Developer tiers lost this model on 2026-08-16; Groq Enterprise and Enterprise+ retain it under committed-spend contracts.' },
    'llama-3.3-70b-versatile': { status: 'unavailable', scope: 'tier', announcedAt: '2026-06-17', retirementAt: '2026-08-16', suggestedAlternative: 'openai/gpt-oss-120b', source: 'https://console.groq.com/docs/deprecations', verifiedAt: '2026-12-22', note: 'Free and Developer tiers lost this model on 2026-08-16; Groq Enterprise and Enterprise+ retain it under committed-spend contracts.' },
    'qwen/qwen3.6-27b': { status: 'retired', retirementAt: '2026-09-14', suggestedAlternative: 'qwen/qwen3.8-27b', source: 'https://console.groq.com/docs/deprecations', verifiedAt: '2026-12-22' },
    'groq/compound': { status: 'retired', announcedAt: '2026-08-24', retirementAt: '2026-09-21', source: 'https://console.groq.com/docs/deprecations', verifiedAt: '2026-12-22', note: 'Compound search had no announced replacement.' },
    'groq/compound-mini': { status: 'retired', announcedAt: '2026-08-24', retirementAt: '2026-09-21', source: 'https://console.groq.com/docs/deprecations', verifiedAt: '2026-12-22', note: 'Compound search had no announced replacement.' },
    'qwen/qwen3-32b': { status: 'retired', announcedAt: '2026-06-17', retirementAt: '2026-07-17', suggestedAlternative: 'openai/gpt-oss-120b', source: 'https://console.groq.com/docs/deprecations', verifiedAt: '2026-12-22' },
    'meta-llama/llama-4-scout-17b-16e-instruct': { status: 'retired', announcedAt: '2026-06-17', retirementAt: '2026-07-17', suggestedAlternative: 'openai/gpt-oss-120b', source: 'https://console.groq.com/docs/deprecations', verifiedAt: '2026-12-22' },
    'meta-llama/llama-4-maverick-17b-128e-instruct': { status: 'retired', announcedAt: '2026-02-20', retirementAt: '2026-03-09', suggestedAlternative: 'openai/gpt-oss-120b', source: 'https://console.groq.com/docs/deprecations', verifiedAt: '2026-12-22' },
    'moonshotai/kimi-k2-instruct': { status: 'retired', announcedAt: '2025-08-08', retirementAt: '2025-10-10', suggestedAlternative: 'openai/gpt-oss-120b', source: 'https://console.groq.com/docs/deprecations', verifiedAt: '2026-12-22' },
    // Groq lists this under "Preview Models … evaluation purposes only … may be
    // discontinued at short notice". It stays selectable through discovery but must
    // never become a managed default (asserted in tests).
    'qwen/qwen3.8-27b': { status: 'preview', source: 'https://console.groq.com/docs/models', verifiedAt: '2026-12-22', note: 'Groq publishes qwen/qwen3.8-27b in the Preview tier, not Production.' },
  },

  // ── Cerebras (https://cloud.cerebras.ai/deprecations) ─────────────────────
  cerebras: {
    'zai-glm-4.7': { status: 'retired', announcedAt: '2026-06-18', retirementAt: '2026-08-17', suggestedAlternative: 'gpt-oss-120b', source: 'https://cloud.cerebras.ai/deprecations', verifiedAt: '2026-12-22', note: 'Cerebras named no replacement for this model. The app-selected candidate is not a claimed provider migration directive, and other gateways publish their own schedules for GLM models.' },
    'gemma-4-31b': { status: 'retired', announcedAt: '2026-07-21', retirementAt: '2026-09-03', suggestedAlternative: 'qwen-3.8-27b', source: 'https://cloud.cerebras.ai/deprecations', verifiedAt: '2026-12-22' },
    'llama3.1-8b': { status: 'retired', announcedAt: '2026-03-27', retirementAt: '2026-05-27', source: 'https://cloud.cerebras.ai/deprecations', verifiedAt: '2026-12-22' },
    'qwen-3-235b-a22b-instruct-2507': { status: 'retired', announcedAt: '2026-03-27', retirementAt: '2026-05-27', source: 'https://cloud.cerebras.ai/deprecations', verifiedAt: '2026-12-22' },
    'qwen-3-32b': { status: 'retired', announcedAt: '2026-01-16', retirementAt: '2026-02-16', suggestedAlternative: 'gpt-oss-120b', source: 'https://cloud.cerebras.ai/deprecations', verifiedAt: '2026-12-22' },
    'llama-3.3-70b': { status: 'retired', announcedAt: '2026-01-16', retirementAt: '2026-02-16', source: 'https://cloud.cerebras.ai/deprecations', verifiedAt: '2026-12-22' },
    'zai-glm-4.6': { status: 'retired', announcedAt: '2025-12-21', retirementAt: '2026-01-20', suggestedAlternative: 'gpt-oss-120b', source: 'https://cloud.cerebras.ai/deprecations', verifiedAt: '2026-12-22' },
  },

  // ── OpenRouter ────────────────────────────────────────────────────────────
  // Availability on a gateway is route-specific, so only OpenRouter's own ids live
  // here. The same upstream model may keep working under another gateway's schedule.
  openrouter: {
    'anthropic/claude-opus-4.1': {
      status: 'deprecated', announcedAt: '2026-08-25', retirementAt: '2027-01-08',
      suggestedAlternative: 'anthropic/claude-opus-4-5',
      source: 'https://openrouter.ai/anthropic/claude-opus-4.1', verifiedAt: '2026-12-22',
      note: 'The OpenRouter route retires on this date even though the first-party Anthropic model already did (2026-08-05): Amazon Bedrock is the only remaining provider.',
    },
    'z-ai/glm-4.5': {
      status: 'unavailable', retirementAt: '2026-12-20', suggestedAlternative: 'z-ai/glm-5-turbo',
      source: 'https://openrouter.ai/z-ai/glm-4.5', verifiedAt: '2026-12-22',
      note: 'No OpenRouter provider has served this route since 2026-12-19, so it is already unavailable rather than merely scheduled. Other gateways publish their own dates for z-ai/glm-4.5.',
    },
    'openai/gpt-5': { status: 'deprecated', retirementAt: '2027-02-09', suggestedAlternative: 'openai/gpt-6.2-sol', source: 'https://openrouter.ai/openai/gpt-5', verifiedAt: '2026-12-22' },
    'openai/gpt-5-nano': { status: 'deprecated', retirementAt: '2027-02-09', suggestedAlternative: 'openai/gpt-6-luna', source: 'https://openrouter.ai/openai/gpt-5-nano', verifiedAt: '2026-12-22' },
    'openai/gpt-4o-2024-05-13': { status: 'deprecated', retirementAt: '2027-01-13', suggestedAlternative: 'openai/gpt-6-luna', source: 'https://openrouter.ai/openai/gpt-4o-2024-05-13', verifiedAt: '2026-12-22' },
    'openai/gpt-4.1-mini': { status: 'deprecated', retirementAt: '2027-04-14', suggestedAlternative: 'openai/gpt-6-luna', source: 'https://openrouter.ai/openai/gpt-4.1-mini', verifiedAt: '2026-12-22' },
    'mistralai/codestral-2508': { status: 'unavailable', retirementAt: '2026-12-31', source: 'https://openrouter.ai/mistralai/codestral-2508', verifiedAt: '2027-01-01' },
    'mistralai/codestral-2508:batch': { status: 'unavailable', retirementAt: '2026-12-31', source: 'https://openrouter.ai/mistralai/codestral-2508:batch', verifiedAt: '2027-01-01' },
    'microsoft/phi-4': { status: 'unavailable', retirementAt: '2026-12-31', source: 'https://openrouter.ai/microsoft/phi-4', verifiedAt: '2027-01-01' },
    'mistralai/mistral-medium-3-5': { status: 'deprecated', retirementAt: '2027-04-30', source: 'https://openrouter.ai/models', verifiedAt: '2026-12-22' },
    // Expiration-aware entries below come from the public /api/v1/models
    // `expiration_date` field (the date after which OpenRouter may remove the
    // route; a 2098 date is OpenRouter's "no retirement planned" sentinel and
    // is never recorded here). Runtime discovery enforces the same field on
    // every fetched record — including `:free`/`:batch` variants — see
    // isActiveModelRecord in shared/currentModels.js. Dates here are the
    // OpenRouter route's, which can differ from the first-party schedule.
    'anthropic/claude-sonnet-4.5': {
      status: 'deprecated', retirementAt: '2027-03-30', suggestedAlternative: 'anthropic/claude-sonnet-5.5',
      source: 'https://openrouter.ai/api/v1/models', verifiedAt: '2026-12-22',
      note: 'OpenRouter route expiration_date. The first-party Anthropic model already retired 2026-11-30; the gateway route outlives it until this date.',
    },
    'google/gemini-3.6-flash': {
      status: 'deprecated', retirementAt: '2027-01-28', suggestedAlternative: 'google/gemini-3.8-flash',
      source: 'https://openrouter.ai/api/v1/models', verifiedAt: '2026-12-22',
      note: 'OpenRouter route expiration_date only: first-party gemini-3.6-flash has no announced shutdown and remains the catalog balanced default direct from Google.',
    },
    'moonshotai/kimi-k2.5': {
      status: 'deprecated', retirementAt: '2027-01-26', suggestedAlternative: 'moonshotai/kimi-k2.6',
      source: 'https://openrouter.ai/api/v1/models', verifiedAt: '2026-12-22',
      note: 'OpenRouter route expiration_date. Direct Moonshot API sunset dates differ by surface; this entry governs only the OpenRouter route.',
    },
    // A `:free` variant with a published expiration_date: proves the
    // never-free→paid rule has a live trigger (configuredModel falls back to
    // the free pseudo-route, not the paid catalog default).
    'poolside/laguna-s-2.1:free': {
      status: 'unavailable', retirementAt: '2026-10-31',
      source: 'https://openrouter.ai/api/v1/models', verifiedAt: '2026-12-22',
      note: 'OpenRouter free-variant expiration_date (checked 2026-10-28). Route removed after this date.',
    },
  },
}

// Hard exclusion: the provider no longer offers this model to new requests of any
// account. Persisted configuration, explicit env overrides and automatic
// selection all refuse it.
export function isExcludedModel(provider, model) {
  const record = lifecycleRecord(provider, model)
  if (!record) return false
  if (EXCLUDED_STATUSES.includes(record.status)) return true
  return record.status === SCOPED_UNAVAILABLE && record.scope !== 'tier'
}

// Automatic selection must also drop tier-scoped models: MockMate cannot tell
// whether a BYOK key belongs to a retained enterprise contract, and guessing
// "yes" would fail every free-tier user. Explicit configuration still wins for
// those, because the account may genuinely sit on the retained tier.
export function isAutoSelectableModel(provider, model) {
  if (isExcludedModel(provider, model)) return false
  const record = lifecycleRecord(provider, model)
  return !(record?.status === SCOPED_UNAVAILABLE && record?.scope === 'tier')
}

// Resolve the effective lifecycle state of any (provider, model) pair. States we
// do not carry an explicit record for are derived from the curated catalog so
// the vocabulary stays complete without a second registry.
export function modelLifecycleStatus(provider, model) {
  const record = lifecycleRecord(provider, model)
  if (record) return record.status
  const family = lifecycleFamily(provider)
  const id = lifecycleKey(model)
  if (!id) return null
  if (Object.values(MODEL_CATALOG).some(r => catalogFamily(r) === family && r.defaultModel === id)) return LIFECYCLE_STATUSES.PREFERRED
  if (family === 'claude_sonnet' && Object.values(CLAUDE_PREVIOUS).includes(id)) return LIFECYCLE_STATUSES.LEGACY
  if (CURRENT_MODELS[family]?.test?.(id)) return LIFECYCLE_STATUSES.SUPPORTED
  return null
}

// Provider/model configuration shared by UI and execution. Keys remain server-side.
export const MODEL_CATALOG = {
  openai: { score: 220, label: 'OpenAI · GPT-6.2 Sol (balanced)', envKey: 'OPENAI_API_KEY', baseURL: 'https://api.openai.com/v1', envOverrides: ['OPENAI_MODEL', 'OPENAI_BALANCED_MODEL'], defaultModel: 'gpt-6.2-sol' },
  openai_mini: { score: 210, label: 'OpenAI · GPT-6 Luna (fast)', envKey: 'OPENAI_API_KEY', baseURL: 'https://api.openai.com/v1', envOverrides: ['OPENAI_MINI_MODEL', 'OPENAI_FAST_MODEL'], defaultModel: 'gpt-6-luna' },
  gpt_6_astra: { score: 240, label: 'OpenAI · GPT-6.3 Astra (maximum quality)', envKey: 'OPENAI_API_KEY', baseURL: 'https://api.openai.com/v1', envOverrides: ['OPENAI_MAX_MODEL'], defaultModel: 'gpt-6.3-astra' },
  gemini_flash_lite: { score: 190, label: 'Gemini 3.5 Flash-Lite (fast)', envKey: 'GEMINI_API_KEY', baseURL: 'https://generativelanguage.googleapis.com/v1beta/openai/', envOverrides: ['GEMINI_FLASH_LITE_MODEL'], defaultModel: 'gemini-3.5-flash-lite' },
  gemini_3_flash: { score: 220, label: 'Gemini 3.8 Flash (quality)', envKey: 'GEMINI_API_KEY', baseURL: 'https://generativelanguage.googleapis.com/v1beta/openai/', envOverrides: ['GEMINI_3_MODEL'], defaultModel: 'gemini-3.8-flash' },
  gemini: { score: 200, label: 'Gemini 3.6 Flash (balanced)', envKey: 'GEMINI_API_KEY', baseURL: 'https://generativelanguage.googleapis.com/v1beta/openai/', envOverrides: ['GEMINI_MODEL'], defaultModel: 'gemini-3.6-flash' },
  groq: { score: 180, label: 'Groq · GPT-OSS 120B', envKey: 'GROQ_API_KEY', baseURL: 'https://api.groq.com/openai/v1', envOverrides: ['GROQ_MODEL'], defaultModel: 'openai/gpt-oss-120b' },
  cerebras: { score: 170, label: 'Cerebras · GPT-OSS 120B', envKey: 'CEREBRAS_API_KEY', baseURL: 'https://api.cerebras.ai/v1', envOverrides: ['CEREBRAS_MODEL'], defaultModel: 'gpt-oss-120b' },
  openrouter: { score: 200, label: 'OpenRouter · multi-model gateway', envKey: 'OPENROUTER_API_KEY', baseURL: 'https://openrouter.ai/api/v1', envOverrides: ['OPENROUTER_MODEL'], defaultModel: 'anthropic/claude-sonnet-5.5' },
  claude_fable: { score: 240, label: 'Claude Fable 5.2 (maximum quality)', envKey: 'ANTHROPIC_API_KEY', baseURL: 'https://api.anthropic.com/v1/', native: 'anthropic', envOverrides: ['ANTHROPIC_FABLE_MODEL'], defaultModel: 'claude-fable-5-2' },
  claude_opus: { score: 220, label: 'Claude Opus 5.5', envKey: 'ANTHROPIC_API_KEY', baseURL: 'https://api.anthropic.com/v1/', native: 'anthropic', envOverrides: ['ANTHROPIC_OPUS_MODEL'], defaultModel: 'claude-opus-5-5' },
  claude_sonnet: { score: 200, label: 'Claude Sonnet 5.5 (balanced)', envKey: 'ANTHROPIC_API_KEY', baseURL: 'https://api.anthropic.com/v1/', native: 'anthropic', envOverrides: ['ANTHROPIC_SONNET_MODEL', 'ANTHROPIC_SONNET5_MODEL'], defaultModel: 'claude-sonnet-5-5' },
  claude_haiku: { score: 130, label: 'Claude Haiku 5.5 (fast)', envKey: 'ANTHROPIC_API_KEY', baseURL: 'https://api.anthropic.com/v1/', native: 'anthropic', envOverrides: ['ANTHROPIC_HAIKU_MODEL'], defaultModel: 'claude-haiku-5-5' },
}

// Previous Claude generation, still active at Anthropic. Kept as discovery-time
// fallbacks for keys/workspaces that cannot reach the newest models yet. Each
// entry is the generation immediately below the matching MODEL_CATALOG default.
const CLAUDE_PREVIOUS = {
  sonnet: 'claude-sonnet-5',
  haiku: 'claude-haiku-4-5-20251001',
  opus: 'claude-opus-5',
  fable: 'claude-fable-5',
}

export function configuredModel(alias, env = {}) {
  const record = MODEL_CATALOG[alias]
  if (!record) return undefined
  const family = catalogFamily(record)
  let excludedFreeChoice = false
  for (const name of record.envOverrides) {
    const raw = env[name]
    if (typeof raw !== 'string' || !raw.trim()) continue
    const id = raw.trim()
    if (!isExcludedModel(family, id)) return id
    // A retired `:free` selection must never silently become a paid route:
    // fall back to OpenRouter's free pseudo-route instead of the paid default.
    if (family === 'openrouter' && /:free$/i.test(id)) excludedFreeChoice = true
  }
  if (excludedFreeChoice) return 'openrouter/free'
  return record.defaultModel
}

export const MODEL_PRIORITIES = {
  fast: { gemini: [MODEL_CATALOG.gemini_flash_lite.defaultModel], openai: [MODEL_CATALOG.openai_mini.defaultModel], claude_sonnet: [MODEL_CATALOG.claude_haiku.defaultModel, CLAUDE_PREVIOUS.haiku] },
  // Superseded defaults stay behind their replacement: a key whose /models list
  // has not caught up yet must still route to the model that key actually has,
  // instead of falling through to a bare alias the key may not serve.
  strong: { openai: [MODEL_CATALOG.openai.defaultModel, 'gpt-6.1-sol', 'gpt-6-sol'], claude_sonnet: [MODEL_CATALOG.claude_sonnet.defaultModel, CLAUDE_PREVIOUS.sonnet], gemini: [MODEL_CATALOG.gemini_3_flash.defaultModel, MODEL_CATALOG.gemini.defaultModel], openrouter: [MODEL_CATALOG.openrouter.defaultModel] },
  best: { openai: [MODEL_CATALOG.gpt_6_astra.defaultModel, 'gpt-6-astra', MODEL_CATALOG.openai.defaultModel, 'gpt-6.1-sol', 'gpt-6-sol'], claude_sonnet: [MODEL_CATALOG.claude_fable.defaultModel, CLAUDE_PREVIOUS.fable, MODEL_CATALOG.claude_opus.defaultModel, CLAUDE_PREVIOUS.opus, MODEL_CATALOG.claude_sonnet.defaultModel], gemini: [MODEL_CATALOG.gemini_3_flash.defaultModel, MODEL_CATALOG.gemini.defaultModel], openrouter: [MODEL_CATALOG.openrouter.defaultModel] },
}

// Curated secondary candidates share policy with the preferred defaults above.
// A MODEL_CATALOG default scores through its own record, so every superseded
// default needs an explicit entry here or it silently drops to the 20 fallback
// and ranks below unrelated models.
const EXTRA_SCORES = {
  openai: { 'gpt-6-astra': 235, 'gpt-6.1-sol': 215, 'gpt-6-sol': 190 },
  groq: { 'qwen/qwen3.8-27b': 160, 'openai/gpt-oss-20b': 125 },
  claude_sonnet: {
    [CLAUDE_PREVIOUS.fable]: 235,
    [CLAUDE_PREVIOUS.opus]: 215,
    [CLAUDE_PREVIOUS.sonnet]: 190,
    [CLAUDE_PREVIOUS.haiku]: 120,
  },
}
// Anthropic publishes undated aliases and dated snapshots (claude-haiku-4-5-20251001).
const withoutAnthropicDate = id => String(id || '').replace(/-\d{8}$/, '')
export function modelPreferenceScore(model) {
  const id = String(model.model || model.id || '')
  const family = model.provider
  const match = Object.values(MODEL_CATALOG).find(record => {
    const anthropic = record.envKey === 'ANTHROPIC_API_KEY'
    return catalogFamily(record) === family && (record.defaultModel === id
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
  // Balanced first, most expensive last: this is a curated interview-oriented
  // preference, not a price or quality benchmark. Superseded defaults stay in the
  // list so a key that only discovers an older generation still has a route.
  openai: ['gpt-6.2-sol', 'gpt-6.1-sol', 'gpt-6-luna', 'gpt-6-sol', 'gpt-6.3-astra', 'gpt-6-astra'],
  gemini: ['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite'],
  claude_sonnet: ['claude-sonnet-5-5', 'claude-sonnet-5', 'claude-haiku-5-5', 'claude-haiku-4-5-20251001', 'claude-opus-5-5', 'claude-opus-5', 'claude-fable-5-2', 'claude-fable-5'],
  groq: ['openai/gpt-oss-120b', 'qwen/qwen3.8-27b', 'openai/gpt-oss-20b'],
  cerebras: ['gpt-oss-120b'],
  openrouter: [MODEL_CATALOG.openrouter.defaultModel],
}

export function preferredEfficientModel(provider, discoveredIds = []) {
  const ids = [...new Set(discoveredIds.filter(id => typeof id === 'string' && id.trim() && isAutoSelectableModel(provider, id)))]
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
// Fable, Mythos and Opus 5.5 cannot turn thinking off: return null and send nothing.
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

// Speech-to-text ids, shared by the renderer transports and the hosted gateway so
// the allowlist and the client can never drift apart. Deepgram still names Nova-3
// the general-purpose recommendation for BOTH batch and streaming, and Nova-2 is
// the degraded-audio fallback. Deepgram Flux STT v1.5 (2026-12-17) is a separate
// streaming-only product on /v2/listen with its own control messages and no
// smart_format, so it is not a drop-in replacement for these ids. Do not change
// the default here without comparative evidence against Nova-3.
//
// Flux evaluation (official Deepgram docs, re-checked 2026-12-22): Flux is
// /v2/listen-only with model ids flux-general-en / flux-general-multi (55
// languages in v1.5 multi, language_hint biasing on multi only), turn events
// (StartOfTurn/EndOfTurn) replacing endpointing/UtteranceEnd/interim semantics,
// 80ms chunking guidance, mono-only, and no smart_format, diarization, or
// multichannel. MockMate's transports and gateway allowlist are built on Nova
// semantics (smart_format, utterance_end_ms/vad_events turn profiles, optional
// diarization, language param), so Flux would need a transport + gateway
// protocol change and live comparative validation (latency/accuracy) before
// adoption — not a model-id swap. Nova-3 primary / Nova-2 degraded stands
// until that evidence exists; regional availability follows the same
// /v1/listen surfaces MockMate already uses.
export const SPEECH_MODELS = Object.freeze({ primary: 'nova-3', degraded: 'nova-2' })
export const SPEECH_MODEL_IDS = Object.freeze([SPEECH_MODELS.primary, SPEECH_MODELS.degraded])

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
