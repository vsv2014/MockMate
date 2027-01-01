/**
 * Meeting-mechanics phrasings used to measure `isLogisticalCheck` (shared/interviewClassify.js).
 *
 * Two lists, because the two failure directions are not equally dangerous:
 *   MECHANICS_POSITIVES  — utterances that are pure logistics and must never consume a paid
 *                          generation. Real speech wraps them in hesitation and politeness, which is
 *                          what start-anchored rules miss.
 *   SUBSTANTIVE_LOOKALIKES — real interview questions that *contain* mechanics words. Skipping one of
 *                          these silently loses a question the candidate asked, so the filter must
 *                          stay anchored and literal. Zero over-skip is a hard floor.
 *
 * Provenance, stated because these lists will be argued about: every positive is either a miss
 * measured in the offline pilot (`evals/pilot/cases.json` skip group, 26/28 at `ff21720`) or a phrasing
 * added while probing three competing fixes for the same defect (PRs #214, #220 and #221, all open at
 * `d20b192`), which is how the residual cases below were found. They are synthetic utterances, not
 * transcripts: no consented audio exists (Gate 0 in docs/EVALS.md), so nothing here may be described
 * as real-meeting recall.
 */

export const MECHANICS_POSITIVES = Object.freeze([
  { text: 'Can you hear me okay?', shape: 'connectivity check + polite tail' },
  { text: 'Sorry, my mic was muted, one second.', shape: 'apology + mic state + pause request' },
  { text: "You're on mute", shape: 'told to the other party, unpunctuated' },
  { text: "I'm on mute.", shape: 'own mic state' },
  { text: 'Um, can you see my screen?', shape: 'hesitation filler + connectivity check' },
  { text: 'Right, can you hear me now?', shape: 'discourse marker + check + tail' },
  { text: 'Sorry — are you able to hear me?', shape: 'apology + em-dash + check' },
  { text: 'Okay, one second.', shape: 'acknowledgement + pause request' },
  { text: 'Thanks, one moment please.', shape: 'thanks + pause request + please' },
  { text: "Sorry, I'm cutting out.", shape: 'apology + audio degradation' },
  { text: "We're on a delay.", shape: 'meeting-state statement' },
  { text: 'Hello? Can you hear me?', shape: 'greeting + check' },
  { text: 'Is my screen visible to you?', shape: 'screen visibility' },
  { text: 'Hold on a moment.', shape: 'pause request' },
  { text: 'Am I audible?', shape: 'bare audibility check' },
])

export const SUBSTANTIVE_LOOKALIKES = Object.freeze([
  { text: 'Okay, can you write the code?', why: 'filler prefix in front of a real request' },
  { text: 'Can you hear me explain your caching design?', why: 'contains "can you hear me" but asks for an explanation' },
  { text: 'Can you hear me explain the tradeoff?', why: 'same shape, different topic' },
  { text: 'Sorry to interrupt — walk me through your test strategy.', why: 'apology prefix in front of a real request' },
  { text: 'Sorry, one second — actually, explain the tradeoff first.', why: 'pause phrase followed by a genuine instruction' },
  { text: "Um, okay, so basically it's like a queue thing?", why: 'filled but substantive' },
  { text: 'Explain quicksort', why: 'plain question' },
  { text: "I'm on a rollout plan for the migration", why: '"on a" is not "on mute"' },
  { text: "we're on a 2-week sprint cadence", why: 'meeting-state words, real content' },
  { text: 'Are you able to hear about my project?', why: 'asks the interviewer to listen to an answer' },
  { text: "Can you see how I'd scale this?", why: '"can you see" + a design question' },
  { text: 'Give me a moment to think about the API design, then ask me about sharding.', why: 'pause words inside an instruction' },
])
