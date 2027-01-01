import { beforeEach, describe, expect, it, vi } from 'vitest'
import { webcrypto } from 'node:crypto'
import { saveSession } from '../history.js'
import { advance, checkpointRehearsal, createRehearsal, rehearsalReport } from '../../shared/rehearsal/engine.js'
import { getScenario } from '../../shared/rehearsal/scenarios.js'
import { previewSelectedSource, approveSelectedSource, removeApprovedImport } from './connectedSources.js'
import {
  ARCH_PROFESSIONAL_SCHEMA, loadProfessionalState, updateProfessionalProfile,
  addEvidenceQuote, removeEvidence, removeEvidenceForImport, addProfessionalClaim, removeProfessionalClaim, linkEvidenceToClaim,
  recordProfessionalOutcome, canApproveSavedInterviewOutcome, recordApprovedInterviewOutcome, linkOutcomeToClaim, unlinkOutcomeFromClaim, buildProfessionalGraph, buildProfessionalReviewQueue,
} from './archProfessional.js'
const local = new Map(), session = new Map()
const store = map => ({
  getItem: k => map.get(k) ?? null,
  setItem: (k, v) => map.set(k, String(v)),
  removeItem: k => map.delete(k),
  get length() { return map.size }, key: i => [...map.keys()][i] ?? null,
})
const source = {
  provider: 'github', title: 'Engineering notes', sourceId: 'repo/notes',
  text: 'Designed a reliable offline-first application with clear user permissions.',
  accountLabel: 'personal', revision: 'rev-a', selectedByUser: true, kitId: null,
}
beforeEach(() => {
  local.clear(); session.clear(); session.set('mm-active-account-scope', 'user-a')
  vi.stubGlobal('localStorage', store(local))
  vi.stubGlobal('sessionStorage', store(session))
  vi.stubGlobal('crypto', webcrypto)
})
describe('Track B ARCH professional evidence', () => {
  it('saves versioned profiles per account without leaking between logins', () => {
    expect(loadProfessionalState().schemaVersion).toBe(ARCH_PROFESSIONAL_SCHEMA)
    const updated = updateProfessionalProfile({ headline: 'Full-stack engineer', goals: 'Prepare for design interview' })
    expect(updated.profile.headline).toBe('Full-stack engineer')
    session.set('mm-active-account-scope', 'user-b')
    expect(loadProfessionalState().profile.headline).toBe('')
    session.set('mm-active-account-scope', 'user-a')
    expect(loadProfessionalState().profile.goals).toContain('design')
  })

  it('projects a provenance graph with claims, outcomes and unresolved conflicts', async () => {
    const preview = await previewSelectedSource(source)
    const { record } = await approveSelectedSource(preview, source, { approved: true })
    const quote = addEvidenceQuote({ importId: record.id, quote: 'reliable offline-first application' }).state.evidence[0]
    const original = addProfessionalClaim({ key: 'Primary framework', value: 'Angular', evidenceIds: [quote.id] })
    addProfessionalClaim({ key: 'Primary framework', value: 'React' })
    recordProfessionalOutcome({ description: 'Completed a mock system design interview.' })
    const graph = buildProfessionalGraph()
    expect(graph.nodes.find(n => n.id === original.id).label).toContain('Angular')
    expect(graph.edges.some(edge => edge.from === original.id && edge.to === quote.id)).toBe(true)
    expect(graph.conflicts).toHaveLength(1)
    expect(graph.nodes.some(node => node.kind === 'outcome')).toBe(true)
  })

  it('links approved evidence to existing claims and surfaces deterministic review actions', async () => {
    const preview = await previewSelectedSource(source)
    const { record } = await approveSelectedSource(preview, source, { approved: true })
    const quote = addEvidenceQuote({ importId: record.id, quote: 'reliable offline-first application' }).state.evidence[0]
    const claim = addProfessionalClaim({ key: 'Architecture', value: 'Offline-first' })
    expect(buildProfessionalReviewQueue().some(a => a.id === 'claim:' + claim.id)).toBe(true)
    const linked = linkEvidenceToClaim(claim.id, quote.id)
    expect(linked.claims.find(c => c.id === claim.id).evidenceIds).toContain(quote.id)
    expect(buildProfessionalReviewQueue().some(a => a.id === 'claim:' + claim.id)).toBe(false)
    expect(() => linkEvidenceToClaim(claim.id, 'unknown-evidence')).toThrow(/approved evidence/)
    expect(buildProfessionalGraph(loadProfessionalState(), [{ ...record, revision: 'rev-updated' }]).staleEvidence).toBe(1)
    expect(buildProfessionalReviewQueue(loadProfessionalState(), [{ ...record, revision: 'rev-updated' }])
      .some(a => a.type === 'stale_evidence')).toBe(true)
    expect(buildProfessionalReviewQueue(loadProfessionalState(), [{ ...record, revision: 'rev-updated' }])
      .some(a => a.type === 'unverified_claim')).toBe(true)
  })

  it('rechecks a verbatim quote on a newer source revision without breaking its claim links', async () => {
    const original = { ...source, connectedAccountId: 'github:fixture-user' }
    const { record } = await approveSelectedSource(await previewSelectedSource(original), original, { approved: true })
    const quote = 'reliable offline-first application'
    const evidence = addEvidenceQuote({ importId: record.id, quote }).state.evidence[0]
    const claim = addProfessionalClaim({ key: 'Architecture', value: 'Offline-first', evidenceIds: [evidence.id] })
    const revised = { ...original, revision: 'rev-b', text: original.text + '\nIncludes an offline sync plan.' }
    const updated = await approveSelectedSource(await previewSelectedSource(revised), revised, { approved: true })
    expect(updated.record.id).toBe(record.id)
    expect(buildProfessionalGraph().staleEvidence).toBe(1)

    const rechecked = addEvidenceQuote({ importId: record.id, quote })
    expect(rechecked).toMatchObject({ existing: false, rechecked: true })
    expect(rechecked.state.evidence).toEqual([expect.objectContaining({ id: evidence.id, sourceRevision: 'rev-b' })])
    expect(rechecked.state.claims[0]).toMatchObject({ id: claim.id, evidenceIds: [evidence.id] })
    expect(buildProfessionalGraph().staleEvidence).toBe(0)
    expect(buildProfessionalReviewQueue()).toEqual([])
    expect(addEvidenceQuote({ importId: record.id, quote }).existing).toBe(true)

    const removed = { ...revised, revision: 'rev-c', text: 'The source removed the original quotation.' }
    await approveSelectedSource(await previewSelectedSource(removed), removed, { approved: true })
    expect(() => addEvidenceQuote({ importId: record.id, quote })).toThrow(/verbatim/)
    expect(loadProfessionalState().evidence[0].sourceRevision).toBe('rev-b')
    expect(buildProfessionalGraph().staleEvidence).toBe(1)
  })


  it('imports a user-approved saved interview without inventing a score or duplicating its history link', async () => {
    const saved = saveSession({
      report: { overallScore: 84, summary: 'Practice answers improved with clearer structure.' },
      config: { domainLabel: 'Software Engineer', source: 'solo' },
    })
    expect(saved?.id).toBeTruthy()
    const first = await recordApprovedInterviewOutcome(saved.id)
    expect(first.existing).toBe(false)
    expect(first.outcome.result).toBe('Saved evaluation: 84/100')
    expect(first.outcome.sourceSessionId).toBe(saved.id)
    const repeated = await recordApprovedInterviewOutcome(saved.id)
    expect(repeated.existing).toBe(true)
    expect(loadProfessionalState().outcomes).toHaveLength(1)
    const graph = buildProfessionalGraph()
    expect(graph.edges.some(edge => edge.from === first.outcome.id
      && edge.to === 'interview:' + saved.id && edge.relation === 'recorded_from')).toBe(true)
    session.set('mm-active-account-scope', 'user-b')
    await expect(recordApprovedInterviewOutcome(saved.id)).rejects.toThrow(/unavailable/)
    session.set('mm-active-account-scope', 'user-a')
    const unscored = saveSession({ report: { summary: 'Notes only' }, config: { source: 'live' } })
    const imported = await recordApprovedInterviewOutcome(unscored.id)
    expect(imported.outcome.result).toBe('Unscored')
  })

  it('only allows a fully completed, validated design rehearsal to become an ARCH outcome', async () => {
    let rehearsal = createRehearsal('rehearsal_arch_fixture', 'equipment-loans')
    const save = () => saveSession({ runId: rehearsal.id, report: rehearsalReport(rehearsal),
      captureStatus: 'captured', evaluationStatus: rehearsal.phase === 'complete' ? 'scored' : 'pending' })
    save()
    await expect(recordApprovedInterviewOutcome(rehearsal.id)).rejects.toThrow(/complete/i)
    rehearsal = advance(rehearsal, '')
    rehearsal = advance(rehearsal, 'Use a transaction to reserve a unit and enforce the lifecycle.')
    rehearsal = advance(rehearsal, 'Use a transaction for atomic reservation and waitlist promotion.')
    save()
    await expect(recordApprovedInterviewOutcome(rehearsal.id)).rejects.toThrow(/complete/i)
    expect(loadProfessionalState().outcomes).toEqual([])

    const scenario = getScenario(rehearsal.scenarioId, rehearsal.rubricVersion)
    const grades = (rubric, answer) => rubric.map(row => ({ id: row.id, score: 3,
      quote: answer, comment: 'Fixture grade', action: 'Add a concurrency test',
      ...(row.criticalRule ? { criticalViolation: false } : {}) }))
    rehearsal = checkpointRehearsal(rehearsal, grades(scenario.rubric, rehearsal.initial))
    rehearsal = checkpointRehearsal(rehearsal, grades(scenario.rubric, rehearsal.revised))
    save()
    await expect(recordApprovedInterviewOutcome(rehearsal.id)).rejects.toThrow(/complete/i)
    rehearsal = checkpointRehearsal(rehearsal, grades(scenario.changedRubric, rehearsal.revised))
    save()
    const approved = await recordApprovedInterviewOutcome(rehearsal.id)
    expect(approved.outcome.result).toBe('Saved evaluation: 60/100')
    expect(approved.outcome.description).toContain('Original requirements: 60%')
    expect(loadProfessionalState().outcomes).toHaveLength(1)
  })

  it('never approves an unfinished capture or still-pending evaluation', async () => {
    for (const status of [{ captureStatus: 'capturing', evaluationStatus: 'pending' },
      { captureStatus: 'interrupted', evaluationStatus: 'cancelled' },
      { captureStatus: 'captured', evaluationStatus: 'pending' }]) {
      const saved = saveSession({ runId: 'live_pending', report: { summary: 'Incomplete interview' }, ...status })
      await expect(recordApprovedInterviewOutcome(saved.id)).rejects.toThrow(/complete/i)
    }
    expect(loadProfessionalState().outcomes).toEqual([])
  })

  it('filters pending or damaged rehearsal summaries while requiring validated full history at approval', () => {
    const complete = { id: 'rehearsal_fixture', verdict: 'Design rehearsal complete', score: 0,
      captureStatus: 'captured', evaluationStatus: 'scored' }
    expect(canApproveSavedInterviewOutcome(complete, { summary: true })).toBe(true)
    expect(canApproveSavedInterviewOutcome(complete)).toBe(false)
    expect(canApproveSavedInterviewOutcome({ ...complete, score: null }, { summary: true })).toBe(false)
    expect(canApproveSavedInterviewOutcome({ ...complete, verdict: 'Design rehearsal in progress' }, { summary: true })).toBe(false)
    expect(canApproveSavedInterviewOutcome({ ...complete, report: { rehearsal: {} } }, { summary: true })).toBe(false)
    expect(canApproveSavedInterviewOutcome({ id: 'legacy_interview', score: null }, { summary: true })).toBe(true)
  })

  it('refreshes a changed saved evaluation only on renewed approval without duplicating or losing claim links', async () => {
    const config = { source: 'live', domainLabel: 'System design' }
    const saved = saveSession({ runId: 'live_retry_fixture', report: { summary: 'Original notes' }, config,
      captureStatus: 'captured', evaluationStatus: 'failed' })
    const first = (await recordApprovedInterviewOutcome(saved.id)).outcome
    const claim = addProfessionalClaim({ key: 'System design', value: 'Practice exposure' })
    linkOutcomeToClaim(first.id, claim.id)
    saveSession({ runId: saved.id, config, report: { summary: 'Verified saved evaluation', overallScore: 91 },
      captureStatus: 'captured', evaluationStatus: 'scored' })
    expect(loadProfessionalState().outcomes[0].result).toBe('Unscored')
    const refreshed = await recordApprovedInterviewOutcome(saved.id)
    expect(refreshed).toMatchObject({ existing: false, refreshed: true,
      outcome: { id: first.id, sourceSessionId: saved.id, claimIds: [claim.id], result: 'Saved evaluation: 91/100' } })
    expect(refreshed.outcome.description).toContain('Verified saved evaluation')
    expect(loadProfessionalState().outcomes).toHaveLength(1)
    expect((await recordApprovedInterviewOutcome(saved.id)).existing).toBe(true)
  })

  it('removing evidence and claims cascades only dependent local graph links', async () => {
    const preview = await previewSelectedSource(source)
    const { record } = await approveSelectedSource(preview, source, { approved: true })
    const evidenceId = addEvidenceQuote({ importId: record.id, quote: 'reliable offline-first application' }).state.evidence[0].id
    const claim = addProfessionalClaim({ key: 'Offline-first design', value: 'Practice', evidenceIds: [evidenceId] })
    const outcome = recordProfessionalOutcome({ description: 'Practised offline-first application design.', claimIds: [claim.id] })
    const cleared = removeEvidence(evidenceId)
    expect(cleared.claims[0].evidenceIds).toEqual([])
    expect(cleared.claims[0].status).toBe('needs_review')
    expect(buildProfessionalReviewQueue().some(row => row.type === 'unverified_claim')).toBe(true)
    const removed = removeProfessionalClaim(claim.id)
    expect(removed.outcomes[0].claimIds).toEqual([])
    expect(removed.outcomes[0].id).toBe(outcome.id)
    expect(removed.claims).toEqual([])
  })

  it('reviewer links and unlinks a saved outcome without claiming automatic skill verification', () => {
    const claim = addProfessionalClaim({ key: 'System design', value: 'Practice exposure' })
    const outcome = recordProfessionalOutcome({ description: 'Completed a system design practice interview.' })
    expect(buildProfessionalGraph().edges.some(e => e.relation === 'observes')).toBe(false)
    expect(() => linkOutcomeToClaim(outcome.id, 'not-owned')).toThrow(/existing professional claim/)
    const linked = linkOutcomeToClaim(outcome.id, claim.id)
    expect(linked.outcomes.find(x => x.id === outcome.id).claimIds).toContain(claim.id)
    expect(linkOutcomeToClaim(outcome.id, claim.id).outcomes[0].claimIds).toEqual([claim.id])
    expect(buildProfessionalGraph().edges.some(e => e.relation === 'observes' && e.from === outcome.id && e.to === claim.id)).toBe(true)
    expect(loadProfessionalState().claims[0].status).toBe('self_reported')
    const updated = unlinkOutcomeFromClaim(outcome.id, claim.id)
    expect(updated.outcomes[0].claimIds).toEqual([])
    expect(buildProfessionalGraph().edges.some(e => e.relation === 'observes')).toBe(false)
    session.set('mm-active-account-scope', 'user-b')
    expect(() => linkOutcomeToClaim(outcome.id, claim.id)).toThrow(/existing professional claim/)
  })

  it('requires exact evidence in an approved document and supports provenance deletion', async () => {
    const preview = await previewSelectedSource(source)
    const { record } = await approveSelectedSource(preview, source, { approved: true })
    expect(() => addEvidenceQuote({ importId: record.id, quote: 'invented performance metric' }))
      .toThrow(/verbatim/)
    const quote = 'reliable offline-first application'
    const added = addEvidenceQuote({ importId: record.id, quote })
    expect(added.state.evidence).toHaveLength(1)
    expect(added.state.evidence[0]).toMatchObject({ quote, importId: record.id, sourceRevision: 'rev-a' })
    expect(addEvidenceQuote({ importId: record.id, quote }).existing).toBe(true)
    session.set('mm-active-account-scope', 'user-b')
    expect(loadProfessionalState().evidence).toEqual([])
    session.set('mm-active-account-scope', 'user-a')
    expect(removeApprovedImport(record.id)).toBe(true)
    expect(removeEvidenceForImport(record.id).evidence).toEqual([])
  })
})
