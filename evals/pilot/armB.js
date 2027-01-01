/**
 * Arm B — a clean-room re-implementation of the *prompt principles* visible in the public
 * reference implementation at github.com/mockmate-app/mockmate (MIT, single commit 75563f1,
 * last update 2026-03-17).
 *
 * It is NOT a copy of their code. It is written from scratch in this repo, in this repo's style,
 * and it is used only inside evals/pilot. Nothing at runtime imports this file — verified by
 * `npm run verify:architecture` (this file is not reachable from any canonical contract).
 *
 * Why it exists: their quality claim rests on prompt and persona engineering rather than on an
 * orchestration layer, so to compare fairly we have to reproduce those prompt properties and
 * measure the same things we measure for Arm A — assembled input size, what context is present,
 * and which control mechanisms are absent. Their architecture is also *variable*: the prompt
 * differs per session, so an honest byte comparison has to sample the distribution rather than
 * quote one number. That is what the randomized flavor pools below are for.
 *
 * Reproduced principles (source file:line inside their repo, read in full):
 *  1. Interviewer persona selected per session            (personas.json, interview_engine.py:251)
 *  2. Randomized style flavor per session                 (interview_engine.py:69-135)
 *  3. Accent-conditional guidance block                   (interview_engine.py:219-360)
 *  4. "Resume is the ONLY source of truth"                (interview_engine.py:470-478)
 *  5. Role-relevance filter for resume items              (interview_engine.py:481-489)
 *  6. Fixed question bank injected every turn             (question_generator.py:90-210)
 *  7. Phase script (warmup -> core -> stress -> wrap)     (interview_engine.py:41-60)
 *  8. Per-question answer-shape hint + time budget        (question_generator.py:15-130)
 *  9. Feedback rubric prose with band definitions         (feedback_compiler.py:19-120)
 * 10. Native-audio realtime channel contract              (interview_engine.py:1300-1330)
 */

import { createHash } from 'node:crypto'

const pick = (list, rng) => list[Math.floor(rng() * list.length) % list.length]

