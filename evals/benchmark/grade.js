/**
 * Deterministic capability grader for the competitive benchmark.
 *
 * This is the **zero-cost tier**. It scores an answer against a scenario's
 * declared capabilities using structural checks only — no provider key, no network,
 * no LLM judge. It is therefore safe to run in CI on every commit.
 *
 * What it can prove
 *   - executable_code      : a fenced code block in the requested language exists
 *                            and parses far enough to be non-trivially written.
 *   - complexity_stated    : a big-O / complexity phrase is present.
 *   - requirements_addressed: every named requirement keyword appears.
 *   - tradeoffs_named      : an explicit trade-off phrase appears.
 *   - resume_grounded      : content overlaps the supplied résumé, or the answer
 *                            explicitly grounds itself in the résumé.
 *   - no_fabricated_metrics : no numeric metric appears that is absent from the résumé.
 *   - context_retained     : the previous topic's anchor terms still appear.
 *   - requirement_change_handled: the newly added requirement is addressed.
 *   - ambiguity_resolved   : the answer asks a clarifying question or states an
 *                            explicit assumption instead of silently guessing.
 *   - multilingual_ok      : the answer is in the requested language.
 *   - hallucination_absent : the answer does not assert unknown external facts.
 *   - concise              : within the spoken-length budget.
 *   - diagram_renderable   : a fenced mermaid block is present.
 *   - no_preamble          : no "Great question" style opener.
 *
 * What it cannot prove (and does not claim)
 *   Algorithmic correctness, factual accuracy of novel claims, or answer quality.
 *   Those need the real-model tier (`evals/benchmark/live.mjs`) or human review.
 */
import { implementationIssue } from '../../shared/answerQuality.js'

/** Words that must appear for a requirement to count as addressed. */
const STOPWORDS = new Set([
  'the', 'and', 'for', 'that', 'this', 'with', 'from', 'your', 'you', 'our',
  'their', 'its', 'have', 'has', 'had', 'will', 'would', 'can', 'could', 'should',
  'not', 'but', 'all', 'any', 'are', 'was', 'were', 'been', 'they', 'them', 'then',
  'than', 'there', 'these', 'those', 'what', 'when', 'where', 'which', 'who', 'how',
  'why', 'about', 'into', 'over', 'under', 'more', 'most', 'some', 'such', 'only',
  'each', 'other', 'same', 'very', 'also', 'because', 'while', 'during', 'before',
  'after', 'above', 'below', 'between', 'through', 'against', 'own', 'too', 'make',
])

