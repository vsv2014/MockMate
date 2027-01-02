/**
 * Deterministic interview turn classifier (shared client/server).
 * No LLM call — high-confidence rules first. Prefer specific intents over broad technical.
 *
 * Classification is ADVISORY for playbook/tier/tone. It must not hard-veto user-selected
 * docs, fresh screen evidence, or short resume/JD fact cards (see contextNeedsFor).
 *
 * Prompt / classifier version — bump when matching rules or contextNeeds change.
 */
export const CLASSIFIER_VERSION = 'classify_v5_concept_taxonomy_scenario'

/**
 * Meeting mechanics are not interview questions and should never consume an LLM call.
 *
 * Real speech wraps them in hesitation and politeness — "Can you hear me okay?", "Sorry, my mic
 * was muted, one second." — which a start-anchored-only pattern let through to a paid generation
 * (both were measured misses in evals/pilot). The rule is therefore composed from bounded LITERAL
 * chunks and stays anchored end-to-end: an utterance counts as logistical only if EVERY chunk is
 * a connectivity check, a pause request or a bare acknowledgement. A substantive request cannot
 * hide behind a filler prefix ("Can you hear me explain your caching design?",
 * "Sorry, one second — actually, explain the tradeoff first.", "Okay, can you write the code?" all
 * stay actionable, and are asserted in shared/interviewClassify.test.js).
 */
const LOGISTICS_SEP = '[\\s,;:.!?\u2014\u2013]+'
// A chunk may end the utterance with no trailing punctuation at all ("you're on mute").
const LOGISTICS_SEP_OR_EMPTY = '[\\s,;:.!?\u2014\u2013]*'
// Bare acknowledgement / hesitation words. Never a request for anything. Multi-word variants are
// listed before their single-word prefixes so "Good enough." consumes one chunk instead of two.
const LOGISTICS_FILLER = 'good enough|that[\u2019\']?s good enough|got it|gotcha|makes sense|sounds good|sounds right'
  + '|sounds great|looks good|that works|that help(?:s|ed)|no worries|no problem|thank you|thanks'
  + '|not yet|sorry|oops|um+|uh+|ah+|well|so|look|hey|hi|hello|yes|yeah|yep|nope|okay|ok|kay'
  + '|right|alright|sure|fine|good|great|clear|absolutely|exactly|understood|ty|bye|now|anyway'
// Trailing politeness that can follow a connectivity check without changing its meaning.
const LOGISTICS_TAG = `(?:${LOGISTICS_FILLER}|to me|from my side|from your side|on your end)`
const LOGISTICS_MECHANICS = 'am i audible|can you (?:hear|see) me|is (?:it|this|that|my screen|the screen) visible(?: (?:to|for) you)?'
  + '|can you see (?:it|this|that|my screen)|is (?:the )?(?:audio|screen share|sound) (?:fine|clear|working|muted|off)'
  + `|(?:my|the) (?:mic|audio|mike)(?: share)? (?:is|was|[\u2019\']?s) (?:muted|off|not working|broken|muffl(?:ed|ing)|quiet)`
  + `|(?:my|the) (?:mic|audio|mike) w(?:as|a[sz])? muted|are you (?:able to )?(?:hear|see) me`
  + `|(?:i|you)[\u2019\']?re on mute|i[\u2019\']m on mute|(?:i|we)(?:[\u2019\']?m| are)? (?:cutting out|breaking up|on a delay)`
const LOGISTICS_PAUSE = '(?:just\\s+)?give me\\s+(?:a|one|30|60)\\s+(?:second|sec|secs|seconds|moment|minute)'
  + '|(?:one|a)\\s+(?:quick\\s+)?(?:second|sec|secs|seconds|moment|minute)|hang on|hold on'
  + `|hold\\s+on(?:${LOGISTICS_SEP}(?:a|one)\\s+(?:sec|second|moment|minute))?`
  + `|i[\u2019\']ll\\s+(?:be right back|come back in a minute|grab (?:my|the) [a-z][a-z ]{1,24})`
  + `|back\\s+(?:now|with you)`

const logisticsChunk = new RegExp(
  `^(?:(${LOGISTICS_MECHANICS})(?:${LOGISTICS_SEP}${LOGISTICS_TAG})?|${LOGISTICS_PAUSE}|${LOGISTICS_FILLER})${LOGISTICS_SEP_OR_EMPTY}`,
  'i',
)

