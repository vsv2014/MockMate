#!/usr/bin/env node
/**
 * Report `isLogisticalCheck` coverage over evals/mechanics/phrasings.js for the current checkout.
 *
 *   node evals/mechanics/recall.mjs            # table: recall, over-skip, remaining work list
 *   node evals/mechanics/recall.mjs --json     # machine-readable, for diffing two branches
 *
 * Diagnostic only — it always exits 0, because today's recall (4/15 on main at d20b192) is a known gap
 * being fixed by three open PRs, and a red build is not how a known gap gets communicated. The CI floor
 * that must never regress lives in evals/mechanics/logisticsFloor.test.js.
 */
import { isLogisticalCheck, CLASSIFIER_VERSION } from '../../shared/interviewClassify.js'
import { MECHANICS_POSITIVES, SUBSTANTIVE_LOOKALIKES } from './phrasings.js'

// A CLI that crashes when piped into `head` is just noise; keep the exit quiet.
process.stdout.on('error', error => { if (error.code === 'EPIPE') process.exit(0); throw error })

const asJson = process.argv.includes('--json')
const caught = MECHANICS_POSITIVES.filter(({ text }) => isLogisticalCheck(text))
const missed = MECHANICS_POSITIVES.filter(({ text }) => !isLogisticalCheck(text))
const overSkipped = SUBSTANTIVE_LOOKALIKES.filter(({ text }) => isLogisticalCheck(text))

if (asJson) {
  process.stdout.write(JSON.stringify({
    classifierVersion: CLASSIFIER_VERSION,
    positives: MECHANICS_POSITIVES.length,
    recall: caught.length,
    missed: missed.map(({ text, shape }) => ({ text, shape })),
    lookalikes: SUBSTANTIVE_LOOKALIKES.length,
    overSkipped: overSkipped.map(({ text }) => text),
  }, null, 2) + '\n')
  process.exit(0)
}

const pct = value => `${Math.round(value * 100)}%`
process.stdout.write(`isLogisticalCheck coverage — ${CLASSIFIER_VERSION}\n`)
process.stdout.write(`  mechanics caught      ${caught.length}/${MECHANICS_POSITIVES.length} (${pct(caught.length / MECHANICS_POSITIVES.length)})\n`)
process.stdout.write(`  substantive over-skip ${overSkipped.length}/${SUBSTANTIVE_LOOKALIKES.length}\n`)
if (missed.length) {
  process.stdout.write('  still reaching a paid generation:\n')
  for (const { text, shape } of missed) process.stdout.write(`    - "${text}"  (${shape})\n`)
}
if (overSkipped.length) {
  process.stdout.write('  DANGER — real questions being skipped:\n')
  for (const { text, why } of overSkipped) process.stdout.write(`    - "${text}"  (${why})\n`)
}