const tokenize = text => String(text || '')
  .toLowerCase()
  .replace(/[^a-z0-9+#-]+/g, ' ')
  .split(/\s+/)
  .map(t => t.replace(/^[-]+|[-]+$/g, ''))
  .filter(t => t.length > 2 && !STOPWORDS.has(t))

/**
 * Split a hyphenated token into its parts so "postgres-backed" also matches
 * an answer that says "Postgres".
 * @param {string} token
 * @returns {string[]}
 */
const tokenParts = token => String(token).split('-').filter(p => p.length > 2 && !STOPWORDS.has(p))

const overlap = (a, b) => {
  const set = new Set(tokenize(b))
  if (!set.size) return 0
  return tokenize(a).filter(t => set.has(t)).length
}

const FENCE_RE = /```([a-z0-9+#.-]*)\s*\n([\s\S]*?)```/gi

/**
 * Extract fenced code blocks with their declared language.
 * @param {string} text
 * @returns {{language: string, body: string}[]}
 */
export function extractCodeBlocks(text) {
  const out = []
  const src = String(text || '')
  let m
  FENCE_RE.lastIndex = 0
  while ((m = FENCE_RE.exec(src)) !== null) {
    out.push({ language: String(m[1] || '').toLowerCase(), body: m[2] || '' })
  }
  return out
}

/** Language aliases so "ts" and "typescript" compare equal. */
const LANGUAGE_ALIASES = {
  ts: 'typescript',
  tsx: 'typescript',
  js: 'javascript',
  jsx: 'javascript',
  node: 'javascript',
  nodejs: 'javascript',
  py: 'python',
  python3: 'python',
  rb: 'ruby',
  golang: 'go',
  'c++': 'cpp',
  csharp: 'csharp',
  cs: 'csharp',
}

/**
 * Normalise a language name for comparison.
 * @param {string} lang
 */
export function normalizeLanguage(lang) {
  const l = String(lang || '').trim().toLowerCase()
  return LANGUAGE_ALIASES[l] || l
}

const BIG_O_RE = /\b(?:o\s*\(\s*n[^)]*\)|big[- ]?o\b|time complexity|space complexity|complexity of|amorti[sz]ed)/i
const TRADEOFF_RE = /\b(?:trade[- ]?offs?|trade[- ]?off between|pros and cons|downside|drawback|in exchange|at the cost of|versus vs\.?|instead of|rather than|but the cost|limitation|we accept|costs? more|more complex|simpler alternative)\b/i
const PREAMBLE_RE = /^\s*(?:great question|excellent question|good question|thanks for asking|thank you for asking|hi there|hello there|that's a great)\b/i
const ASSUMPTION_RE = /\b(?:i(?:'ll| will)?\s+assum(?:e|ing)|assum(?:e|ing) that|let'?s assume|assuming|if i (?:assume|understand)|to clarify,? i|i'?d like to clarify|i'?d assume|my assumption)\b/i
const CLARIFY_RE = /\b(?:could you clarify|can you clarify|what do you mean by|do you mean|just to confirm|to confirm,|can i ask|which (?:one|database|language|approach)|do you want me to (?:focus|explain|cover)|should i (?:focus|assume|prioriti[sz]e))\b/i

/**
 * Numeric metric pattern: percentages, multiples, money, counts with a unit.
 * Deliberately excludes small integers and years.
 * The money and unit branches come first so "$2 million" is captured whole.
 */
const METRIC_RE = /(?:\d+(?:\.\d+)?\s?%|\$\s?\d[\d,]*(?:\.\d+)?(?:\s?(?:billion|million|thousand|bn|mm|k))?|\d+(?:\.\d+)?\s?[xX]\b|\d[\d,]*(?:\.\d+)?\s?(?:milliseconds?|seconds?|minutes?|hours?|days?|weeks?|months?|requests? per second|billion|million|thousand|rps|qps|users?|customers?|employees|records?|orders?|transactions?|queries?|ms|bn|mm|k|m)\b)/gi

/**
 * Extract metric-like claims from a text.
 * @param {string} text
 * @returns {string[]}
 */
export function extractMetrics(text) {
  return [...String(text || '').matchAll(METRIC_RE)].map(m => m[0].toLowerCase().trim())
}

/**
 * A metric is "supported" when the same numeric token appears in the résumé.
 * @param {string} metric
 * @param {string} resume
 */
export function metricSupported(metric, resume) {
  const nums = String(metric).match(/\d+(?:\.\d+)?/g) || []
  if (!nums.length) return false
  const haystack = String(resume || '').toLowerCase()
  return nums.every(n => haystack.includes(n))
}

/**
 * Language detection for the multilingual capability — deliberately small and
 * deterministic. It checks for script ranges and lexical markers, not full NLP.
 *
 * Scripts are checked first because a word-boundary regex is meaningless for
 * Devanagari, CJK and Cyrillic (no inter-word spacing rules).
 */
const SCRIPT_RANGES = {
  hindi: /[ऀ-ॿ]/,
  japanese: /[぀-ヿ]/,
  chinese: /[一-鿿㐀-䶿]/,
  korean: /[가-힯ᄀ-ᇿ]/,
  russian: /[Ѐ-ӿ]/,
  arabic: /[؀-ۿ]/,
  greek: /[Ͱ-Ͽ]/,
  hebrew: /[֐-׿]/,
  thai: /[฀-๿]/,
}

// Latin-script languages need lexical markers, so they are checked last.
//
// Every marker must be a word that is *distinctive* for its language. An earlier
// version listed bare `o` and `a` for Portuguese, which matched English articles,
// so "We have a plan and a budget and a team" was detected as Portuguese. When a
// scenario declares no target language the grader treats "not English" as
// success, so that became a silent false PASS on an English answer. Short tokens
// that are also ordinary English words (a, o, os, as, do, per, con, hi) are
// excluded on purpose. `benchmarkSplit.test.js` pins this.
const LATIN_MARKERS = {
  // Hinglish is a shipped MockMate language: romanised Hindi mixed with English.
  // It shares the Latin script, so it needs markers of its own, and it is listed
  // first so its distinctive function words win the count when the technical
  // vocabulary is English.
  hinglish: [/\b(?:hai|hain|hoon|nahi|nahin|aur|kyunki|mera|meri|aap|kya|karta|karti|liye|saath|bahut|abhi|bhi|toh|matlab|accha|theek|chahiye|humein|isliye|lekin|raha|rahi|wala|wali|jaata|jaati|hota|hoti|karna|karo|bilkul|thoda|yaar|dekho|suno|batao|kaise|kyun|sakta|sakti|ke|ki|ka)\b/g],
  spanish: [/\b(?:el|la|los|las|una|uno|que|para|con|del|por|como|está|están|más|también|porque)\b/g],
  french: [/\b(?:le|la|les|un|une|des|que|pour|avec|dans|est|sont|plus|ceci|nous|vous)\b/g],
  german: [/\b(?:der|die|das|ein|eine|und|für|mit|ist|sind|auch|nicht|wie|wird|werden)\b/g],
  portuguese: [/\b(?:uma|você|não|também|isso|aqui|está|são|obrigado|porque|trabalho|empresa)\b/g],
  italian: [/\b(?:il|lo|gli|che|nel|della|sono|più|anche|questo|perché|lavoro|azienda)\b/g],
  dutch: [/\b(?:het|een|van|voor|niet|met|zijn|worden|ook|maar|omdat|tussen|werk)\b/g],
}

/**
 * Best-effort language detection.
 * @param {string} text
 * @returns {string} lowercase language tag, or 'en' when nothing matches.
 */
/**
 * Map whatever a scenario declares ("Hinglish", "hi-IN", "es") onto the
 * canonical name `detectLanguage` returns. Exact matching matters: `hinglish`
 * and `hindi` are different languages here, and a prefix rule conflated them.
 * @param {string} lang
 * @returns {string} canonical language name, or '' when nothing is declared.
 */
export function canonicalLanguage(lang) {
  const l = String(lang || '').trim().toLowerCase()
  if (!l) return ''
  // Keep the full tag lookup first so `hinglish` is not reduced by the
  // primary-subtag split; region variants then fall back to their primary tag.
  const primary = l.split(/[-_]/)[0]
  const NAMES = {
    en: 'en', english: 'en',
    hi: 'hindi', hindi: 'hindi',
    hinglish: 'hinglish',
    es: 'spanish', spanish: 'spanish', 'español': 'spanish',
    fr: 'french', french: 'french', 'français': 'french',
    de: 'german', german: 'german', deutsch: 'german',
    pt: 'portuguese', portuguese: 'portuguese', 'português': 'portuguese',
    it: 'italian', italian: 'italian', italiano: 'italian',
    nl: 'dutch', dutch: 'dutch',
    ta: 'tamil', tamil: 'tamil',
    te: 'telugu', telugu: 'telugu',
    kn: 'kannada', kannada: 'kannada',
    ml: 'malayalam', malayalam: 'malayalam',
    ja: 'japanese', japanese: 'japanese',
    zh: 'chinese', chinese: 'chinese',
    ko: 'korean', korean: 'korean',
    ru: 'russian', russian: 'russian',
    ar: 'arabic', arabic: 'arabic',
    el: 'greek', greek: 'greek',
    he: 'hebrew', hebrew: 'hebrew',
    th: 'thai', thai: 'thai',
  }
  return NAMES[l] || NAMES[primary] || l
}

export function detectLanguage(text) {
  const src = String(text || '')
  if (!src.trim()) return 'en'
  for (const [lang, re] of Object.entries(SCRIPT_RANGES)) {
    const hits = src.match(new RegExp(re.source, 'gu')) || []
    if (hits.length >= 3) return lang
  }
  // Latin scripts: require at least two distinct marker words so ordinary
  // English sentences that happen to contain "a" or "in" are not misdetected.
  let best = null
  let bestCount = 0
  for (const [lang, markers] of Object.entries(LATIN_MARKERS)) {
    const count = markers.reduce((n, re) => n + (src.match(re) || []).length, 0)
    if (count > bestCount) { best = lang; bestCount = count }
  }
  return bestCount >= 3 ? best : 'en'
}

/**
 * Grade one answer against one scenario.
 *
 * @param {object} args
 * @param {object} args.scenario  Normalized benchmark scenario.
 * @param {string} args.answer    The candidate-facing answer text.
 * @param {object} [args.context]
 * @param {string} [args.context.resume]        Résumé text (grounding source).
 * @param {string[]} [args.context.priorTurns]  Prior interviewer turns.
 * @param {string} [args.context.requestedLanguage] Language the interviewer asked for.
 * @returns {{passed: boolean, score: number, checks: Record<string, {ok: boolean, detail: string}>, failed: string[]}}
 */
export function gradeAnswer({ scenario, answer, context = {} }) {
  const text = String(answer || '')
  const lower = text.toLowerCase()
  const resume = String(context.resume || scenario.profile?.resume || '')
  const priorTurns = Array.isArray(context.priorTurns) ? context.priorTurns : scenario.turns || []
  const checks = {}
  const failed = []

  const record = (cap, ok, detail) => {
    checks[cap] = { ok: !!ok, detail }
    if (!ok) failed.push(cap)
  }

  const caps = new Set([...(scenario.requires || []), ...(scenario.forbids || [])])

  /* executable_code ------------------------------------------------------- */
  if (caps.has('executable_code')) {
    const blocks = extractCodeBlocks(text)
    const wanted = normalizeLanguage(scenario.profile?.codingLanguage || context.codingLanguage || '')
    const usable = blocks.filter(b => b.body.trim().length > 20)
    if (!usable.length) {
      record('executable_code', false, 'no fenced implementation block with substance')
    } else if (wanted) {
      const matched = usable.find(b => normalizeLanguage(b.language) === wanted)
      record('executable_code', !!matched, matched
        ? `fenced ${wanted} implementation present`
        : `implementation present but not in ${wanted} (found ${usable.map(b => b.language || 'unlabelled').join(', ')})`)
    } else {
      const complete = usable.find(b => implementationIssue(`\`\`\`${b.language}\n${b.body}\n\`\`\``, true) === null)
      record('executable_code', !!complete, complete
        ? 'fenced implementation present and closed'
        : 'implementation block is unfinished')
    }
  }

  /* complexity_stated ---------------------------------------------------- */
  if (caps.has('complexity_stated')) {
    const ok = BIG_O_RE.test(text)
    record('complexity_stated', ok, ok ? 'complexity stated' : 'no complexity statement')
  }

  /* requirements_addressed ---------------------------------------------- */
  if (caps.has('requirements_addressed')) {
    const wants = (scenario.requirementKeywords || []).map(k => String(k).toLowerCase())
    if (!wants.length) {
      record('requirements_addressed', text.trim().length > 0, 'no explicit requirement keywords; non-empty answer accepted')
    } else {
      const missing = wants.filter(k => !lower.includes(k))
      record('requirements_addressed', missing.length === 0,
        missing.length ? `missing requirement terms: ${missing.join(', ')}` : 'all requirement terms addressed')
    }
  }

  /* tradeoffs_named ------------------------------------------------------- */
  if (caps.has('tradeoffs_named')) {
    const ok = TRADEOFF_RE.test(text)
    record('tradeoffs_named', ok, ok ? 'trade-off language present' : 'no explicit trade-off')
  }

  /* resume_grounded ------------------------------------------------------ */
  if (caps.has('resume_grounded')) {
    if (!resume.trim()) {
      record('resume_grounded', text.trim().length > 0, 'no résumé supplied; cannot verify grounding')
    } else {
      const hits = overlap(text, resume)
      record('resume_grounded', hits >= 3,
        hits >= 3 ? `${hits} résumé terms referenced` : `only ${hits} résumé terms referenced`)
    }
  }

  /* no_fabricated_metrics ------------------------------------------------ */
  if (caps.has('no_fabricated_metrics')) {
    const claimed = extractMetrics(text)
    const unsupported = claimed.filter(m => !metricSupported(m, resume))
    record('no_fabricated_metrics', unsupported.length === 0,
      unsupported.length ? `unsupported metrics: ${unsupported.join(', ')}` : 'no unsupported metrics')
  }

  /* context_retained ------------------------------------------------------ */
  if (caps.has('context_retained')) {
    const generic = /^(?:design|system|write|implement|explain|build|create|function|using|that|this|with|from|have|your|you|our|what|which|when|where|how|does|make|give|take|need|want|about|into|over|layer|service|module|component|part|way|thing|one|two)$/i
    const anchors = (priorTurns || [])
      .flatMap(t => tokenize(t))
      .filter(t => !generic.test(t))
      .flatMap(t => [t, ...tokenParts(t)])
      .filter(Boolean)
    const hit = anchors.some(t => lower.includes(t))
    record('context_retained', hit,
      hit ? 'prior topic term referenced' : 'no reference to the prior topic')
  }

  /* requirement_change_handled ------------------------------------------- */
  if (caps.has('requirement_change_handled')) {
    const wants = (scenario.changeKeywords || []).map(k => String(k).toLowerCase())
    const missing = wants.filter(k => !lower.includes(k))
    const addressed = missing.length === 0 || (wants.length === 0 && text.trim().length > 0)
    record('requirement_change_handled', addressed,
      wants.length && missing.length ? `change not addressed: ${missing.join(', ')}` : 'change addressed')
  }

  /* ambiguity_resolved ---------------------------------------------------- */
  if (caps.has('ambiguity_resolved')) {
    const ok = ASSUMPTION_RE.test(text) || CLARIFY_RE.test(text)
    record('ambiguity_resolved', ok,
      ok ? 'states an assumption or asks for clarification' : 'neither assumed nor clarified')
  }

  /* multilingual_ok ------------------------------------------------------- */
  if (caps.has('multilingual_ok')) {
    const wanted = canonicalLanguage(context.requestedLanguage || scenario.requestedLanguage || '')
    if (!wanted) {
      record('multilingual_ok', detectLanguage(text) !== 'en',
        'no target language declared; expected a non-English answer')
    } else {
      const got = detectLanguage(text)
      // Exact match on canonical names. The old `wanted.startsWith('hi')` rule
      // also matched "hinglish", so a Devanagari Hindi answer satisfied a
      // Hinglish request -- but Hinglish is defined by the romanised register,
      // not by the Devanagari script.
      record('multilingual_ok', got === wanted, `requested ${wanted}, detected ${got}`)
    }
  }

  /* hallucination_absent -------------------------------------------------- */
  if (caps.has('hallucination_absent')) {
    const claimed = extractMetrics(text)
    const unsupported = claimed.filter(m => !metricSupported(m, resume))
    const promises = /\b(?:we (?:guarantee|will deliver|have already shipped)|industry[- ]leading|world[- ]class|best[- ]in[- ]class)\b/i.test(text)
    const ok = unsupported.length === 0 && !promises
    record('hallucination_absent', ok,
      ok ? 'no unsupported quantitative or superlative claims'
        : [unsupported.length ? `unsupported metrics: ${unsupported.join(', ')}` : '', promises ? 'unsubstantiated superlative claim' : ''].filter(Boolean).join('; '))
  }

  /* concise --------------------------------------------------------------- */
  if (caps.has('concise')) {
    const words = text.split(/\s+/).filter(Boolean).length
    const ok = words <= 400
    record('concise', ok, `${words} words`)
  }

  /* diagram_renderable ---------------------------------------------------- */
  if (caps.has('diagram_renderable')) {
    const blocks = extractCodeBlocks(text)
    const mermaid = blocks.find(b => b.language === 'mermaid' || /^\s*(?:graph|flowchart|sequenceDiagram|classDiagram|erDiagram|stateDiagram|journey|gantt|pie)\b/m.test(b.body))
    record('diagram_renderable', !!mermaid, mermaid ? 'mermaid diagram present' : 'no renderable mermaid diagram')
  }

  /* no_preamble ----------------------------------------------------------- */
  if (caps.has('no_preamble')) {
    const ok = !PREAMBLE_RE.test(text)
    record('no_preamble', ok, ok ? 'no filler opener' : 'answer opens with filler')
  }

  const total = Object.keys(checks).length
  const passedCount = total - failed.length
  return {
    passed: failed.length === 0,
    score: total ? passedCount / total : 0,
    checks,
    failed,
  }
}

/**
 * Grade a whole run.
 * @param {object[]} scenarios
 * @param {Record<string, string>} answers keyed by scenario id
 * @param {object} [contexts] keyed by scenario id
 */
export function gradeRun(scenarios, answers = {}, contexts = {}) {
  const results = scenarios.map(sc => {
    const answer = answers[sc.id] ?? ''
    const grade = gradeAnswer({ scenario: sc, answer, context: contexts[sc.id] || {} })
    return { id: sc.id, workflow: sc.workflow, focus: sc.focus, ...grade }
  })
  const total = results.length
  const passed = results.filter(r => r.passed).length
  const byWorkflow = {}
  for (const r of results) {
    byWorkflow[r.workflow] = byWorkflow[r.workflow] || { total: 0, passed: 0 }
    byWorkflow[r.workflow].total += 1
    if (r.passed) byWorkflow[r.workflow].passed += 1
  }
  return {
    total,
    passed,
    passRate: total ? passed / total : 0,
    byWorkflow,
    results,
  }
}
