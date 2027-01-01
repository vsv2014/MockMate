#!/usr/bin/env node
/**
 * CLI over the offline router metrics.
 *
 *   node evals/router/routing-report.mjs                      # reads evals/pilot/out/latest.json
 *   node evals/router/routing-report.mjs --in <artifact.json> --unit est_input_tokens --json
 *
 * Zero provider calls, zero keys. It reports the cost side of routing that the pilot can actually
 * measure, and refuses to print a quality figure or a price that no artifact supports — which is the
 * whole reason §10 of the assessment asks for this before any routing claim is published.
 */
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { pilotCostReport, formatReport, assertNoFabricatedNumbers } from './fromPilot.js'

const DEFAULT_ARTIFACT = 'evals/pilot/out/latest.json'

function parseArgs(argv) {
  const out = { in: DEFAULT_ARTIFACT, unit: 'prompt_chars', json: false }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--in') out.in = argv[++i]
    else if (arg === '--unit') out.unit = argv[++i]
    else if (arg === '--json') out.json = true
    else if (arg === '--help' || arg === '-h') out.help = true
    else { process.stderr.write(`unknown argument ${arg}\n`); out.help = true }
  }
  return out
}

const args = parseArgs(process.argv.slice(2))
if (args.help) {
  process.stdout.write('usage: node evals/router/routing-report.mjs [--in <pilot artifact.json>] [--unit prompt_chars|est_input_tokens] [--json]\n')
  process.exit(0)
}

const path = resolve(args.in)
if (!existsSync(path)) {
  process.stderr.write(`no artifact at ${args.in} (out/ is git-ignored). Generate one first:\n`
    + '  node evals/pilot/run.mjs --out evals/pilot/out/latest.json\n')
  process.exit(1)
}

let artifact
try {
  artifact = JSON.parse(readFileSync(path, 'utf8'))
} catch (error) {
  process.stderr.write(`could not parse ${args.in}: ${error.message}\n`)
  process.exit(1)
}

try {
  const report = assertNoFabricatedNumbers(pilotCostReport(artifact, { unit: args.unit }))
  process.stdout.write((args.json ? JSON.stringify(report, null, 2) : formatReport(report)) + '\n')
  // Exit code stays 0: an insufficient-data quality verdict is a true statement, not a build failure.
  process.exit(0)
} catch (error) {
  process.stderr.write(`${error.message}\n`)
  process.exit(1)
}
