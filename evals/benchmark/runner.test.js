/**
 * Runner safety: the benchmark must never spend money unless the developer
 * explicitly opts in, and the request cap must be enforced.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const RUNNER = path.join(HERE, 'run.mjs')

const run = (args, env = {}) => spawnSync(process.execPath, [RUNNER, ...args], {
  encoding: 'utf8',
  env: { ...process.env, ...env },
})

describe('benchmark runner spend gates', () => {
  const saved = {}
  beforeEach(() => {
    saved.live = process.env.MOCKMATE_RUN_BENCHMARK_LIVE
    saved.cap = process.env.MOCKMATE_BENCHMARK_MAX_REQUESTS
    delete process.env.MOCKMATE_RUN_BENCHMARK_LIVE
    delete process.env.MOCKMATE_BENCHMARK_MAX_REQUESTS
  })
  afterEach(() => {
    if (saved.live === undefined) delete process.env.MOCKMATE_RUN_BENCHMARK_LIVE
    else process.env.MOCKMATE_RUN_BENCHMARK_LIVE = saved.live
    if (saved.cap === undefined) delete process.env.MOCKMATE_BENCHMARK_MAX_REQUESTS
    else process.env.MOCKMATE_BENCHMARK_MAX_REQUESTS = saved.cap
  })

  it('defaults to a dry run that makes no provider calls', () => {
    const r = run(['--dry-run', '--set', 'held-out'])
    expect(r.status).toBe(0)
    expect(r.stdout).toMatch(/no provider calls/i)
    expect(r.stdout).toMatch(/scenarios: \d+/)
    expect(r.stdout).not.toMatch(/Requesting/i)
  })

  it('refuses to run live without the explicit opt-in flag', () => {
    const r = run(['--live', '--provider', 'groq'], { MOCKMATE_BENCHMARK_MAX_REQUESTS: '5' })
    expect(r.status).toBe(3)
    expect(r.stderr).toMatch(/MOCKMATE_RUN_BENCHMARK_LIVE/)
    expect(r.stderr).toMatch(/No requests were sent/)
  })

  it('refuses to run live without a request cap', () => {
    const r = run(['--live', '--provider', 'groq'], { MOCKMATE_RUN_BENCHMARK_LIVE: '1' })
    expect(r.status).toBe(3)
    expect(r.stderr).toMatch(/MOCKMATE_BENCHMARK_MAX_REQUESTS/)
    expect(r.stderr).toMatch(/No requests were sent/)
  })

  it('refuses to run live without a provider', () => {
    const r = run(['--live'], {
      MOCKMATE_RUN_BENCHMARK_LIVE: '1',
      MOCKMATE_BENCHMARK_MAX_REQUESTS: '5',
    })
    expect(r.status).toBe(3)
    expect(r.stderr).toMatch(/--provider/)
    expect(r.stderr).toMatch(/No requests were sent/)
  })

  it('rejects an unknown scenario set', () => {
    const r = run(['--dry-run', '--set', 'nope'])
    expect(r.status).toBe(2)
    expect(r.stderr).toMatch(/Unknown set/)
  })

  it('prints free-tier provider hints', () => {
    const r = run(['--help'])
    expect(r.stdout).toMatch(/groq/)
    expect(r.stdout).toMatch(/Free-tier providers/)
  })
})
