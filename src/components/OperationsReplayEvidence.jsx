import React, { useState } from 'react'
import { T } from '../auth/tokens.js'
import { readableTextSize } from '../lib/typography.js'
import { MAX_REPLAY_FILE_BYTES, readReplayReport, replayMatchesTrace } from '../../shared/operationsReplay.js'

const small = { color: T.text3, fontSize: readableTextSize(12), lineHeight: 1.6 }

export function downloadOperationsJson(name, value) {
  const body = typeof value === 'string' ? value : JSON.stringify(value, null, 2) + '\n'
  const url = URL.createObjectURL(new Blob([body], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export default function OperationsReplayEvidence({ input, report, onReport, buttonStyle }) {
  const [error, setError] = useState('')
  async function importResult(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setError('')
    try {
      if (file.size > MAX_REPLAY_FILE_BYTES) throw new Error('Replay result exceeds 16 KiB')
      const next = readReplayReport(JSON.parse(await file.text()))
      if (!replayMatchesTrace(next, input)) throw new Error('Replay result belongs to a different trace')
      onReport(next)
    } catch (err) { setError(err instanceof SyntaxError ? 'Replay result must be valid JSON' : err.message) }
  }
  return <section aria-label="Screenshot rate-limit replay" style={{ ...small, marginTop: 14 }}>
    <h4 style={{ color: T.text1, margin: '0 0 6px' }}>Replay this screenshot rate limit</h4>
    <p style={{ margin: '0 0 8px' }}>Download the trace metadata and run the synthetic fixture from a MockMate checkout. The replay makes no provider calls and uses no account data.</p>
    <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
      <button type="button" style={buttonStyle} onClick={() => downloadOperationsJson('mockmate-screen-replay.json', input)}>Download replay input</button>
      <label>Import replay result <input type="file" accept=".json,application/json" onChange={importResult} style={{ maxWidth: '100%' }} /></label>
    </div>
    <p style={{ overflowWrap: 'anywhere' }}><code>npm run eval:operations -- --trace mockmate-screen-replay.json --out replay-result.json</code></p>
    {error && <p role="alert" style={{ color: '#fca5a5' }}>{error}</p>}
    {report && <div role="status">
      <strong style={{ color: T.text1 }}>Replay {report.result.outcome}</strong> · Fixture v{report.fixture.version} · Policy <code>{report.result.policyDigest}</code>
      <div>Source {report.result.commit?.slice(0, 10) || 'unavailable'} · Worktree {report.result.worktree}</div>
      {report.baseline && <div>Baseline {report.baseline.outcome} · Policy <code>{report.baseline.policyDigest}</code></div>}
      {report.result.outcome === 'passed' && <div>To attach this result to a proposal, replay with <code>--policy proposal.json</code> and review the same revision below.</div>}
    </div>}
  </section>
}