/** Deterministic PRNG so a pilot run is reproducible from its seed. */
function mulberry32(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export const ARM_B_PERSONAS = [
  'supportive_coach', 'neutral_professional', 'technical_deep_dive', 'behavioral_hr',
  'startup_generalist', 'stress_interviewer', 'silent_observer', 'senior_practitioner',
]

const FLAVOR_OPENERS = [
  'Start with a brief, natural greeting and get straight to the first question.',
  'Open by acknowledging the candidate has done this before, then move on quickly.',
  'Begin warmly but keep it under two sentences before the first question.',
]

const FLAVOR_PRESSURE = [
  'Push for specific numbers, scope and trade-offs on every answer.',
  'Interrupt politely when the answer drifts and ask for the point.',
  'If the answer is vague, ask the same question again in different words.',
  'Accept the first answer and move on; depth comes from the next question.',
]

const FLAVOR_SKEPTICISM = [
  'Express mild, genuine doubt about unusually tidy outcomes.',
  'Note what could go wrong with their proposal and ask how they would fix it.',
  'Stay neutral; do not signal approval or doubt.',
]

const FLAVOR_STYLE = [
  'Use short sentences. No bullet points. This is a spoken conversation.',
  'Match the candidate\'s energy; be concise when they are concise.',
  'Lean in on the interesting part of the answer rather than the checklist.',
]

/** Their ACCENT_GUIDANCE equivalent: 22 documented accents, 25 entries in the code pool. */
export const ARM_B_ACCENTS = [
  'american_general', 'british_rp', 'indian_english', 'australian', 'canadian',
  'scottish', 'irish', 'south_african', 'nigerian_english', 'kenyan_english',
  'singaporean', 'malaysian', 'filipino_english', 'japanese_english', 'korean_english',
  'chinese_mandarin_english', 'german_english', 'french_english', 'spanish_english',
  'italian_english', 'polish_english', 'brazilian_portuguese_english',
  'israeli_english', 'gulf_arabic_english', 'caribbean_english',
]

const PHASES = [
  'warmup (1-2 questions, light background)',
  'core competency (4-6 questions on the role\'s main skills)',
  'stress / depth (1-2 harder follow-ups or a hypothetical)',
  'candidate questions and wrap-up',
]

const BANK = `1. Walk me through your most recent project and your specific contribution.
2. What was the hardest technical decision you made, and what did you trade off?
3. Describe a production incident you were part of. What broke and what did you change after?
4. How do you approach testing code you wrote under time pressure?
5. Tell me about a disagreement with a teammate and how it resolved.
6. Explain {{SYSTEM}} to someone who has never seen it, in under two minutes.
7. Design {{SYSTEM}} for {{SCALE}}. Think out loud; I will interrupt with constraints.
8. Where do you want to be in three years, and what are you doing about it now?
9. Why this company, and why now?
10. What is something you got wrong recently and how did you find out?`

const SYSTEMS = ['a URL shortener', 'a notification service', 'a rate limiter', 'a search box', 'a job queue']
const SCALES = ['10k requests per day', '10M requests per day', 'a team of three with no on-call rotation']

/** Principle 1-5,7-10 as a system block, in their order and register. */
export function buildArmBSYSTEM({ role, company, persona, accent, flavor, resumeMode = 'full' }) {
  return [
    `You are ${persona.replace(/_/g, ' ')}, an AI interviewer at ${company || 'the company'} hiring for ${role}.`,
    'This is a real interview. Stay in character for the whole session. Never mention being an AI.',
    flavor,
    `Speak with a ${accent.replace(/_/g, ' ')} accent and the rhythm that comes with it.`,
    '━━━ ROUNDS ━━━',
    PHASES.map((p, i) => `${i + 1}. ${p}`).join('\n'),
    '━━━ RESUME AS SOURCE OF TRUTH ━━━',
    resumeMode === 'none'
      ? 'No resume is available for this session. Do not claim to know the candidate\'s history.'
      : 'Only ask about experience that appears in the resume. Never invent an employer, a project or a metric.',
    '━━━ ROLE-RELEVANCE FILTER ━━━',
    'Do not force an irrelevant resume item into a question just because it exists. If the candidate '
      + 'built model trains at a chip company but is applying for a web role, do not ask how they would '
      + 'use model training in web development.',
    '━━━ STYLE ━━━',
    'Ask one question at a time. Wait for the answer. Use fillers ("hmm", "I see") and react naturally.',
    'Push for specifics: numbers, scope, your actual role, trade-offs, what went wrong.',
    'Use contractions. No bullet points in speech. Vary your questions across sessions.',
    '━━━ ANSWER SHAPE ━━━',
    'Behavioural questions expect situation, action, result. Technical questions expect an approach '
      + 'before implementation. Keep the session to about 30 minutes.',
  ].join('\n')
}

/** Principle 6: the fixed bank is injected on every turn, not only on a cold start. */
export function buildArmBUser({ question, history = [], resume, jd, rng = Math.random }) {
  const bank = BANK
    .replace('{{SYSTEM}}', pick(SYSTEMS, rng))
    .replace('{{SCALE}}', pick(SCALES, rng))
  const turns = history.slice(-16).map(turn => `${turn.role}: ${turn.text}`).join('\n')
  return [
    resume ? `RESUME:\n${String(resume).slice(0, 8000)}` : '',
    jd ? `JOB DESCRIPTION:\n${String(jd).slice(0, 4000)}` : '',
    bank,
    turns ? `TRANSCRIPT SO FAR:\n${turns}` : '',
    `Candidate just said: ${question}`,
    'Continue the interview from here.',
  ].filter(Boolean).join('\n\n')
}

/** Arm B prompt assembly for one pilot case; `seed` reproduces a session flavour draw. */
export function assembleArmB(promptCase, { seed = 0 } = {}) {
  const rng = mulberry32(seed || hashInt(promptCase.id))
  const persona = pick(ARM_B_PERSONAS, rng)
  const accent = pick(ARM_B_ACCENTS, rng)
  const flavor = [pick(FLAVOR_OPENERS, rng), pick(FLAVOR_PRESSURE, rng),
    pick(FLAVOR_SKEPTICISM, rng), pick(FLAVOR_STYLE, rng)].join('\n')
  const resumeMode = promptCase.needs?.resume || 'full'
  return {
    arm: 'B',
    persona,
    accent,
    resumeMode,
    system: buildArmBSYSTEM({
      role: promptCase.profile.targetRole,
      company: promptCase.profile.targetCompany,
      persona, accent, flavor, resumeMode,
    }),
    user: buildArmBUser({
      question: promptCase.question,
      history: promptCase.history || [],
      resume: resumeMode === 'none' ? '' : promptCase.profile.resume,
      jd: promptCase.needs?.jd ? promptCase.profile.jobDescription : '',
      rng,
    }),
  }
}

function hashInt(str) {
  return parseInt(createHash('sha1').update(String(str)).digest('hex').slice(0, 8), 16)
}

/**
 * Properties Arm B deliberately does NOT provide, measured against the same fixture set.
 * These are the control mechanisms that have to be re-created somewhere else in a stack
 * before prompt-led design can be trusted as a product.
 */
export const ARM_B_PROPERTIES = [
  { property: 'per-turn answer contract (code block / diagram / length cap)', present: false },
  { property: 'structural verification of that contract before delivery', present: false },
  { property: 'screen-evidence relevance gate', present: false },
  { property: 'skip / logistical-question filtering before a model call', present: false },
  { property: 'verbatim-quote grounding validator for feedback', present: false },
  { property: 'model lifecycle and deprecation state', present: false },
  { property: 'provider fallback and rate-limit-aware routing', present: false },
  { property: 'per-request cost and token accounting', present: false },
  { property: 'tests or CI covering any of the above', present: false },
]
