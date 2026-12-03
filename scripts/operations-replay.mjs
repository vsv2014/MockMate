#!/usr/bin/env node
import { execFile } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs, promisify } from 'node:util'
import { currentAblPolicyStatus } from '../backend/src/ablRevisions.js'
import { validateAblSpec } from '../backend/src/abl.js'
import { SCREEN_RATE_REPLAY, MAX_REPLAY_FILE_BYTES, makeReplayReport, readReplayInput, readReplayReport } from '../shared/operationsReplay.js'

const root = fileURLToPath(new URL('..', import.meta.url))
const runArgs = { trace: { type: 'string' }, policy: { type: 'string' }, baseline: { type: 'string' }, out: { type: 'string' } }
const execute = promisify(execFile)

function readJson(file, maxBytes) {
  const info = statSync(file)
  if (!info.isFile() || info.size > maxBytes) throw new Error(`Expected a JSON file up to ${maxBytes} bytes`)
  const text = readFileSync(file, 'utf8')
  if (Buffer.byteLength(text) > maxBytes) throw new Error(`JSON file exceeds ${maxBytes} bytes`)
  return JSON.parse(text)
}

async function sourceRevision() {
  try {
    const git = args => execute('git', args, { cwd: root, timeout: 5000 })
    const [revision, status] = await Promise.all([git(['rev-parse', 'HEAD']), git(['status', '--porcelain'])])
    return { commit: revision.stdout.trim(), worktree: status.stdout ? 'dirty' : 'clean' }
  } catch { return { commit: null, worktree: 'unknown' } }
}

async function replay({ trace, policy, baseline, out }) {
  const input = trace ? readReplayInput(readJson(trace, MAX_REPLAY_FILE_BYTES)) : null
  const prior = baseline ? readReplayReport(readJson(baseline, MAX_REPLAY_FILE_BYTES)).result : null
  const directory = mkdtempSync(resolve(tmpdir(), 'mockmate-operations-replay-'))
  const originalPolicy = process.env.MOCKMATE_ABL_PATH
  try {
    delete process.env.MOCKMATE_ABL_PATH
    if (policy) {
      const snapshot = resolve(directory, 'policy.json')
      writeFileSync(snapshot, JSON.stringify(validateAblSpec(readJson(policy, 128 * 1024))), { mode: 0o600 })
      process.env.MOCKMATE_ABL_PATH = snapshot
    }
    const { revisionDigest: policyDigest } = currentAblPolicyStatus()
    const reportFile = resolve(directory, 'vitest.json')
    const env = Object.fromEntries(['PATH', 'SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP', 'TMPDIR', 'HOME', 'USERPROFILE']
      .filter(key => process.env[key] !== undefined).map(key => [key, process.env[key]]))
    if (policy) env.MOCKMATE_ABL_PATH = process.env.MOCKMATE_ABL_PATH
    let exitCode = 0
    try { await execute(process.execPath, [resolve(root, 'node_modules/vitest/vitest.mjs'), 'run',
      'evals/operationsReplay.test.mjs', '--reporter=json', '--outputFile', reportFile],
    { cwd: root, env, encoding: 'utf8', timeout: 30_000, windowsHide: true })
    } catch (error) {
      if (error.code !== 1) throw new Error('Replay runner did not complete')
      exitCode = error.code
    }
    const reporter = readJson(reportFile, 256 * 1024)
    const assertions = reporter.testResults.flatMap(file => file.assertionResults)
    const assertion = assertions.find(entry => entry.title === SCREEN_RATE_REPLAY.id)
    if (!assertion || (exitCode === 0 ? assertion.status !== 'passed' : assertion.status !== 'failed')) {
      throw new Error('Replay fixture did not run to a recorded result')
    }
    const result = { ...await sourceRevision(), policyDigest, policySource: policy ? 'candidate' : 'bundled', outcome: assertion.status }
    const report = makeReplayReport({ input, result, baseline: prior })
    const json = JSON.stringify(report, null, 2) + '\n'
    if (out) writeFileSync(out, json, { flag: 'wx', mode: 0o600 })
    process.stdout.write(json)
    if (result.outcome !== 'passed') process.exitCode = 1
  } finally {
    if (originalPolicy === undefined) delete process.env.MOCKMATE_ABL_PATH
    else process.env.MOCKMATE_ABL_PATH = originalPolicy
    rmSync(directory, { recursive: true, force: true })
  }
}

try { await replay(parseArgs({ options: runArgs }).values) }
catch (error) { console.error(`Operations replay failed: ${error.message}`); process.exitCode = 1 }
