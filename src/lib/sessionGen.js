/** Session identity helpers and compatibility re-exports for legacy consumers. */
import { createSessionId as makeSessionId } from '../../shared/id.js'

export { createGeneration } from '../../shared/auth/sessionGeneration.js'

export function createSessionId(prefix = 's') {
  return makeSessionId(prefix)
}

/** True if text length is enough for a Solo answer (space-split fails for CJK). */
export function hasEnoughAnswerLength(text) {
  const t = String(text || '').trim()
  if (!t) return false
  const words = t.split(/\s+/).filter(Boolean).length
  if (words >= 3) return true
  // CJK / dense scripts: use character count instead of spaces
  const chars = [...t.replace(/\s/g, '')].length
  return chars >= 8
}
