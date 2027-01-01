// Structural output checks only: these do not prove algorithmic correctness.
export function excludesRunnableImplementation(question = '') {
  const q = String(question || '')
  if (/\b(?:no code|without code|explain only|approach only|pseudocode only|only pseudocode)\b/i.test(q)) return true
  // Explicit refusals ("don't write code", "just tell me the approach") must
  // suppress the code demand even without a coding parent thread. The
  // approach-noun requirement keeps "just tell me the code" actionable.
  if (/\b(?:don'?t|do not|never)\s+(?:write|show|include|give|print)(?:\s+any)?\s+code\b/i.test(q)) return true
  if (/\bjust\s+(?:tell|describe|explain|walk\s+(?:me|us)\s+through)\s+(?:(?:me|us)\s+)?(?:the\s+)?(?:approach|intuition|idea|trade-?offs?|steps)\b/i.test(q)) return true
  return false
}

/** Follow-up imperatives that re-demand the implementation on a coding thread
 * ("Now do it in O(1) space", "Can you optimize it?"). Conceptual follow-ups
 * ("Why is that O(n^2)?") carry no redo verb and stay code-free. */
const FOLLOW_UP_REDO_RE = /\b(?:do (?:it|that|this)|make (?:it|that|this)|rewrite(?: it)?|reimplement(?: it)?|redo(?: it)?|optimi[sz]e (?:it|that|this)|now write(?: it)?)\b/i

export function requiresImplementation(question = '', classification = {}, mode = 'answer') {
  if (mode === 'coach') return false
  const q = String(question).trim()
  if (excludesRunnableImplementation(q)) return false
  const type = classification.isFollowUp ? classification.parentType : classification.questionType
  const coding = ['dsa','coding','screen_code'].includes(type)
  const explicit = /\b(?:write|show|give|provide|paste|implement|run|execute|test)\b.{0,100}\b(?:code|function|snippet|implementation|solution|console|print|sql|query)\b/i.test(q)
    || /^(?:code(?: it)?|implement(?: it)?|solve it|show the snippet|write console(?:\.log)?)[.!?\s]*$/i.test(q)
  if (explicit) return true
  // The coding/DSA classifier detects TOPICS, not a demand to write code.
  // Prefaced explanatory questions like "In one short sentence, what does a
  // hash map do?" must not fail the readiness smoke with code_missing.
  const conceptual = /^(?:(?:in\s+(?:one|two|a)\s+(?:short\s+)?sentences?|briefly|quickly|in\s+simple\s+terms)\s*[,.:;–-]?\s*)*(?:what|why|how|explain|define|compare)\b/i.test(q)
    // Hinglish/Devanagari explain imperatives ("samjhao", "समझाइए") ask for an
    // explanation, not code — the English-anchored prefix above misses them.
    || /(?:samjh(?:ao|aiye|a)|समझा)/i.test(q)
  // A follow-up on a coding thread that imperatively redoes the work
  // ("do it in O(1)", "optimize it") re-demands code; other follow-ups do not.
  if (classification.isFollowUp && coding && FOLLOW_UP_REDO_RE.test(q)) return true
  return coding && !classification.isFollowUp && !conceptual
}
export function implementationIssue(text = '', required = false) {
  if (!required) return null
  const value = String(text)
  const fences = value.match(/^\s*```/gm) || []
  if (!fences.length) return 'code_missing'
  if (fences.length % 2) return 'code_unfinished'
  const blocks = [...value.matchAll(/```([^\n]*)\n([\s\S]*?)```/g)]
  if (!blocks.some(([, language, code]) => code.trim() && !/^\s*mermaid\b/i.test(language))) return 'code_missing'
  return null
}
export function showFullCodeDuringStream(text = '') { return /^\s*```/m.test(String(text)) }