// Anchored literal rules from main (audibility, acknowledgements, pauses, mic apologies).
// They stay as a first pass so already-measured coverage is not lost.
function legacyLogisticalCheck(question = '') {
  const q = String(question || '').trim()
  // Optional spoken filler/apology prefix ("Um, can you see my screen?",
  // "Right, can you hear me now?") and a short polite tail ("…okay?", "…right
  // now?"). Every pattern stays fully anchored, so a filler-prefixed REAL
  // question ("Okay, can you write the code?") still falls through actionable.
  const fillerPrefix = String.raw`(?:(?:hello|hi|hey|sorry|oops|um|uh|right|okay)[,.!? ]*)?`
  const politeTail = String.raw`(?:\s+(?:now|okay|ok|alright|right|there|from (?:my|your) side)){0,2}`
  const audibility = new RegExp(
    `^${fillerPrefix}(?:am i audible|can you hear me|is (?:it|this|that|my screen) visible(?: (?:to|for) you)?|can you see (?:it|this|that|my screen)|is (?:the )?(?:audio|screen share) (?:fine|clear|working)|are you (?:there|(?:able to )?(?:hear|see) me))${politeTail}[?.! ]*$`,
    'i',
  )
  if (audibility.test(q)) return true
  // Short acknowledgments are not a request to regenerate the previous answer.
  // Keep this anchored: "Okay, can you write the code?" MUST remain actionable.
  if (/^(?:(?:hello|hi|hey|yes|yeah|yep|okay|ok|right|sure|fine|absolutely|exactly|understood|got it|good enough|that's good enough|thank you|thanks|bye)[\s,.!?]+){1,8}$/i.test(q + ' ')) return true
  // Pauses: optional thanks/apology lead-in and trailing "please" allowed
  // ("Thanks, one moment please"), still fully anchored.
  if (/^(?:(?:thanks?|thank you|sorry|oops|um|uh|just)[,. ]+)?(?:(?:just\s+)?give me\s+(?:a|one)\s+(?:second|moment|minute)(?:\s+please)?|(?:(?:just\s+)?(?:one|a))\s+(?:second|moment|minute)(?:\s+please)?|hold on(?:\s+a\s+(?:moment|second))?|i'?ll\s+(?:be right back|come back in a minute))[.!,\s]*$/i.test(q)) return true
  // Mic-trouble apologies that end in a brief pause ("Sorry, my mic was
  // muted, one second.") — a real ask after the apology does not match.
  if (/^(?:sorry|oops|um|uh)[,.!? ]+(?:my (?:mic|audio|connection|screen)(?:'s| was| is)? (?:muted|off|dropped|frozen|not working|cutting out)?[,. ]*)?(?:one|a) (?:second|moment|minute)(?: please)?[.!, ]*$/i.test(q)) return true
  return false
}

export function isLogisticalCheck(question = '') {
  if (legacyLogisticalCheck(question)) return true
  let rest = String(question || '').trim()
  // Bounded: at most six chunks, so this stays a cheap linear scan on a Live hot path.
  for (let chunks = 0; rest && chunks < 6; chunks++) {
    const match = logisticsChunk.exec(rest)
    if (!match) return false
    const next = rest.slice(match[0].length)
    if (next.length === rest.length) return false
    rest = next.trim()
  }
  return rest === ''
}

/** @typedef {'software_engineering'|'AI_ML'|'data'|'product'|'business_analysis'|'program_management'|'sales'|'business_development'|'marketing'|'finance'|'operations'|'customer_success'|'customer_support'|'HR'|'design'|'consulting'|'leadership'|'domain_specific'|'unknown'} RoleFamily */

const ROLE_RULES = [
  { family: 'product', re: /\b(product manager|product owner|\bpm\b|product management)\b/i },
  { family: 'AI_ML', re: /\b(machine learning|ml engineer|ai engineer|data scientist|llm|genai|deep learning)\b/i },
  { family: 'data', re: /\b(data engineer|analytics engineer|bi engineer|etl|data analyst)\b/i },
  { family: 'sales', re: /\b(account executive|\bae\b|sales|sdr|bdr|quota|pipeline)\b/i },
  { family: 'business_development', re: /\b(business development|\bbd\b|partnerships)\b/i },
  { family: 'marketing', re: /\b(marketing|growth|brand|campaign|seo|content marketer)\b/i },
  { family: 'finance', re: /\b(finance|accountant|fp&a|controller|investment analyst)\b/i },
  { family: 'HR', re: /\b(human resources|\bhr\b|recruiter|talent acquisition|people ops)\b/i },
  { family: 'design', re: /\b(ux|ui|product designer|visual designer|design systems?)\b/i },
  { family: 'program_management', re: /\b(program manager|project manager|scrum master|delivery manager)\b/i },
  { family: 'business_analysis', re: /\b(business analyst|\bba\b|requirements analyst)\b/i },
  { family: 'operations', re: /\b(operations|ops manager|process improvement|supply chain)\b/i },
  { family: 'customer_success', re: /\b(customer success|\bcs\b manager|csm)\b/i },
  { family: 'customer_support', re: /\b(customer support|support engineer|help desk)\b/i },
  { family: 'consulting', re: /\b(consultant|consulting|advisory)\b/i },
  { family: 'leadership', re: /\b(engineering manager|director|vp |head of|cto|ceo)\b/i },
  { family: 'software_engineering', re: /\b(software|backend|frontend|full[- ]?stack|sre|devops|platform engineer| swe\b|engineer)\b/i },
]

export function inferRoleFamily(profile = {}) {
  const blob = [profile.targetRole, profile.currentRole, profile.jobDescription, profile.interviewType]
    .filter(Boolean).map(String).join(' ')
  if (!blob.trim()) return 'unknown'
  for (const r of ROLE_RULES) if (r.re.test(blob)) return r.family
  return 'unknown'
}

const EXPLICIT_NEW_TOPIC = /\b(forget (?:that|the design|about)|let'?s (?:do|switch|move)|switch(?:ing)? to|new question|coding question|new (?:[a-z-]+\s+){0,2}(?:problem|question|task)|different (?:problem|question|topic)|actually,?\s+(?:solve|write|implement)|leetcode|two sum|tell me about (?:yourself|a time|your)|walk me through|design (?:a|an|the)\b|design [A-Za-z])/i
const EXPLICIT_COMPARISON = /\b(difference between|different from|versus|vs\.?)\b/i
const ANAPHORA = /\b(that|this|it|those|these|above|previous|same)\b/i

const FOLLOW_UP_SHAPE = /^(?:why(?:\s+not)?|how(?:\s+so)?|what\s+if|what\s+about|how\s+about|okay\.?\s+what about|and(?:\s+then)?|can you (?:explain|elaborate|expand|optimi[sz]e)|explain(?:\s+that|\s+more)?|elaborate|give me an example|go back|no,?\s*i meant|the other (?:one|thing)|scale that|what happens if|why (?:postgres(?:ql)?|mongodb|redis|mysql|kafka|sql|nosql)\b)/i
/**
 * "how"/"why" only begin a continuation when they are followed by a referential clause.
 * Bare "how …?" / "why …?" that names its own subject ("how does a hash map work?")
 * is a fresh question, so the bare interrogative must not be treated as a follow-up.
 */
const SELF_CONTAINED_INTERROGATIVE_RE = /^(?:how|why)\b[^.?!]{0,50}?\b(?:does|do|did|is|are|was|were|can|could|should|would|will)\b/i

const SHORT_FOLLOW_UP = /^(why|why not|how|how so|and then|what if|what about|explain|elaborate)(\?|\.)?\s*$/i

/** Topic-continuation cues when lastClassification anchors the parent (M1 contracts). */
const SD_CONTINUATION = /\b(functional requirements?|non[- ]?functional|nfrs?|concurrent|seat booking|caching|sharding|shard|availability|consistency|latency|throughput|postgres(?:ql)?|mongodb|redis|database|scale that|load balanc)/i
const DSA_CONTINUATION = /\b(optimi[sz]e(?:\s+this)?|time complexity|space complexity|big[- ]?o|write (?:it|this|the (?:code|solution)) in|brute force|edge cases?|in (?:java|python|typescript|javascript|go|c\+\+|kotlin|swift)\b)/i
const PM_CONTINUATION = /\b(metrics?(?:\s+would you)?|north star|trade.?offs?|prioriti[sz]e|success metrics|user stor)/i
const SALES_CONTINUATION = /\b(still refuse|still say no|push ?back|discount|what if they)/i
const PROJECT_CONTINUATION = /\b(your contribution|what was your (?:role|contribution)|what did you (?:personally )?(?:do|own|build)|how did you (?:approach|solve))/i

/**
 * Mid-thread *requirement changes* — the interviewer revises the problem on purpose:
 * "Now add a test for the empty case.", "Change the constraint: writes are now 100x reads.",
 * "Also handle duplicates.", "Let's assume the array is sorted.", "Add rate limiting to it."
 *
 * These are continuations of the open topic even though they are not phrased as a
 * question and carry no pronoun. Without this the turn degrades to `general`, which
 * drops the parent's context budget (résumé card, coding language, doc emphasis).
 *
 * The cue must name the artifact or constraint being changed so that a genuine topic
 * switch ("Forget that, tell me about your biggest challenge.") is never absorbed.
 */
const REQUIREMENT_CHANGE_RE = /\b(?:now|also|and)?\s*(?:add|include|handle|cover|support|account for|consider|assume|change|update|modify|adjust|switch to|start with|begin with|make sure (?:you|we) (?:handle|cover|include)|let'?s assume|suppose|for this (?:one|round)|going forward)\b/i
const REQUIREMENT_CHANGE_OBJECT_RE = /\b(?:test|tests|case|cases|edge case|constraint|constraints|requirement|requirements|assumption|assumptions|input|inputs|output|outputs|example|examples|sample|samples|scenario|scenarios|condition|conditions|rule|rules|budget|limit|limits|latency|throughput|cache|caching|index|indexes|error|errors|exception|exceptions|retry|retries|timeout|timeouts|fallback|failover|validation|logging|metrics?|alerting|alert|alerts|documentation|comment|comments|refactor|cleanup|rename|flag|parameter|argument|arg|params|default|defaults|language|languages|version|payment|payments|user|users|customer|customers|region|regions|tenant|tenants|scale|scaling|partition|shard|capacity|duplicate|duplicates|null|empty|negative|negative numbers|unicode|decimal|rounding|sort|sorted|order|ordered|order of|ordering|async|asyncronous|thread|threaded|concurrent|concurrently|batch|batching|stream|streaming|retry|multi[- ]?region|multi[- ]?tenant|zero[- ]?downtime|idempotenc\w*|backfill|migration|schema|api|endpoint|request|response)\b/i
/** An explicit constraint revision ("the constraint is now X", "writes are now 100x reads"). */
const CONSTRAINT_REVISION_RE = /\b(?:constraint|assumption|requirement|condition|rule|limit|budget|capacity|input size|scale|volume|load|throughput|latency|availability|consistency)\b[^.?!]{0,40}\b(?:is|are|has|have|becomes?|changed?|updated?|now|instead)\b|\bnow\s+(?:the\s+)?(?:constraint|assumption|requirement|condition|rule|limit|budget|capacity)\b|\b(?:let'?s|we'?ll|we)\s+(?:now\s+)?assume\b/i
/** A bare imperative that names a new capability to add to the current design/solution. */
const CAPABILITY_ADD_RE = /\b(?:add|include|support|handle|cover|account for|implement|build in|introduce|incorporate)\b[^.?!]{0,60}\b(?:rate limiting|caching|cache|retry|retries|fallback|auth(?:entication|orization)?|validation|logging|monitoring|metrics?|pagination|index(?:ing|es)?|sharding|partitioning|replication|failover|multi[- ]?tenancy|multi[- ]?region|transactions?|idempotency|pagination|cursor|webhook|notification|encryption|compression|batching|audit trail|versioning|canary|blue[- ]?green|debounce|throttle|backpressure|stream(?:ing)?|circuit breaker|rate limiter|oauth|jwt|tls|https|sse|websocket|grpc|protobuf|migration|backfill)\b/i

function lastInterviewer(history = []) {
  for (let i = history.length - 1; i >= 0; i--) {
    const t = history[i]
    if (t?.role === 'interviewer' && t.text) return String(t.text)
  }
  return ''
}

function parentAnchorType(lastClassification) {
  if (!lastClassification) return null
  if (lastClassification.questionType === 'follow_up') {
    return lastClassification.parentType || null
  }
  return lastClassification.questionType || lastClassification.parentType || null
}

/**
 * A turn that names its own subject is a fresh question, not a continuation.
 *
 * The pronoun heuristic ("…for this role", "How does a hash map work?") used to absorb
 * any short question containing "this/that/it" into the previous topic. A self-contained
 * question states its subject explicitly, so it must start a new topic.
 *
 * The subject must be a *recognised standalone concept* (a named data structure, a
 * product, a protocol, a career attribute). A question about an unnamed aspect of the
 * open topic ("How would you handle a replica lag?") is a probe on the parent, not a
 * new topic, so it stays a follow-up.
 */
function isSelfContainedQuestion(q) {
  const s = String(q || '').trim()
  if (!s) return false
  // "How do you solve it?", "What about that?" — no subject, stay referential.
  if (!/\b(what|which|who|when|where|why|how|explain|describe|compare|define)\b/i.test(s)) return false
  // An anaphoric referent ("that", "it", "the above") means the subject was already
  // given — the turn continues the parent, it does not restart the topic.
  // A demonstrative determiner ("for this role", "that design") is different: it
  // modifies a named noun instead of replacing one, so the question still states its
  // own subject and must not be absorbed by the previous topic.
  if (/\b(?:that|those|it|they|them|the above|the same|the previous|the earlier)\b/i.test(s)) return false
  if (/\b(?:this|these)\b/i.test(s)
    && !/\b(?:this|these)\s+(?:role|job|position|company|team|product|candidate|interview|process|system|design|approach|code|solution|question|answer)\b/i.test(s)) return false
  // Referential openings ("what about that", "how do you do that") have no subject.
  if (/^(?:and\s+)?(?:what about|how about|how do you do|why is that|why did you|what does that|how come)\b/i.test(s)) return false
  // An explicit anaphor pointing backwards is a continuation even if a subject appears.
  if (/\b(?:the (?:same|above|previous|earlier)|your (?:previous|last|above)|that (?:one|approach|design|solution|code)|the (?:it|one))\b/i.test(s)) return false
  // The subject must be a named concept, not an open-ended probe on the parent topic
  // ("how would you handle a replica lag?", "explain the trade-offs").
  if (OPEN_ENDED_PROBE_RE.test(s)) return false
  // A recognised standalone concept (data structure, product, protocol, career fact)
  // makes the question self-contained.
  if (CONCEPT_TOPIC_RULES.some(rule => rule.re.test(s))) return true
  // A concrete named subject ("salary band", "notice period") is self-contained too.
  return NAMED_SUBJECT_RE.test(s)
}

/**
 * Probe phrasings that ask about an aspect of the open topic rather than naming a
 * standalone concept. These stay follow-ups even though they name a noun.
 */
const OPEN_ENDED_PROBE_RE = /\b(?:how would you handle|how do you handle|how would you (?:deal with|approach|tackle|solve|address|support|prevent|mitigate|recover|handle)|what would you do|how would you (?:design|implement|build|structure|organize|prioriti[sz]e|measure|improve)|how do you (?:design|implement|build|structure|organize|prioriti[sz]e|measure|improve)|explain the (?:trade.?offs?|design|approach|reasoning|reason|implementation)|tell me about the (?:trade.?offs?|design|approach))\b/i
/**
 * A concrete named subject for a standalone question ("salary band", "notice period",
 * "career progression"). These are short noun phrases, not open-ended probes.
 */
const NAMED_SUBJECT_RE = /\b(?:salary|compensation|notice period|notice|availability|notice period|start date|notice|relocation|visa|sponsorship|remote|work authorization|notice|benefits|equity|bonus|overtime|leave|vacation|parental|probation|confirmation period|background check|reference|references|portfolio|github|linkedin|portfolio)\b/i

function looksLikeFollowUp(question, history, lastClassification = null) {
  const q = String(question || '').trim()
  if (!q) return false
  // Career / intro / company "why" questions are standalone, not follow-ups.
  if (INTRO_RE.test(q) || EXPERIENCE_RE.test(q) || BEHAVIORAL_RE.test(q) || PROJECT_RE.test(q) || ASSIGNMENT_RE.test(q)) return false
  // Company fit is standalone — but not sales objections that mention "our product".
  if (COMPANY_RE.test(q) && !SALES_RE.test(q)) return false
  // A named comparison is a new technical question unless the speaker explicitly
  // points back to the parent ("why is that different from X?").
  if (EXPLICIT_COMPARISON.test(q) && !ANAPHORA.test(q)) return false
  if (EXPLICIT_NEW_TOPIC.test(q) && !SHORT_FOLLOW_UP.test(q)) return false
  const prior = lastInterviewer(history)
  const anchor = parentAnchorType(lastClassification)
  if (!prior && !history?.length && !anchor) return false
  // "How does binary search work?" after Jump Game is a NEW DSA question, not
  // a follow-up merely because it starts with "How". Same-topic probes still
  // inherit the parent, and explicit "this/that" retains follow-up semantics.
  if (['dsa', 'coding', 'screen_code'].includes(anchor)) {
    const namedTopic = q.match(/\b(binary search|jump game|two sum|linked list|sliding window|merge sort|quick sort|heap sort|bfs|dfs)\b/i)?.[1]
    const priorTopic = String(lastClassification?.parentTopic || lastClassification?.question || prior).toLowerCase()
    if (namedTopic && !priorTopic.includes(namedTopic.toLowerCase())
      && !/\b(this|that|same|previous|above)\b/i.test(q)) return false
  }
  // Strong, unambiguous follow-up shapes win before any self-contained guard.
  if (SHORT_FOLLOW_UP.test(q)) return true
  // A bare "how/why …" that names its own subject ("how does a hash map work?") is a
  // fresh question, so it must not be captured by the broad follow-up shape rule.
  if ((SELF_CONTAINED_INTERROGATIVE_RE.test(q) || /^(?:can you|could you|please)?\s*(?:explain|describe|define)\b/i.test(q)) && isSelfContainedQuestion(q)) return false
  if (FOLLOW_UP_SHAPE.test(q)) return true
  // A self-contained question that merely contains a pronoun is not a follow-up.
  // "What is the salary band for this role?" and "How does a hash map work?" name
  // their own subject, so they start a fresh topic rather than continuing the parent.
  if (isSelfContainedQuestion(q)) return false
  if (words(q) <= 8 && /\b(that|this|it|those|these|there|instead|alternative)\b/i.test(q)) return true
  if (words(q) <= 12 && /\b(why (?:not )?(?:postgres(?:ql)?|mongodb|redis|mysql|kafka)|what if .{0,40} (?:fail|goes? down)|how (?:would|do) you scale)\b/i.test(q)) return true
  if (FOLLOW_UP_SHAPE.test(q)) return true
  if (words(q) <= 8 && /\b(that|this|it|those|these|there|instead|alternative)\b/i.test(q)) return true
  if (words(q) <= 12 && /\b(why (?:not )?(?:postgres(?:ql)?|mongodb|redis|mysql|kafka)|what if .{0,40} (?:fail|goes? down)|how (?:would|do) you scale)\b/i.test(q)) return true
  // Mid-thread requirement changes continue the open topic even without a pronoun.
  if (looksLikeRequirementChange(q)) return true

  // Anchored continuations (same parent topic) — prevents "general" when SD/DSA/PM mid-thread.
  if (anchor === 'system_design' && SD_CONTINUATION.test(q)) return true
  if ((anchor === 'dsa' || anchor === 'coding') && DSA_CONTINUATION.test(q)) return true
  if (anchor === 'product_case' && PM_CONTINUATION.test(q)) return true
  if ((anchor === 'sales_roleplay' || anchor === 'customer_scenario') && SALES_CONTINUATION.test(q)) return true
  if ((anchor === 'project' || anchor === 'project_walkthrough' || anchor === 'experience') && PROJECT_CONTINUATION.test(q)) return true
  return false
}

/**
 * Spoken follow-up that transforms the *current* coding/screen solution
 * ("do it without X", "use O(1) space", "rewrite simpler") — must keep screen + prior code.
 *
 * A bare "make it <adjective>" ("make it faster", "make it scalable", "make it work
 * offline") is NOT a coding transform: it is a requirement change on whatever topic
 * is open (typically system design). Requiring an explicit code object keeps those
 * turns on their real parent instead of hijacking them into the DSA playbook.
 */
export function isCodingTransformFollowUp(question = '') {
  const q = String(question || '').trim()
  if (!q || q.length > 220) return false
  return /\b(can you |could you |please )?(do (?:it|that|this)|rewrite|reimplement|solve (?:it|that|this)|change (?:it|the (?:code|solution)))\b/i.test(q)
    // "make it ..." only counts when a code artifact is named (code/solution/algorithm/function).
    || /\bmake (?:it|that|this)(?:\s+\w+){0,2}\s+(?:code|solution|algorithm|function|implementation|script)\b/i.test(q)
    || /\bwithout (?:using )?(?:any )?(?:extra )?(?:data structures?|arrays?|hash\s*maps?|maps?|sets?|recursion|heaps?)\b/i.test(q)
    || /\b(?:using )?(?:only )?(?:o\(1\)\s*space|constant space|in[- ]?place|two pointers?|no extra (?:space|memory))\b/i.test(q)
    || /\b(?:simpler|brute force|more optimal|optimize (?:it|this|the (?:code|solution)))\b/i.test(q)
    // Real live interviews often give tiny commands after a code screenshot.
    // Treat them as follow-ups ONLY when a coding/screen parent exists.
    || /\b(?:console(?:\.log)?|print (?:the )?(?:output|result)|run (?:it|this)|code it|paste (?:it|the code)|write (?:the )?code|write (?:a )?snippet|minimum (?:number of )?jumps?|jump count|how many jumps|instead of (?:true|false|boolean)|return (?:a )?(?:number|count)|make this change)\b/i.test(q)
}

/**
 * Mid-thread requirement change that DROPS the implementation ("just explain
 * the approach, no code") — must stay a follow-up on the coding parent so
 * topic/context carry over while the output contract suppresses code.
 * Standalone occurrences are not follow-ups (coding-parent guard in
 * classifyTurn), so "Explain recursion, no code" cold still classifies fresh.
 */
const NO_CODE_REQUIREMENT_CHANGE_RE = /\b(no code|without code|don'?t (?:write|show|code)|just (?:explain|describe|tell|talk me through)|explain (?:only|the approach|it|that)|skip (?:the )?code|in words only|words? only|only (?:the )?(?:approach|intuition|idea|explanation))\b/i

export function isRequirementChangeFollowUp(question = '') {
  const q = String(question || '').trim()
  return q.length > 0 && q.length <= 220 && NO_CODE_REQUIREMENT_CHANGE_RE.test(q)
}

function words(q) {
  return String(q || '').split(/\s+/).filter(Boolean).length
}

/**
 * Does this turn revise the requirements of the question already in flight?
 *
 * Signals (all require an explicit object or capability so a topic switch is safe):
 *  - a constraint/assumption revision ("Change the constraint: writes are now 100x reads.")
 *  - an imperative that adds a case or facet to the open problem ("Now add a test for
 *    the empty case.", "Also handle duplicates.")
 *  - an imperative that adds a named capability to the open design ("Add rate limiting to it.")
 */
function looksLikeRequirementChange(q) {
  const s = String(q || '').trim()
  if (!s || s.length > 240) return false
  // An explicit code/implementation request is a fresh coding turn, not a refinement
  // of the previous question ("Give me Playwright code ... and add it to cart").
  if (CODING_REQUEST_RE.test(s) || IMPLEMENT_INTENT_RE.test(s)) return false
  if (CONSTRAINT_REVISION_RE.test(s)) return true
  if (CAPABILITY_ADD_RE.test(s)) return true
  if (!REQUIREMENT_CHANGE_RE.test(s)) return false
  // Require a named object/capability so generic imperatives ("now be more specific")
  // do not silently absorb an unrelated turn.
  if (REQUIREMENT_CHANGE_OBJECT_RE.test(s)) return true
  // A pronoun only counts when it directly names the thing being changed
  // ("add caching to it", "make it handle duplicates") — a stray "it" elsewhere in
  // the sentence ("add it to cart") is not a requirement change.
  return /\b(?:add|include|handle|cover|support|account for|consider|assume|change|update|modify|adjust|switch to|replace|extend|incorporate|introduce|implement)\b[^.?!]{0,40}\b(?:it|that|this|the same|the design|the solution|the code|the algorithm)\b/i.test(s)
}

/** Experience / intro / resume — must beat broad "what/why/do" technical matching. */
const INTRO_RE = /\b(tell me about yourself|introduce yourself|walk me through your (?:background|resume)|give me (?:a|your) (?:quick )?intro|who are you)\b/i
const EXPERIENCE_RE = /\b(what do you (?:do|work on)|what(?:'s| is) your (?:current )?role|current role|your experience|tell me about your experience|what did you (?:personally )?(?:build|own|ship|lead)|biggest challenge|hardest (?:project|bug|incident|problem)|production (?:incident|outage|issue)|looking for a (?:change|new role)|why are you looking|why (?:do you want to )?leave|your strengths?|your weaknesses?|what are you good at|how did you (?:use|work with))\b/i
const PROJECT_RE = /\b(walk me through|end.?to.?end|deep.?dive|project you (built|led|worked|shipped)|tell me about (a|your).{0,18}(project|system you built|service you built)|something you built|most (challenging|complex) project)\b/i
/** Take-home / company assignment — not a textbook "what is X" knowledge Q. */
const ASSIGNMENT_RE = /\b(assignment|take[- ]?home|takehome|coding challenge|case study|homework)\b/i
const BEHAVIORAL_RE = /\b(tell me about a time|describe a (situation|time)|conflict|disagree|weakness|strength|failure|mistake|proud|gave feedback|leadership|miss(?:ed|ing) (?:a |the |their |his |her )?deadlines?|under pressure|handle(?:d)? ambiguity|team (?:is|are) (?:upset|unhappy|frustrated)|(?:employee|teammate|colleague) (?:keeps )?(?:miss\w+|underperform\w*|struggl\w*))\b/i
/** Hypothetical-scenario behavioral asks ("…keeps underperforming. What do you do?")
 * must beat EXPERIENCE_RE's `what do you do` — checked before the experience branch. */
const SCENARIO_BEHAVIORAL_RE = /\b(?:miss(?:ed|ing) (?:a |the |their |his |her )?deadlines?|team (?:is|are) (?:upset|unhappy|frustrated)|(?:employee|teammate|colleague|report) (?:keeps )?(?:miss\w+|underperform\w*|struggl\w*))\b/i
const COMPANY_RE = /\b(why (do you want to work|us\b|this company|here\b|join)|what do you know about (us|the company|our)|our (product|mission|company|team))\b/i
const SYSTEM_DESIGN_RE = /\b(system design|high[- ]?level design|\bhld\b|\blld\b|how (?:would|do) you design|design (?:a|an|the)\b|design [A-Za-z][\w.-]{1,40}|architect(?:ure|ing)?\b|scal(?:e|able|ability)|throughput|load.?balanc|shard|partition|replicat|distributed|micro.?services?|\bcdn\b|consistency|cap theorem|\bsql\b|nosql|kafka|rabbitmq|booking system|ticketing system|url shortener|news feed|chat (?:app|system)|rate limiter)\b/i
const DSA_RE = /\b(algorithm|complexity|big[- ]?o|dynamic programming|\bdp\b|recursion|binary search|two pointers|sliding window|\bbfs\b|\bdfs\b|leetcode|subarray|substring|linked list|\bgraph\b|\btree\b|\bheap\b|\barray\b|hashmap|hash map|optimi[sz]e|time limit|two sum|shortest path|union[- ]?find|backtracking|prefix sum|trie)\b/i
const CODING_REQUEST_RE = /\b(?:write|show|give|provide|create|implement|code|script|automate)\b[\s\S]{0,120}\b(?:code|function|method|script|test|automation|playwright|cypress|selenium|python|javascript|typescript|java|c\+\+|c#|go)\b|\b(?:playwright|cypress|selenium)\b[\s\S]{0,120}\b(?:code|script|test|automation)\b/i
/** Narrow technical — concept knowledge only; excludes you/your/role/strength experience. */
const TECHNICAL_RE = /\b(what(?:'s| is| are)(?! you\b)(?! your\b)|explain(?! how you\b)|describe what|difference between|differ(?:ence|ent)?|define|pros and cons|trade.?offs? between|when (?:would|should|do) you use|why (?:do we|use|is|are)(?! you\b)|what happens (?:when|if)|how does .{1,40} work)\b/i
const SCREEN_CODE_RE = /\b(what does (?:this|the) code|find the bug|what'?s wrong with (?:this|the) code|time complexity of this code|optimi[sz]e this code|implement this (?:function|method|code|algorithm))\b/i
const SCREEN_DIAGRAM_RE = /\b(explain (?:this|the) (?:architecture|diagram|design)|what'?s wrong with (?:this|the) diagram|walk me through (?:this|the) (?:architecture|diagram))\b/i

const PRODUCT_CASE_RE = /\b(design (?:a |an )?feature|prioriti[sz]e|roadmap|user stor(?:y|ies)|metric|north star|go.?to.?market|product sense|how would you measure (?:success|impact|outcomes?)|how would you (?:launch|measure|improve) (?:this )?(?:product|feature))\b/i

/**
 * Topic taxonomy for "how does X work?" / "what is X?" / "explain X".
 *
 * The three legacy keyword lists (SYSTEM_DESIGN_RE / DSA_RE / TECHNICAL_RE) overlapped
 * heavily and routed the *same* interrogative shape three different ways depending on
 * whether the topic happened to be listed:
 *   "How does a hash map work?"   -> dsa
 *   "How does Kafka work?"        -> system_design
 *   "How does Redis work?"        -> technical
 *   "How does sharding work?"     -> technical
 *
 * A concept question ("how does X work?") asks for the *mechanism* of one thing. It is
 * technical knowledge, never a design task and never a coding task, regardless of
 * whether the topic also appears in the SD or DSA vocabulary. Design/coding intent is
 * carried by the surrounding verbs ("design", "implement", "write code for"), which are
 * matched separately and take precedence.
 *
 * Order matters: the more specific data-structure/algorithm families are checked first,
 * then distributed-systems primitives, then generic infrastructure, then everything else.
 */
const CONCEPT_TOPIC_RULES = [
  // Data structures and classic algorithms — concept questions about them stay technical.
  { type: 'technical', re: /\b(?:hash ?map|hash ?table|linked list|binary search|binary tree|balanced tree|red[- ]?black tree|b[- ]?tree|trie|radix tree|heap|priority queue|stack|queue|deque|graph|recursion|dynamic programming|backtracking|two pointers?|sliding window|prefix sum|union[- ]?find|disjoint set|fenwick|segment tree|bitset|array|sort(?:ing)? algorithm|quicksort|quick sort|mergesort|merge sort|heap sort|bubble sort|counting sort|binary space partition|permutations?|combinations?|subsets?|fibonacci|matrix|bit manipulation|bitmask)\b/i },
  // Distributed-systems primitives — still one concept, asked for its mechanism.
  { type: 'technical', re: /\b(?:kafka|rabbitmq|pulsar|activemq|event sourcing|cqrs|eventual consistency|consensus|raft|paxos|byzantine|distributed log|change data capture|cdc|vector clock|lamport clock|sharding|replication|partitioning|load balanc(?:er|ing)|cdn|content delivery network|api gateway|service mesh|circuit breaker|saga pattern|outbox pattern|retry|exponential backoff|rate limit(?:er|ing)?|token bucket|leaky bucket|sliding window log|quota|throttl(?:e|ing)|backpressure|message queue|pub.?sub|websocket|server[- ]sent events|sse|grpc|protobuf|oauth|jwt|tls|https|encryption|compression|index(?:ing)?|query optimizer|transaction isolation|acid|mvcc|wal|write[- ]ahead log|lsm tree|b[- ]?tree compaction|buffer pool|microservices?|micro[- ]services?|service[- ]oriented|url shortener|news feed|feed (?:algorithm|ranking)|federated search|reverse proxy|read[- ]replica|shard(?:ed|ing)? key|leader election|distributed lock|distributed transaction|saga|exactly[- ]once|at[- ]least[- ]once|idempoten(?:cy|t)|quorum|anti[- ]entropy|gossip protocol|consistent hashing|murmur ?hash|bloom filter|cuckoo filter|lsm|tiered storage|object storage|block storage|file storage|columnar|row[- ]store|oltp|olap|timeseries database|time[- ]series database|vector database|graph database|search index|inverted index|ngram|n[- ]?gram)\b/i },
  // Runtime / OS / language / network fundamentals.
  { type: 'technical', re: /\b(?:gc|garbage collection|mark[- ]and[- ]?sweep|reference counting|allocation|arena|memory management|dns|tcp|udp|http|https|quic|tls handshake|socket|kernel|scheduler|context switch|virtual memory|paging|mmap|deadlock|livelock|race condition|mutex|semaphore|condition variable|thread pool|async|event loop|actor model|goroutine|green thread|compiler|lexer|parser|ast|bytecode|jit|interpreter|type system|generics|monad|closure|lambda|iterator|generator|coroutine|serialization|deserialization|orm|orm mapper|acid)\b/i },
  // Products / services named by their own brand — concept, not a design task.
  { type: 'technical', re: /\b(?:redis|memcached|mongodb|mongo\b|cassandra|couchdb|dynamodb|postgres(?:ql)?|postgresql|mysql|mariadb|sqlite|oracle db|elasticsearch|opensearch|clickhouse|rabbitmq|sqs|kinesis|pubsub|pulsar|neo4j|cassandra|etcd|consul|zookeeper|nginx|haproxy|envoy|kubernetes|k8s|docker|terraform|prometheus|grafana|datadog|openTelemetry|jaeger|git|dockerfile|webpack|vite|babel|eslint|prettier|jest|vitest|pytest|playwright|cypress|selenium)\b/i },
]
/** Broad concept-question shape: asks about one named thing's mechanism or definition. */
const CONCEPT_QUESTION_RE = /\b(?:how does .{1,60}? work|how do(?:es)? .{1,60}? work|how would .{1,60}? work|what(?:'s| is| are) (?:the )?(?:.{1,60}?)(?:\?|$)|explain (?:the |a |an )?(?:.{1,60}?)(?:\?|$)|what happens (?:when|if|to)|how (?:is|are) .{1,60}? (?:done|handled|implemented|built|managed|computed|calculated|processed)|what(?:'s| is) the difference between|difference between)\b/i
/**
 * Design / implementation verbs — these make a turn a design or coding task even when
 * the topic word also appears in the concept taxonomy.
 */
const DESIGN_INTENT_RE = /\b(?:design|architect(?:ure|ing)?|hld|lld|system design|high[- ]level|build a system|come up with a (?:design|system|approach)|propose a (?:design|architecture|system)|scal(?:e|able|ability)|throughput|shard(?:ing)? (?:strategy|across)|partition(?:ing)? strategy|load balanc(?:er|ing) strategy|high[- ]level)\b/i
const IMPLEMENT_INTENT_RE = /\b(?:write|implement|code|solve|program|build|create) (?:a |an |the )?(?:function|method|class|algorithm|program|script|solution|code|codebase)\b|\b(?:write|implement|code|solve|do|show me|give me) (?:it|this|that|them)?\s*(?:in|using) (?:java|python|javascript|typescript|c\+\+|c#|go|rust|ruby|kotlin|swift)\b/i

/**
 * Classify a concept question ("how does X work?") by the topic taxonomy.
 * @returns {'technical'|'system_design'|'dsa'|null} null when the topic is unknown.
 */
function classifyConceptTopic(question) {
  const q = String(question || '')
  // An explicit design or implementation request is not a concept question.
  if (IMPLEMENT_INTENT_RE.test(q)) return 'dsa'
  if (DESIGN_INTENT_RE.test(q)) return 'system_design'
  for (const rule of CONCEPT_TOPIC_RULES) {
    if (rule.re.test(q)) return rule.type
  }
  return null
}
const SALES_RE = /\b(too expensive|objection|prospect|quota|discovery call|handle (?:a )?customer who|close the deal|competitor)\b/i
const HR_SIT_RE = /\b(employee conflict|performance (?:issue|review)|underperform|terminate|hire|interview panel|dei|harassment)\b/i
const WORKPLACE_SCENARIO_RE = /\b(?:employee|team|manager|colleague|co-?worker)\b[^.!?]{0,80}\b(?:missing deadlines?|upset|conflict|underperform\w*|harassment|performance issue)\b|\bemployee (?:keeps )?missing deadlines?\b/i
const MARKETING_RE = /\b(launch (?:this |the )?product|campaign|positioning|funnel|acquisition|retention|brand)\b/i
const DESIGN_PORTFOLIO_RE = /\b(portfolio|design decision|user research|wireframe|prototype|usability|accessibility)\b/i
const OPS_RE = /\b(improve (?:this |the )?process|sla|runbook|incident process|capacity planning|vendor)\b/i

/**
 * Soft context advisory — budgets/emphasis for the packer, NOT hard vetoes.
 * User-selected docs always stay eligible (rag:true, ragTypes:null).
 * Resume/JD use short fact cards for technical turns ("use if relevant"); full dump only for career turns.
 * @returns {{ identity: boolean, resume: 'none'|'short'|'full', jd: 'none'|'short'|'full', rag: boolean, ragTypes: string[]|null, customPrompt: boolean, codingLanguage: boolean, history: boolean }}
 */
export function contextNeedsFor(questionType, { isFollowUp = false, parentType = null } = {}) {
  const base = {
    identity: true,
    resume: 'short',
    jd: 'none',
    rag: true,
    ragTypes: null, // selection is the gate — never hard-filter doc types by classifier
    customPrompt: true,
    codingLanguage: false,
    history: true,
  }
  const t = isFollowUp && parentType ? parentType : questionType
  switch (t) {
    case 'intro':
    case 'resume':
    case 'experience':
    case 'project':
    case 'project_walkthrough':
    case 'behavioral':
    case 'situational':
    case 'leadership':
      return { ...base, resume: 'full', jd: 'short' }
    case 'company':
      return { ...base, resume: 'short', jd: 'full' }
    case 'system_design':
    case 'technical':
    case 'product_case':
    case 'business_case':
    case 'estimation':
    case 'analytics':
    case 'strategy':
    case 'domain':
    case 'screen_diagram':
    case 'screen_document':
    case 'sales_roleplay':
    case 'customer_scenario':
    case 'candidate_questions':
      // Soft fact card + full selected library; model ignores irrelevant resume lines.
      return { ...base, resume: 'short', jd: t === 'candidate_questions' ? 'short' : 'none' }
    case 'dsa':
    case 'coding':
    case 'screen_code':
      return { ...base, resume: 'short', jd: 'none', codingLanguage: true }
    case 'follow_up':
      return contextNeedsFor(parentType || 'general', { isFollowUp: false })
    case 'general':
    case 'unknown':
    default:
      return { ...base, resume: 'short', jd: 'none' }
  }
}

// Legacy category aliases are accepted from caller-supplied parent classifications.
// Current classification emits canonical names; persisted/older callers are not rewritten here.
function pickPlaybookKey(questionType, roleFamily) {
  switch (questionType) {
    case 'intro': return 'intro'
    case 'experience':
    case 'resume': return 'experience'
    case 'project':
    case 'project_walkthrough': return 'project_walkthrough'
    case 'behavioral':
    case 'situational':
    case 'leadership': return 'behavioral'
    case 'company': return 'company'
    case 'system_design': return 'system_design'
    case 'dsa':
    case 'coding': return 'dsa'
    case 'technical': return 'technical'
    case 'follow_up': return 'follow_up'
    case 'product_case': return 'product_case'
    case 'sales_roleplay': return 'sales_objection'
    case 'customer_scenario': return roleFamily === 'customer_success' || roleFamily === 'customer_support' ? 'customer_scenario' : 'sales_objection'
    case 'strategy':
    case 'marketing': return 'marketing_strategy'
    case 'screen_code': return 'dsa'
    case 'screen_diagram': return 'system_design'
    case 'domain':
      if (roleFamily === 'HR') return 'hr_situational'
      if (roleFamily === 'design') return 'design_portfolio'
      if (roleFamily === 'operations' || roleFamily === 'program_management') return 'operations_process'
      return 'general'
    default: return 'general'
  }
}

/**
 * Classify one interviewer turn.
 * @returns {object} Internal classification — never show raw JSON to the candidate.
 */
export function classifyTurn({
  question = '',
  profile = {},
  conversationHistory = [],
  lastClassification = null,
  recentScreen = null,
} = {}) {
  const q = String(question || '').trim()
  const roleFamily = inferRoleFamily(profile)
  const parentType = lastClassification?.questionType && lastClassification.questionType !== 'follow_up'
    ? lastClassification.questionType
    : (lastClassification?.parentType || null)
  const parentTopic = lastClassification?.parentTopic
    || lastInterviewer(conversationHistory)
    || lastClassification?.question
    || ''

  const historyForFollowUp = conversationHistory.length
    ? conversationHistory
    : (parentTopic ? [{ role: 'interviewer', text: parentTopic }] : [])
  const isFollowUpCandidate = looksLikeFollowUp(q, historyForFollowUp, lastClassification)
  // Concept questions ("how does X work?", "what is X?") are resolved by topic taxonomy
  // so the identical interrogative shape always lands in the same playbook.
  const conceptType = CONCEPT_QUESTION_RE.test(q) ? classifyConceptTopic(q) : null

  let questionType = 'unknown'
  let confidence = 'medium'
  let referencedConcept = null

  // Specific intents BEFORE follow-up / broad technical (prevents "Why are you looking…" → follow_up).
  if (SCREEN_CODE_RE.test(q) || (recentScreen?.contentType === 'coding' && /\b(this|code|bug|complexit|optim)/i.test(q))) {
    questionType = 'screen_code'
    confidence = 'high'
  } else if (SCREEN_DIAGRAM_RE.test(q) || (recentScreen?.contentType === 'system_design' && /\b(this|diagram|architecture)\b/i.test(q))) {
    questionType = 'screen_diagram'
    confidence = 'high'
  } else if (
    isCodingTransformFollowUp(q)
    && !EXPLICIT_NEW_TOPIC.test(q)
    && !CODING_REQUEST_RE.test(q)
    && (
      /^(coding|screen_code|code)$/i.test(String(recentScreen?.contentType || ''))
      || /^(coding|screen_code)$/i.test(String(recentScreen?.analysis?.contentType || recentScreen?.analysis?.screenFamily || ''))
      || parentType === 'dsa' || parentType === 'coding' || parentType === 'screen_code'
      || lastClassification?.questionType === 'dsa'
      || lastClassification?.questionType === 'coding'
      || lastClassification?.questionType === 'screen_code'
    )
  ) {
    // "Do it without data structures" after F7 / DSA — stay on the coding thread.
    questionType = 'follow_up'
    confidence = 'high'
  } else if (
    isRequirementChangeFollowUp(q)
    && (parentType === 'dsa' || parentType === 'coding' || parentType === 'screen_code'
      || lastClassification?.questionType === 'dsa'
      || lastClassification?.questionType === 'coding'
      || lastClassification?.questionType === 'screen_code')
  ) {
    // Requirement changed to no-code mid-thread — stay on the coding thread
    // as a follow-up; the answer contract suppresses code for this turn.
    questionType = 'follow_up'
    confidence = 'high'
  } else if (CODING_REQUEST_RE.test(q) && !isFollowUpCandidate) {
    // A coding task can arrive after any prior topic. Treat it as a clean coding
    // turn rather than inheriting behavioral/QA context as a follow-up.
    questionType = 'coding'
    confidence = 'high'
  } else if (INTRO_RE.test(q)) {
    questionType = 'intro'
    confidence = 'high'
  } else if (SCENARIO_BEHAVIORAL_RE.test(q) && roleFamily !== 'HR') {
    // Hypothetical people-scenarios ("a teammate keeps underperforming… What do
    // you do?") are behavioral asks, not job-history questions — this check must
    // precede EXPERIENCE_RE, whose `what do you do` alternative would claim them.
    questionType = 'behavioral'
    confidence = 'high'
  } else if (
    EXPERIENCE_RE.test(q)
    && !DSA_RE.test(q)
    && (
      !SYSTEM_DESIGN_RE.test(q)
      // Topic-reset / first-person lines mention prior SD topics ("forget the
      // system design… hardest incident", "your experience with Kafka").
      || /\b(forget|switch topics?|hardest|production (?:incident|outage|issue)|strengths?|weaknesses?|current role|your experience|how did you (?:use|work with))\b/i.test(q)
    )
  ) {
    questionType = 'experience'
    confidence = 'high'
  } else if (PROJECT_RE.test(q)) {
    questionType = 'project_walkthrough'
    confidence = 'high'
  } else if (
    ASSIGNMENT_RE.test(q)
    && /\b(you|your|did|do|built|work(?:ed)?|shipped|at|for|in)\b/i.test(q)
  ) {
    // "What is the assignment you did at Opptra?" must NOT become technical via "what is".
    questionType = 'project_walkthrough'
    confidence = 'high'
  } else if (roleFamily === 'HR' && (HR_SIT_RE.test(q) || WORKPLACE_SCENARIO_RE.test(q) || /\b(employee )?conflict\b/i.test(q) || BEHAVIORAL_RE.test(q))) {
    questionType = 'situational'
    confidence = 'high'
  } else if (WORKPLACE_SCENARIO_RE.test(q)) {
    // Workplace scenarios are behavioral practice even when the target role is
    // not HR; do not send them to the generic catch-all playbook.
    questionType = 'behavioral'
    confidence = 'high'
  } else if (BEHAVIORAL_RE.test(q)) {
    questionType = 'behavioral'
    confidence = 'high'
  // Sales / product role intents before company — "our product is too expensive" is an objection, not company-fit.
  } else if (['customer_success', 'customer_support'].includes(roleFamily)
    && /\b(churn|renewal|onboard(?:ing)?|escalat(?:e|ion)|support ticket|customer complaint|unhappy customer|angry customer|dissatisfied customer)\b/i.test(q)) {
    questionType = 'customer_scenario'
    confidence = 'high'
  } else if ((roleFamily === 'sales' || roleFamily === 'business_development') && SALES_RE.test(q)) {
    questionType = 'sales_roleplay'
    confidence = 'high'
  } else if (
    (roleFamily === 'product' || roleFamily === 'business_analysis')
    && PRODUCT_CASE_RE.test(q)
    && !/\b(system design|\bhld\b|micro.?service|kafka|cap theorem)\b/i.test(q)
  ) {
    questionType = 'product_case'
    confidence = 'high'
  } else if (COMPANY_RE.test(q)) {
    questionType = 'company'
    confidence = 'high'
  } else if (roleFamily === 'marketing' && MARKETING_RE.test(q)) {
    questionType = 'strategy'
    confidence = 'high'
  } else if (roleFamily === 'design' && DESIGN_PORTFOLIO_RE.test(q)) {
    questionType = 'domain'
    confidence = 'high'
  } else if ((roleFamily === 'operations' || roleFamily === 'program_management') && OPS_RE.test(q)) {
    questionType = 'domain'
    confidence = 'high'
  } else if (isFollowUpCandidate) {
    questionType = 'follow_up'
    confidence = SHORT_FOLLOW_UP.test(q) ? 'high' : 'medium'
    const m = q.match(/\b(postgres(?:ql)?|mongodb|redis|mysql|kafka|consistency|nfrs?|scale|payment|booking)\b/i)
    referencedConcept = m ? m[1] : null
  } else if (conceptType === 'technical') {
    // Concept question ("How does Kafka work?") — one named thing, mechanism asked.
    // Resolved by the topic taxonomy so the same shape never splits across playbooks.
    // Must beat SD/DSA keyword overlaps (kafka, sharding, hash map, sql…).
    questionType = 'technical'
    confidence = 'high'
  } else if (conceptType === 'system_design') {
    questionType = 'system_design'
    confidence = 'high'
  } else if (conceptType === 'dsa') {
    questionType = 'dsa'
    confidence = 'high'
  } else if (
    TECHNICAL_RE.test(q)
    && /\b(what(?:'s| is| are| happens)|define|explain|difference between)\b/i.test(q)
    && !/\b(how (?:would|do) you design|system design|\bhld\b|design (?:a|an|the)\b|design [A-Za-z])/i.test(q)
  ) {
    // Pure knowledge ("What is CAP theorem?") must beat SD keyword overlaps (cap theorem, sql…).
    questionType = 'technical'
    confidence = 'high'
  } else if (SYSTEM_DESIGN_RE.test(q)) {
    if (roleFamily === 'product' && /\bfeature\b/i.test(q) && !/\b(system|hld|distributed|kafka)\b/i.test(q)) {
      questionType = 'product_case'
    } else {
      questionType = 'system_design'
    }
    confidence = 'high'
  } else if (DSA_RE.test(q)) {
    questionType = 'dsa'
    confidence = 'high'
  } else if (TECHNICAL_RE.test(q)) {
    questionType = 'technical'
    confidence = 'medium'
  } else if (/\b(questions for (?:me|us)|do you have any questions)\b/i.test(q)) {
    questionType = 'candidate_questions'
    confidence = 'high'
  } else {
    questionType = 'general'
    confidence = 'low'
  }

  // Soft default: unknown parent → general (never assume system_design and strip career context).
  const effectiveParent = questionType === 'follow_up'
    ? (parentType && parentType !== 'follow_up' ? parentType : 'general')
    : null

  // If follow-up after behavioral/design, keep parent; default parent from history playbook cues
  let resolvedParent = effectiveParent
  if (questionType === 'follow_up' && isCodingTransformFollowUp(q)) {
    if (parentType === 'dsa' || parentType === 'coding' || parentType === 'screen_code') {
      resolvedParent = parentType
    } else if (/coding|screen_code|code/i.test(String(recentScreen?.contentType || recentScreen?.analysis?.contentType || ''))) {
      resolvedParent = 'screen_code'
    } else if (!parentType || parentType === 'general' || parentType === 'unknown') {
      // Only invent a coding parent when there is no explicit non-coding parent.
      // A technical/behavioral follow-up must retain that parent's context.
      resolvedParent = 'dsa'
    }
  } else if (questionType === 'follow_up' && !parentType) {
    const lastQ = parentTopic
    if (SYSTEM_DESIGN_RE.test(lastQ)) resolvedParent = 'system_design'
    else if (DSA_RE.test(lastQ)) resolvedParent = 'dsa'
    else if (BEHAVIORAL_RE.test(lastQ) || EXPERIENCE_RE.test(lastQ)) resolvedParent = 'behavioral'
    else if (PRODUCT_CASE_RE.test(lastQ)) resolvedParent = 'product_case'
    else resolvedParent = 'general'
  } else if (questionType === 'follow_up') {
    resolvedParent = parentType
  }

  const playbookKey = questionType === 'follow_up'
    ? 'follow_up'
    : pickPlaybookKey(questionType === 'situational' && roleFamily === 'HR' ? 'domain' : questionType, roleFamily)

  const contextNeeds = contextNeedsFor(
    questionType === 'follow_up' ? 'follow_up' : questionType,
    { isFollowUp: questionType === 'follow_up', parentType: resolvedParent },
  )

  return {
    classifierVersion: CLASSIFIER_VERSION,
    roleFamily,
    questionType,
    playbookKey,
    isFollowUp: questionType === 'follow_up',
    parentType: resolvedParent,
    parentTopic: questionType === 'follow_up' ? parentTopic : q,
    referencedConcept,
    confidence,
    contextNeeds,
    screenRelevant: !!(recentScreen && (questionType.startsWith('screen_') || /\b(this|screen|code|diagram)\b/i.test(q))),
  }
}

/**
 * Whether client should attempt document RAG for this turn.
 * Soft policy: always try when the session has selected docs — classifier must not veto.
 * (retrieveContext no-ops on empty selection.)
 */
export function shouldRetrieveDocs(_classification) {
  return true
}
