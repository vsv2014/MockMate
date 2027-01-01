import { useEffect, useRef, useState } from 'react'
import { T } from './auth/tokens'
import { S } from './lib/secondaryUi'
import { workspaceTextSize } from './lib/typography'
import { activeAccountScope } from './lib/accountScope'
import { isManaged } from './lib/aiMode'
import { requestSproutsPilot, sproutsPilotAvailability } from './lib/sproutsJobsClient'
import { normalizeSproutsJobPilotInput } from '../shared/sproutsDataContract.js'

export default function SproutsJobsPilot({ scope }) {
  const [available, setAvailable] = useState(false)
  const [role, setRole] = useState('')
  const [consent, setConsent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [summary, setSummary] = useState(null)
  const [error, setError] = useState('')
  const pending = useRef(null)
  const eligible = () => isManaged() && scope !== 'guest' && scope === activeAccountScope()
  const canShow = available && eligible()
  let valid = false
  try { normalizeSproutsJobPilotInput({ publicRole: role, consent }); valid = true } catch {}

  useEffect(() => {
    const controller = new AbortController()
    void sproutsPilotAvailability(scope, controller.signal).then(value => {
      if (!controller.signal.aborted) setAvailable(value)
    })
    return () => {
      controller.abort()
      pending.current?.abort()
      pending.current = null
    }
  }, [scope])

  function cancel() {
    pending.current?.abort()
    pending.current = null
    setBusy(false)
    setConsent(false)
    setError('Search cancelled. If already sent, provider usage may still be charged.')
  }

  async function search() {
    if (!canShow || !valid || pending.current) return
    const controller = new AbortController()
    pending.current = controller
    setBusy(true); setSummary(null); setError(''); setConsent(false)
    try {
      const result = await requestSproutsPilot({ publicRole: role, consent }, scope, controller.signal)
      if (pending.current === controller && eligible()) setSummary(result)
    } catch {
      if (pending.current === controller && eligible()) setError('Job intelligence unavailable. Do not retry automatically.')
    } finally {
      if (pending.current === controller) { pending.current = null; setBusy(false) }
    }
  }

  return (
    <section style={S.panel} aria-label="SproutsData job intelligence pilot">
      <div style={{ fontSize: workspaceTextSize(14), fontWeight: 600, color: T.text1 }}>Job intelligence pilot</div>
      {!canShow ? (
        <p role="status" style={S.note}>SproutsData pilot unavailable for this account. Ordinary job matching is unchanged.</p>
      ) : (
        <>
          <p style={{ fontSize: workspaceTextSize(12), color: T.text3 }}>
            SproutsData reports aggregate indexed openings only, not live listings or hiring outcomes. No résumé, saved profile, contact or candidate record is sent.
          </p>
          <label htmlFor="sprouts-public-role" style={S.lbl}>Public job title</label>
          <input id="sprouts-public-role" style={S.input} value={role} maxLength={80} disabled={busy}
            onChange={event => { setRole(event.target.value); setConsent(false); setSummary(null); setError('') }} />
          <label style={{ display: 'flex', gap: 6, fontSize: workspaceTextSize(12), color: T.text2 }}>
            <input type="checkbox" checked={consent} disabled={busy} onChange={event => setConsent(event.target.checked)} />
            Send only this public title to SproutsData; this can use approved workspace credits.
          </label>
          <button type="button" style={S.btnSecondary} onClick={search} disabled={!valid || busy}>Check indexed openings</button>
          {busy && <button type="button" onClick={cancel} style={S.btnGhost}>Cancel search</button>}
          {summary && (
            <div role="status" style={S.note}>
              SproutsData: {summary.resultCount} unique indexed openings on the returned page. {summary.hasMore ? 'More records may exist; no further page was requested.' : 'No further page reported.'}
            </div>
          )}
          {error && <p role="alert" style={S.note}>{error}</p>}
        </>
      )}
    </section>
  )
}
