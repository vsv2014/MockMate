import { useEffect, useRef, useState } from 'react'
import { T } from './auth/tokens'
import { workspaceTextSize } from './lib/typography'
import { activeAccountScope } from './lib/accountScope'
import { isManaged } from './lib/aiMode'
import { loadRehearsalsAsync } from './history'
import { SCENARIOS } from '../shared/rehearsal/scenarios.js'
import { downloadTextFile } from './lib/clipboard'
import {
  acceptCohort, cohortReport, createCohort, eraseMyInstitutionalData,
  exportMyInstitutionalData, institutionalTenants, inviteLearner,
  listCohorts, recordCompletion, submitPractice, withdrawCohort,
} from './lib/institutionalClient'

const card = { background: 'rgba(255,255,255,0.04)', border: `1px solid ${T.borderStrong}`, borderRadius: 10, padding: '14px', fontFamily: T.font, marginTop: 12 }
const btn = { padding: '8px 12px', borderRadius: 8, border: `1px solid ${T.borderStrong}`, background: 'transparent', color: T.text1, fontSize: workspaceTextSize(12), fontWeight: 600, cursor: 'pointer', fontFamily: T.font }
const inp = { width: '100%', boxSizing: 'border-box', padding: '9px 11px', background: T.surface2, border: `1px solid ${T.border}`, borderRadius: 8, color: T.text1, fontSize: workspaceTextSize(13), fontFamily: T.font }
const note = { fontSize: workspaceTextSize(12), color: T.text3, lineHeight: 1.5 }
const lbl = { display: 'block', fontSize: workspaceTextSize(12), color: T.text3, margin: '10px 0 4px' }

/**
 * Institutional cohort panel (hosted account). Roles come only from the
 * server-verified JWT + operator bootstrap; learners opt in explicitly
 * before any score can join an aggregate report. Completed rehearsals are
 * submitted to the server, which re-validates them before storing.
 */
