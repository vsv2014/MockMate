/** Detect interview META payloads the model sometimes dumps into the answer body. */
export function isHintMetaObject(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false
  if (obj.META && typeof obj.META === 'object') return true
  const keys = Object.keys(obj)
  if (!keys.length) return false
  const metaKeys = ['type', 'confidence', 'pattern', 'complexity', 'watch', 'watchOut', 'questionType']
  return metaKeys.some(k => k in obj)
}

export function unwrapHintMeta(obj) {
  if (!obj || typeof obj !== 'object') return {}
  if (obj.META && typeof obj.META === 'object') return { ...obj.META }
  return { ...obj }
}

const CODE_START = /^(?:async\s+)?(?:function\b|def\b|class\b|public\b|private\b|protected\b|static\b|const\b|let\b|var\b|await\b|import\b|from\b|#include\b|package\b|func\b|using\b)/i
const CODE_LANGUAGE_LINE = /^(python|java|c\+\+|javascript|typescript|go|c#|ruby)$/i

/** Convert loose model-emitted code into a fenced block for the Live renderer. */
export function ensureCodingCodeBlock(text, questionType = '') {
  const raw = String(text || '').trim()
  if (!raw || /```/.test(raw) || !/^(?:dsa|coding|screen_code)$/i.test(String(questionType || ''))) return raw
  const lines = raw.split('\n')
  const start = lines.findIndex(line => CODE_START.test(line.trim()))
  if (start < 0) return raw
  let language = ''
  let beforeEnd = start
  if (start > 0 && CODE_LANGUAGE_LINE.test(lines[start - 1].trim())) {
    language = lines[start - 1].trim().toLowerCase().replace('javascript', 'js').replace('typescript', 'ts')
    beforeEnd = start - 1
  }
  const before = lines.slice(0, beforeEnd).join('\n').trimEnd()
  const code = lines.slice(start).join('\n').trim()
  return `${before ? `${before}\n\n` : ''}\`\`\`${language}\n${code}\n\`\`\``
}

/** Pull a balanced {...} starting at index `from` (must be '{'). Returns end index exclusive or -1. */
function findBalancedJsonEnd(text, from = 0) {
  if (text[from] !== '{') return -1
  let depth = 0, inStr = false, esc = false
  for (let i = from; i < text.length; i++) {
    const ch = text[i]
    if (inStr) {
      if (esc) esc = false
      else if (ch === '\\') esc = true
      else if (ch === '"') inStr = false
      continue
    }
    if (ch === '"') { inStr = true; continue }
    if (ch === '{') depth++
    else if (ch === '}') {
      depth--
      if (depth === 0) return i + 1
    }
  }
  return -1 // incomplete
}

/**
 * Strip leaked META / JSON from model output.
 * Returns { meta, prose }. Safe to call repeatedly on a growing stream buffer.
 * If leading JSON is incomplete, returns { meta: null, prose: '', pending: true }.
 */
export function stripHintMeta(raw = '', { preserveTrailingWhitespace = false } = {}) {
  let t = String(raw || '').replace(/^\uFEFF/, '')
  let meta = {}
  let pending = false

  // Protect code before META removal; JSON-looking lines inside code are data.
  // Only a leading JSON fence with an explicit interview metadata shape is unwrapped.
  const blocks = []
  let marker = '\uE000MM_CODE_'
  while (t.includes(marker)) marker += '_'
  t = t.replace(/```([^\n`]*)\n([\s\S]*?)(?:```|$)/g, (block, language, body, offset) => {
    if (offset === 0 && language.trim().toLowerCase() === 'json') {
      try {
        const obj = JSON.parse(body)
        if (obj.META || (obj.type && obj.confidence)) return body
      } catch { /* A partial JSON code fence stays protected until it closes. */ }
    }
    const token = `${marker}${blocks.length}\uE001`
    blocks.push([token, block])
    return token
  })

  // Leading "META:" line(s)
  while (true) {
    const m = t.match(/^\s*META:\s*/i)
    if (!m) break
    const start = m[0].length
    const brace = t.indexOf('{', start)
    if (brace === -1) { pending = true; return { meta, prose: '', pending } }
    const end = findBalancedJsonEnd(t, brace)
    if (end === -1) { pending = true; return { meta, prose: '', pending } }
    try {
      const parsed = JSON.parse(t.slice(brace, end))
      if (isHintMetaObject(parsed)) meta = { ...meta, ...unwrapHintMeta(parsed) }
    } catch { /* ignore */ }
    t = t.slice(end).replace(/^\s*\n?/, '')
  }

  // Leading bare JSON object / {"META":{...}}
  while (t.trimStart().startsWith('{')) {
    const start = t.search(/\{/)
    const end = findBalancedJsonEnd(t, start)
    if (end === -1) { pending = true; return { meta, prose: '', pending } }
    let parsed
    try { parsed = JSON.parse(t.slice(start, end)) } catch { break }
    if (!isHintMetaObject(parsed)) break
    meta = { ...meta, ...unwrapHintMeta(parsed) }
    t = t.slice(end).replace(/^\s*\n?/, '')
  }

  // Trailing / mid-line duplicate META JSON blobs (models often repeat the header at the end)
  const stripTrailingMeta = () => {
    const re = /\n?\s*(?:META:\s*)?(\{[\s\S]*\}$)/i
    const m = t.match(re)
    if (!m) return false
    const brace = m[1].indexOf('{')
    const chunk = m[1]
    const abs = t.lastIndexOf(chunk)
    if (abs === -1) return false
    const end = findBalancedJsonEnd(t, abs)
    if (end !== abs + chunk.length && end !== t.length) return false
    try {
      const parsed = JSON.parse(t.slice(abs, end === -1 ? abs + chunk.length : end))
      if (!isHintMetaObject(parsed)) return false
      meta = { ...meta, ...unwrapHintMeta(parsed) }
      t = t.slice(0, abs).trimEnd()
      return true
    } catch { return false }
  }
  while (stripTrailingMeta()) { /* repeat */ }

  // Line-wise: drop any line that is ONLY a meta JSON object
  t = t.split('\n').filter(line => {
    const s = line.trim()
    if (!s.startsWith('{') || !s.endsWith('}')) return true
    try {
      const parsed = JSON.parse(s)
      if (isHintMetaObject(parsed)) {
        meta = { ...meta, ...unwrapHintMeta(parsed) }
        return false
      }
    } catch { /* keep */ }
    return true
  }).join('\n')

  // Drop orphaned "META:" labels with no payload
  t = t.replace(/^\s*META:\s*$/gim, '')
  t = preserveTrailingWhitespace ? t.trimStart() : t.trim()

  for (const [token, block] of blocks) t = t.replace(token, () => block)
  return { meta, prose: t, pending }
}

const AI_PREAMBLE_RE = /^(?:(?:sure|certainly|absolutely|of course|great question|good question|happy to help)[,!.]?\s*(?:here(?:'s| is) (?:how i(?:'d| would) answer(?: that)?|my answer|a concise answer|the explanation)[:,-]?\s*)?|here(?:'s| is) (?:how i(?:'d| would) answer(?: that)?|a spoken answer|the answer)[:,-]\s*|as an ai(?: language model| copilot| assistant)?[,!.]?\s*)/i

const SPOKEN_JARGON_REPLACEMENTS = [
  [/\butilizing\b/gi, m => (m[0] === 'U' ? 'Using' : 'using')],
  [/\butilizes\b/gi, m => (m[0] === 'U' ? 'Uses' : 'uses')],
  [/\butilized\b/gi, m => (m[0] === 'U' ? 'Used' : 'used')],
  [/\butilize\b/gi, m => (m[0] === 'U' ? 'Use' : 'use')],
  [/\bdelve into\b/gi, m => (m[0] === 'D' ? 'Dig into' : 'dig into')],
  [/\bdelving into\b/gi, m => (m[0] === 'D' ? 'Digging into' : 'digging into')],
  [/\bdelve\b/gi, m => (m[0] === 'D' ? 'Dig' : 'dig')],
]

// LP-20 (LockedIn autopsy): template placeholders like "[X] years" were spoken ALOUD in a real
// transcript, and coach markers ("SAY:", "THINK:", "IF HE GOES DEEPER:") leak into spoken prose.
// Neither may ever reach the candidate's mouth.
const PLACEHOLDER_RE = /\[[^\]\n]{0,48}\]/g
const COACH_PREFIX_RE = /\b(?:SAY|THINK|IF (?:HE|SHE|THEY) GOES DEEPER)\s*:\s*/gi

/**
 * Deterministic output guardrail (inspired by Kore.ai Artemis Streaming Guardrails `Action: Fix`).
 * Strips robotic AI preambles and rewrites high-signal AI-tell words in spoken prose without
 * touching fenced code blocks.
 */
export function sanitizeSpokenProse(text = '') {
  const raw = String(text || '')
  if (!raw.trim()) return ''
  // Split by fenced code blocks so code is never modified
  const parts = raw.split(/(```[\s\S]*?(?:```|$))/g)
  return parts
    .map((part, idx) => {
      if (part.startsWith('```')) return part
      let out = idx === 0 ? part.replace(AI_PREAMBLE_RE, '') : part
      out = out.replace(COACH_PREFIX_RE, '').replace(PLACEHOLDER_RE, '').replace(/[ \t]{2,}/g, ' ')
      for (const [re, replacer] of SPOKEN_JARGON_REPLACEMENTS) {
        out = out.replace(re, replacer)
      }
      if (idx === 0 && out.length > 0 && part !== out) {
        out = out[0].toUpperCase() + out.slice(1)
      }
      return out
    })
    .join('')
}

/** Split spoken answer prose into glance layers: opener → bullets → full. */
export function glanceLayers(prose = '', meta = {}) {
  const cleaned = stripHintMeta(prose)
  const mergedMeta = { ...cleaned.meta, ...meta }
  const full = sanitizeSpokenProse(String(cleaned.prose || '').trim())
  // Never use a JSON leftover as the opener.
  const safeFull = full.startsWith('{') ? sanitizeSpokenProse(stripHintMeta(full).prose.trim()) : full
  const proseWithoutCode = safeFull.replace(/```[\s\S]*?(?:```|$)/g, '\n')
  const sentences = proseWithoutCode.split(/(?<=[.!?])\s+|(?:\r?\n){2,}|\r?\n(?=\s*[-•*]\s+)|(?<=[。！？])/u)
    .map(sentence => sentence.replace(/[ \t]*\r?\n[ \t]*/g, ' ').trim().replace(/^[-•*]\s+/, ''))
    .filter(sentence => sentence && !(sentence.startsWith('{') && sentence.includes('"type"')))
  const suppliedOpener = String(mergedMeta.opener || '').trim()
  const opener = suppliedOpener && !suppliedOpener.startsWith('{') ? suppliedOpener : (sentences[0] || '')
  const suppliedPoints = Array.isArray(mergedMeta.keyPoints) ? mergedMeta.keyPoints.map(point => String(point).trim()).filter(Boolean) : []
  // Keep whole sentences in the glance. Longer details remain available in the full answer.
  const points = suppliedPoints.length ? suppliedPoints : sentences.slice(1).filter(sentence => sentence.length <= 110)
  const keyPoints = [...new Set(points)].filter(point => point !== opener).slice(0, suppliedPoints.length ? 4 : 3)
  const hasFullAnswer = Boolean(safeFull.trim() && safeFull.trim() !== opener)
  // Prefer watch from stripped meta if UI meta lacked it
  const watchOut = mergedMeta.watchOut || mergedMeta.watch || null
  return { opener, keyPoints, fullAnswer: safeFull, hasFullAnswer, meta: mergedMeta, watchOut }
}
