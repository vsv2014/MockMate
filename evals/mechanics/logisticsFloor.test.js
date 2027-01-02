// CI floors over the meeting-mechanics filter, phrased so they survive whoever's fix lands.
//
// Context that matters for review: at `d20b192` three open PRs (#214, #220, #221) each re-implement
// `isLogisticalCheck` for the same defect, with different case coverage. Measured with
// `node evals/mechanics/recall.mjs` against all four versions on the 15 positives: main catches 4/15,
// #220 7/15, #214 9/15, #221 13/15 — and every version keeps 0/12 over-skip. So the two things worth
// pinning in CI are (a) the direction that can silently damage an interview, and (b) a ratchet that
// cannot go backwards, without freezing the repo on one branch's particular wording.

import { describe, it, expect } from 'vitest'
import { isLogisticalCheck } from '../../shared/interviewClassify.js'
import { MECHANICS_POSITIVES, SUBSTANTIVE_LOOKALIKES } from './phrasings.js'

/** Upper bound on still-uncaught mechanics phrasings. TIGHTEN THIS when a fix lands — it may only fall. */
const MISSES_CEILING = 11

const misses = MECHANICS_POSITIVES.filter(({ text }) => !isLogisticalCheck(text)).map(({ text }) => text)
const overSkips = SUBSTANTIVE_LOOKALIKES.filter(({ text }) => isLogisticalCheck(text)).map(({ text }) => text)

describe('logistics filter — hard floor', () => {
  it('never skips a substantive question that merely contains mechanics words', () => {
    // This is the dangerous direction: a dropped question is invisible to the candidate until the
    // interview is over. It holds on main and on all three competing fixes, so it can gate them.
    expect(overSkips).toEqual([])
  })

  it('has teeth: an over-eager rule fails this same assertion', () => {
    // Mutation check — proves the floor above is not vacuously green. A rule that skips anything
    // containing "can you hear me" is exactly what an unanchored implementation looks like.
    const naive = text => /can you hear me|one second|sorry/i.test(text)
    const naiveOverSkips = SUBSTANTIVE_LOOKALIKES.filter(({ text }) => naive(text)).map(({ text }) => text)
    expect(naiveOverSkips.length).toBeGreaterThan(0)
    expect(naiveOverSkips).toContain('Can you hear me explain your caching design?')
    expect(naiveOverSkips).toContain('Sorry, one second — actually, explain the tradeoff first.')
  })
})

describe('logistics filter — recall ratchet', () => {
  it(`catches at least ${MECHANICS_POSITIVES.length - MISSES_CEILING}/${MECHANICS_POSITIVES.length} wrapped-mechanics phrasings`, () => {
    // Currently 4/15 on main: hesitation prefixes, politeness tails, mute statements and
    // audio-degradation notices all reach a paid generation today.
    expect(misses.length).toBeLessThanOrEqual(MISSES_CEILING)
  })

  it('still catches what main catches today, so a competing fix cannot trade coverage away', () => {
    // The four phrasings main already handles. Unlike a misses-equality assertion, this stays green for
    // whoever lands (all three open fixes keep these) and fails only if a rewrite quietly drops one.
    for (const text of ['Hello? Can you hear me?', 'Is my screen visible to you?', 'Hold on a moment.', 'Am I audible?']) {
      expect(isLogisticalCheck(text), text).toBe(true)
    }
  })

  it('publishes the remaining work list in the test output for whoever owns the function', () => {
    // Not an assertion — a report. node evals/mechanics/recall.mjs prints the same list with per-arm
    // numbers; three PRs fix overlapping subsets of it, so the list is the coordination artifact.
    expect(misses.length).toBeLessThanOrEqual(MISSES_CEILING)
    if (misses.length) process.stdout.write(`\n  mechanics still reaching a paid call (${misses.length}): ${misses.join(' | ')}\n`)
  })
})
