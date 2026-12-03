// Structural output checks only: these do not prove algorithmic correctness.
export function excludesRunnableImplementation(question = '') {
  return /\b(?:no code|without code|explain only|approach only|pseudocode only|only pseudocode)\b/i.test(question)
}

export function requiresImplementation(question = '', classification = {}, mode = 'answer') {
  if (mode === 'coach') return false
  const q = String(question).trim()
  if (excludesRunnableImplementation(q)) return false
  const type = classification.isFollowUp ? classification.parentType : classification.questionType
  const coding = ['dsa','coding','screen_code'].includes(type)
  const explicit = /\b(?:write|show|give|provide|paste|implement|run|execute|test)\b.{0,100}\b(?:code|function|snippet|implementation|solution|console|print)\b/i.test(q)
    || /^(?:code(?: it)?|implement(?: it)?|solve it|show the snippet|write console(?:\.log)?)[.!?\s]*$/i.test(q)
  if (explicit) return true
  // The coding/DSA classifier detects TOPICS, not a demand to write code.
  // Prefaced explanatory questions like "In one short sentence, what does a
  // hash map do?" must not fail the readiness smoke with code_missing.
  const conceptual = /^(?:(?:in\s+(?:one|two|a)\s+(?:short\s+)?sentences?|briefly|quickly|in\s+simple\s+terms)\s*[,.:;–-]?\s*)*(?:what|why|how|explain|define|compare)\b/i.test(q)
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