export default function InstitutionalPilotPanel() {
  const scope = useRef(activeAccountScope()).current
  const [available, setAvailable] = useState(false)
  const [tenants, setTenants] = useState([])
  const [tenantId, setTenantId] = useState('')
  const [cohorts, setCohorts] = useState([])
  const [report, setReport] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [newCohortId, setNewCohortId] = useState('')
  const [scenarioId, setScenarioId] = useState(SCENARIOS[0]?.id || '')
  const [instructorId, setInstructorId] = useState('')
  const [learnerId, setLearnerId] = useState('')
  const pending = useRef(null)
  const eligible = () => isManaged() && scope !== 'guest' && scope === activeAccountScope()

  async function loadTenants(signal) {
    const result = await institutionalTenants(scope, signal)
    setAvailable(result.available)
    setTenants(result.tenants)
    if (result.tenants[0]) setTenantId(current => current || result.tenants[0])
    return result
  }

  useEffect(() => {
    const controller = new AbortController()
    void loadTenants(controller.signal).catch(() => {})
    return () => { controller.abort(); pending.current?.abort() }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope])

  async function refreshCohorts(forTenant = tenantId) {
    if (!forTenant) return
    const result = await listCohorts(scope, forTenant)
    setCohorts(result.cohorts || [])
  }

  useEffect(() => {
    if (!tenantId || !available) return undefined
    const controller = new AbortController()
    void listCohorts(scope, tenantId, controller.signal)
      .then(result => { if (!controller.signal.aborted) setCohorts(result.cohorts || []) })
      .catch(() => {})
    return () => controller.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenantId, available])

  async function run(action, successMessage) {
    if (!eligible() || pending.current) return
    const controller = new AbortController()
    pending.current = controller
    setBusy(true); setError(''); setMessage('')
    try {
      await action(controller.signal)
      if (pending.current === controller && eligible()) {
        setMessage(successMessage)
        if (tenantId) await refreshCohorts().catch(() => {})
      }
    } catch {
      if (pending.current === controller && eligible()) setError('Institutional request failed. Nothing was changed for other accounts.')
    } finally {
      if (pending.current === controller) { pending.current = null; setBusy(false) }
    }
  }

  async function submitLatestCompletion(cohort, signal) {
    const page = await loadRehearsalsAsync(0)
    const rows = (page?.sessions || []).filter(row => {
      const record = row.rehearsal
      return record?.phase === 'complete' && record.scenarioId === cohort.scenarioId
        && record.rubricVersion === cohort.rubricVersion
    })
    if (!rows.length) throw new Error('No completed rehearsal for this cohort scenario on this device yet.')
    const record = rows[0].rehearsal
    await submitPractice(scope, record, signal)
    await recordCompletion(scope, tenantId, cohort.id, record.id, signal)
  }

  return (
    <section style={card} aria-label="Institutional cohort pilot">
      <div style={{ fontSize: workspaceTextSize(13), fontWeight: 700, color: T.text1 }}>Institutional cohort pilot</div>
      {!available || !eligible() ? (
        <p role="status" style={note}>No institutional cohort is configured for this account. Individual practice is unchanged.</p>
      ) : (
        <>
          <p style={note}>
            Cohort scores are aggregate-only and suppressed below 5 completions. Only rehearsals you explicitly
            submit — validated again on the server — can count, and only after you accept sharing.
          </p>
          <label htmlFor="inst-tenant" style={lbl}>Tenant</label>
          <select id="inst-tenant" style={inp} value={tenantId} disabled={busy}
            onChange={event => { setTenantId(event.target.value); setReport(null) }}>
            {tenants.map(id => <option key={id} value={id}>{id}</option>)}
          </select>

          <label htmlFor="inst-new-cohort" style={lbl}>New cohort ID (admins)</label>
          <input id="inst-new-cohort" style={inp} value={newCohortId} disabled={busy}
            onChange={event => setNewCohortId(event.target.value)} placeholder="cohort-2027" />
          <label htmlFor="inst-scenario" style={lbl}>Scenario</label>
          <select id="inst-scenario" style={inp} value={scenarioId} disabled={busy}
            onChange={event => setScenarioId(event.target.value)}>
            {SCENARIOS.map(scenario => (
              <option key={scenario.id} value={scenario.id}>{scenario.title || scenario.id}</option>
            ))}
          </select>
          <label htmlFor="inst-instructor" style={lbl}>Instructor account ID</label>
          <input id="inst-instructor" style={inp} value={instructorId} disabled={busy}
            onChange={event => setInstructorId(event.target.value)} />
          <button type="button" style={{ ...btn, marginTop: 8 }} disabled={!newCohortId.trim() || !instructorId.trim() || !scenarioId || busy}
            onClick={() => run(signal => createCohort(scope, tenantId, {
              id: newCohortId.trim(), instructorId: instructorId.trim(), scenarioId,
              rubricVersion: SCENARIOS.find(row => row.id === scenarioId)?.rubricVersion,
            }, signal), 'Cohort created.')}>
            Create cohort
          </button>

          {cohorts.length > 0 && (
            <div style={{ marginTop: 12 }}>
              <label htmlFor="inst-learner" style={lbl}>Invite learner account ID (admins)</label>
              <input id="inst-learner" style={inp} value={learnerId} disabled={busy}
                onChange={event => setLearnerId(event.target.value)} />
              {cohorts.map(cohort => (
                <div key={cohort.id} style={{ borderTop: `1px solid ${T.border}`, padding: '10px 0' }}>
                  <div style={{ fontSize: workspaceTextSize(13), color: T.text1, fontWeight: 600 }}>
                    {cohort.id} <span style={{ color: T.text3, fontWeight: 400 }}>· {cohort.scenarioId} · you are {cohort.role}{cohort.enrollmentStatus ? ` (${cohort.enrollmentStatus})` : ''}</span>
                  </div>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
                    {cohort.role === 'admin' && (
                      <button type="button" style={btn} disabled={!learnerId.trim() || busy}
                        onClick={() => run(signal => inviteLearner(scope, tenantId, cohort.id, learnerId.trim(), signal), 'Learner invited.')}>
                        Invite learner
                      </button>
                    )}
                    {cohort.role === 'learner' && cohort.enrollmentStatus !== 'accepted' && (
                      <button type="button" style={btn} disabled={busy}
                        onClick={() => run(signal => acceptCohort(scope, tenantId, cohort.id, signal), 'Sharing accepted for aggregate reporting.')}>
                        Accept aggregate sharing
                      </button>
                    )}
                    {cohort.role === 'learner' && cohort.enrollmentStatus === 'accepted' && (
                      <button type="button" style={btn} disabled={busy}
                        onClick={() => run(signal => submitLatestCompletion(cohort, signal), 'Completed rehearsal submitted and recorded.')}>
                        Submit my completed rehearsal
                      </button>
                    )}
                    {(cohort.role === 'admin' || cohort.role === 'instructor') && (
                      <button type="button" style={btn} disabled={busy}
                        onClick={() => run(async signal => {
                          setReport(await cohortReport(scope, tenantId, cohort.id, signal))
                        }, 'Report loaded.')}>
                        View aggregate report
                      </button>
                    )}
                    {cohort.role === 'learner' && (
                      <button type="button" style={btn} disabled={busy}
                        onClick={() => run(signal => withdrawCohort(scope, tenantId, cohort.id, signal), 'Withdrawn. Your scores no longer count in reports.')}>
                        Withdraw
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          {report && (
            <p role="status" style={note}>
              {report.suppressed
                ? `Report suppressed: fewer than ${report.minimumCompletions} completions.`
                : `Aggregate over ${report.completedLearners} completions: before ${report.meanBeforeScore}, after ${report.meanAfterScore}, changed ${report.meanChangedScore}.`}
            </p>
          )}
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 10 }}>
            <button type="button" style={btn} disabled={busy} onClick={() => run(async signal => {
              const data = await exportMyInstitutionalData(scope, signal)
              downloadTextFile('mockmate-institutional-export.json', JSON.stringify(data, null, 2), 'application/json')
            }, 'Your institutional data export was downloaded.')}>Export my data</button>
            <button type="button" style={btn} disabled={busy} onClick={() => run(async signal => {
              await eraseMyInstitutionalData(scope, signal)
              setCohorts([])
            }, 'Your institutional enrollments were erased.')}>Erase my institutional data</button>
          </div>
        </>
      )}
      {message && <p role="status" style={note}>{message}</p>}
      {error && <p role="alert" style={{ ...note, color: '#fca5a5' }}>{error}</p>}
    </section>
  )
}
