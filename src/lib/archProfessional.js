// ARCH Professional Evidence v1: local, account-scoped, user-curated, provenance-first.
// Never injects evidence automatically into Live; imported text cannot alter interview answers.
import { activeAccountScope, getScopedItem, setScopedItem } from './accountScope.js'
import { listApprovedImports } from './connectedSources.js'
import { getSessionAsync } from '../history.js'
import { validateSession as validateRehearsal, rehearsalReport } from '../../shared/rehearsal/engine.js'

export const ARCH_PROFESSIONAL_KEY = 'mm-arch-professional-v1'
export const ARCH_PROFESSIONAL_SCHEMA = 2
const str = (value, limit) => String(value ?? '').trim().slice(0, limit)
const empty = () => ({
  schemaVersion: ARCH_PROFESSIONAL_SCHEMA,
  profile: { headline: '', targetRoles: '', goals: '' },
  evidence: [], claims: [], outcomes: [], history: [], updatedAt: null,
})
export function normalizeProfessionalState(value) {
  const out = empty()
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out
  out.profile = {
    headline: str(value.profile?.headline, 180),
    targetRoles: str(value.profile?.targetRoles, 300),
    goals: str(value.profile?.goals, 1200),
  }
  if (Array.isArray(value.evidence)) {
    const used = new Set()
    out.evidence = value.evidence.slice(-150).flatMap(raw => {
      const id = str(raw?.id, 110)
      const quote = str(raw?.quote, 900)
      const importId = str(raw?.importId, 110)
      if (!id || !importId || !quote || used.has(id)) return []
      used.add(id)
      return [{
        id, quote, importId, provider: str(raw.provider, 40),
        title: str(raw.title, 180), documentId: str(raw.documentId, 140),
        sourceId: str(raw.sourceId, 512),
        sourceRevision: str(raw.sourceRevision, 120),
        createdAt: str(raw.createdAt, 40),
      }]
    })
  }
  const list = (array, limit = 100) => Array.isArray(array) ? array.slice(-limit) : []
  out.claims = list(value.claims, 120).flatMap(row => {
    if (!row || !row.id || !row.key || !row.value) return []
    return [{
      id: str(row.id, 120), key: str(row.key, 140), value: str(row.value, 400),
      category: str(row.category, 50) || 'skill', status: str(row.status, 40) || 'self_reported',
      evidenceIds: Array.isArray(row.evidenceIds) ? row.evidenceIds.map(id => str(id, 120)).slice(0, 15) : [],
      createdAt: str(row.createdAt, 40), updatedAt: str(row.updatedAt, 40),
    }]
  })
  out.outcomes = list(value.outcomes, 120).flatMap(row => row?.id && row?.description ? [{
    id: str(row.id, 120), description: str(row.description, 900),
    result: str(row.result, 140), eventAt: str(row.eventAt, 40),
    sourceSessionId: str(row.sourceSessionId, 120),
    provenance: str(row.provenance, 50) || 'user_recorded',
    claimIds: Array.isArray(row.claimIds) ? row.claimIds.map(id => str(id, 120)).slice(0, 15) : [],
    createdAt: str(row.createdAt, 40),
  }] : [])
  out.history = list(value.history, 250).flatMap(row => row?.type && row?.at ? [{
    type: str(row.type, 60), id: str(row.id, 120), at: str(row.at, 40),
  }] : [])
  out.updatedAt = str(value.updatedAt, 40) || null
  return out
}
export function loadProfessionalState() {
  try { return normalizeProfessionalState(JSON.parse(getScopedItem(ARCH_PROFESSIONAL_KEY, 'null'))) }
  catch { return empty() }
}
function persist(state) {
  const next = normalizeProfessionalState({ ...state, updatedAt: new Date().toISOString() })
  return setScopedItem(ARCH_PROFESSIONAL_KEY, JSON.stringify(next)) ? next : null
}
export function updateProfessionalProfile(changes = {}) {
  const current = loadProfessionalState()
  return persist({ ...current, profile: { ...current.profile, ...changes } })
}
export function addEvidenceQuote({ importId, quote } = {}) {
  const scope = activeAccountScope()
  const record = listApprovedImports().find(x => x.id === importId)
  if (!record) throw new Error('An approved, existing source is required')
  const q = str(quote, 900)
  if (q.length < 12) throw new Error('Select an exact quote of at least 12 characters')
  const docs = JSON.parse(getScopedItem('mm-docs', '[]'))
  const doc = Array.isArray(docs) && docs.find(row => row?.id === record.documentId
    && (row.kitId || null) === (record.kitId || null) && row.source === 'reviewed-import')
  if (!doc || typeof doc.text !== 'string' || !doc.text.includes(q))
    throw new Error('Quote must appear verbatim in the approved document')
  if (activeAccountScope() !== scope) throw new Error('Account changed while adding evidence')
  const current = loadProfessionalState()
  const provenance = {
    provider: record.provider, title: record.title, documentId: record.documentId,
    sourceId: record.sourceId, sourceRevision: record.revision,
  }
  const prior = current.evidence.find(row => row.importId === importId && row.quote === q)
  if (prior) {
    if ((prior.sourceId && prior.sourceId !== record.sourceId) || (prior.provider && prior.provider !== record.provider)) {
      throw new Error('The original approved source no longer matches this quotation')
    }
    if (Object.entries(provenance).every(([key, value]) => prior[key] === value)) return { state: current, existing: true }
    const state = persist({
      ...current,
      evidence: current.evidence.map(row => row.id === prior.id ? { ...row, ...provenance } : row),
      history: addEvent(current, 'evidence_rechecked', prior.id),
    })
    if (!state) throw new Error('Could not save the rechecked quotation')
    return { state, existing: false, rechecked: true }
  }
  const recordEvidence = {
    id: `ev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`,
    quote: q, importId, ...provenance,
    createdAt: new Date().toISOString(),
  }
  const state = persist({ ...current, evidence: [...current.evidence, recordEvidence] })
  if (!state) throw new Error('Could not save evidence')
  return { state, existing: false }
}
export function removeEvidence(id) {
  const current = loadProfessionalState()
  if (!current.evidence.some(row => row.id === id)) return current
  return persist({
    ...current,
    evidence: current.evidence.filter(item => item.id !== id),
    claims: current.claims.map(claim => {
      const kept = claim.evidenceIds.filter(evidenceId => evidenceId !== id)
      return { ...claim, evidenceIds: kept,
        status: claim.evidenceIds.length && !kept.length ? 'needs_review' : claim.status }
    }),
    history: addEvent(current, 'evidence_removed', id),
  })
}
export function removeEvidenceForImport(importId) {
  const current = loadProfessionalState()
  const removed = new Set(current.evidence.filter(item => item.importId === importId).map(item => item.id))
  return persist({
    ...current, evidence: current.evidence.filter(item => !removed.has(item.id)),
    claims: current.claims.map(claim => {
      const kept = claim.evidenceIds.filter(id => !removed.has(id))
      return { ...claim, evidenceIds: kept,
        status: claim.evidenceIds.length && !kept.length ? 'needs_review' : claim.status }
    }),
    history: [...current.history, { type: 'source_removed', id: importId, at: new Date().toISOString() }],
  })
}

const makeId = prefix => prefix + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 9)
const addEvent = (state, type, id) => [...state.history, { type, id, at: new Date().toISOString() }].slice(-250)
export function addProfessionalClaim({ key, value, category = 'skill', evidenceIds = [] } = {}) {
  const current = loadProfessionalState()
  const normalizedKey = str(key, 140), normalizedValue = str(value, 400)
  if (!normalizedKey || !normalizedValue) throw new Error('Claim name and value are required')
  const permittedIds = new Set(current.evidence.map(row => row.id))
  if (!Array.isArray(evidenceIds) || evidenceIds.some(id => !permittedIds.has(id)))
    throw new Error('Claims can only link to existing evidence')
  const claim = {
    id: makeId('claim'), key: normalizedKey, value: normalizedValue, category: str(category, 50),
    status: evidenceIds.length ? 'evidence_linked' : 'self_reported',
    evidenceIds: [...new Set(evidenceIds)].slice(0, 15),
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  }
  const next = persist({ ...current, claims: [...current.claims, claim],
    history: addEvent(current, 'claim_added', claim.id) })
  if (!next) throw new Error('Unable to save claim')
  return claim
}
// Attach a reviewed quotation after a claim was created, without recreating the
// claim or silently elevating its authority. Only current approved evidence ids.
export function linkEvidenceToClaim(claimId, evidenceId) {
  const current = loadProfessionalState()
  const evidence = current.evidence.find(item => item.id === evidenceId)
  if (!evidence) throw new Error('Select an existing approved evidence quotation')
  const claim = current.claims.find(item => item.id === claimId)
  if (!claim) throw new Error('Claim no longer exists')
  if (claim.evidenceIds.includes(evidenceId)) return current
  const changed = current.claims.map(row => row.id !== claimId ? row : {
    ...row, evidenceIds: [...row.evidenceIds, evidenceId].slice(0, 15),
    status: 'evidence_linked', updatedAt: new Date().toISOString(),
  })
  const next = persist({ ...current, claims: changed, history: addEvent(current, 'evidence_linked', claimId) })
  if (!next) throw new Error('Could not save claim evidence')
  return next
}

export function removeProfessionalClaim(id) {
  const current = loadProfessionalState()
  return persist({
    ...current,
    claims: current.claims.filter(row => row.id !== id),
    outcomes: current.outcomes.map(row => ({ ...row, claimIds: row.claimIds.filter(claimId => claimId !== id) })),
    history: addEvent(current, 'claim_removed', id),
  })
}
export function recordProfessionalOutcome({ description, result = '', eventAt = '', claimIds = [] } = {}) {
  const current = loadProfessionalState()
  const text = str(description, 900)
  if (text.length < 10) throw new Error('Provide an outcome description')
  const permitted = new Set(current.claims.map(row => row.id))
  if (!Array.isArray(claimIds) || claimIds.some(id => !permitted.has(id))) throw new Error('Unknown claim reference')
  const row = {
    id: makeId('outcome'), description: text, result: str(result, 140),
    eventAt: eventAt && Number.isFinite(Date.parse(eventAt)) ? new Date(eventAt).toISOString() : new Date().toISOString(),
    claimIds: [...new Set(claimIds)].slice(0, 15), createdAt: new Date().toISOString(),
  }
  const next = persist({ ...current, outcomes: [...current.outcomes, row],
    history: addEvent(current, 'outcome_added', row.id) })
  if (!next) throw new Error('Unable to save outcome')
  return row
}

const isRehearsalOutcome = row => String(row?.id || '').startsWith('rehearsal_') || !!row?.report?.rehearsal
// SQLite history list rows omit the full report; the validated verdict helps
// filter choices. Approval itself must always reload and validate the full row.
export function canApproveSavedInterviewOutcome(row, { summary = false } = {}) {
  if (!row?.id || (row.captureStatus && row.captureStatus !== 'captured') || row.evaluationStatus === 'pending') return false
  if (!isRehearsalOutcome(row)) return true
  if (summary && !Object.hasOwn(row, 'report'))
    return row.verdict === 'Design rehearsal complete' && Number.isFinite(row.score) && row.score >= 0 && row.score <= 100
  try { return validateRehearsal(row.report?.rehearsal).phase === 'complete' }
  catch { return false }
}
// User-approved link to a REAL local history entry. Never ingest all transcripts,
// silently attach generated hints, or turn a missing score into a fabricated grade.
export async function recordApprovedInterviewOutcome(sessionId) {
  const scope = activeAccountScope()
  const id = str(sessionId, 120)
  if (!id) throw new Error('Select a saved interview first')
  const source = await getSessionAsync(id)
  if (scope !== activeAccountScope()) throw new Error('Account changed during session review')
  if (!source || source.id !== id) throw new Error('Saved interview is unavailable in this account')
  if (!canApproveSavedInterviewOutcome(source)) throw new Error('Complete the interview or design rehearsal before importing its outcome')
  const current = loadProfessionalState()
  const prior = current.outcomes.find(row => row.sourceSessionId === id)
  const label = str(source.label || source.role || 'Interview', 140)
  const assessment = isRehearsalOutcome(source) ? rehearsalReport(source.report.rehearsal) : source.report
  const summary = str(assessment?.summary, 650)
  const descriptor = summary ? label + ': ' + summary : label + ' — completed interview session'
  const rawScore = isRehearsalOutcome(source) ? assessment.overallScore : source.score
  const score = typeof rawScore === 'number' && Number.isFinite(rawScore)
    ? Math.max(0, Math.min(100, rawScore)) : null
  const description = str(descriptor, 900)
  const result = score !== null ? 'Saved evaluation: ' + score + '/100' : 'Unscored'
  if (prior) {
    if (prior.description === description && prior.result === result) return { outcome: prior, existing: true }
    // Reapproval is an explicit user action, never an automatic history sync.
    // Preserve the existing outcome identity, original date and claim links.
    const outcome = { ...prior, description, result }
    const next = persist({ ...current, outcomes: current.outcomes.map(row => row.id === prior.id ? outcome : row),
      history: addEvent(current, 'session_outcome_refreshed', id) })
    if (!next) throw new Error('Could not refresh reviewed interview outcome')
    return { outcome, existing: false, refreshed: true }
  }
  const outcome = {
    id: makeId('outcome'), description, result,
    eventAt: new Date(Number.isFinite(source.ts) ? source.ts : Date.now()).toISOString(),
    claimIds: [], createdAt: new Date().toISOString(),
    sourceSessionId: id, provenance: 'approved_saved_session',
  }
  const next = persist({ ...current, outcomes: [...current.outcomes, outcome],
    history: addEvent(current, 'session_outcome_imported', id) })
  if (!next) throw new Error('Could not save reviewed interview outcome')
  return { outcome, existing: false }
}

// An outcome may support a professional claim, but this is a user-reviewed
// provenance edge, not verification of employment or model-inferred skill.
export function linkOutcomeToClaim(outcomeId, claimId) {
  const current = loadProfessionalState()
  if (!current.claims.some(row => row.id === claimId)) throw new Error('Select an existing professional claim')
  const outcome = current.outcomes.find(row => row.id === outcomeId)
  if (!outcome) throw new Error('Select an existing professional outcome')
  if (outcome.claimIds.includes(claimId)) return current
  const outcomes = current.outcomes.map(row => row.id === outcomeId
    ? { ...row, claimIds: [...row.claimIds, claimId].slice(0, 15) } : row)
  const next = persist({ ...current, outcomes, history: addEvent(current, 'outcome_linked', outcomeId) })
  if (!next) throw new Error('Could not save the outcome link')
  return next
}

export function unlinkOutcomeFromClaim(outcomeId, claimId) {
  const current = loadProfessionalState()
  if (!current.outcomes.some(row => row.id === outcomeId)) throw new Error('Outcome no longer exists')
  const outcomes = current.outcomes.map(row => row.id === outcomeId
    ? { ...row, claimIds: row.claimIds.filter(id => id !== claimId) } : row)
  const next = persist({ ...current, outcomes, history: addEvent(current, 'outcome_unlinked', outcomeId) })
  if (!next) throw new Error('Could not remove the outcome link')
  return next
}

export function removeProfessionalOutcome(id) {
  const current = loadProfessionalState()
  return persist({ ...current, outcomes: current.outcomes.filter(row => row.id !== id),
    history: addEvent(current, 'outcome_removed', id) })
}

// Read-only projection: never infer candidate capabilities or resolve contradictions
// from an LLM. Conflicting self-reported facts appear as explicit conflicts.
export function buildProfessionalGraph(state = loadProfessionalState(), imports = listApprovedImports()) {
  const nodes = [{ id: 'professional', kind: 'professional', label: state.profile.headline || 'Professional profile' }]
  const edges = []
  const importMap = new Map(imports.map(row => [row.id, row]))
  for (const item of imports) {
    nodes.push({ id: 'src:' + item.id, kind: 'source', label: item.title, provider: item.provider,
      revision: item.revision, connectedAccountId: item.connectedAccountId })
  }
  const docs = (() => { try { return JSON.parse(getScopedItem('mm-docs', '[]')) } catch { return [] } })()
  for (const item of state.evidence) {
    const src = importMap.get(item.importId)
    const doc = Array.isArray(docs) && docs.find(row => row?.id === item.documentId)
    const stale = !src || !doc || src.documentId !== item.documentId || doc.source !== 'reviewed-import'
      || (doc.kitId || null) !== (src.kitId || null) || !String(doc.text || '').includes(item.quote)
      || item.sourceRevision !== String(src.revision || '')
    nodes.push({ id: item.id, kind: 'evidence', label: item.quote, stale, sourceId: item.sourceId,
      revision: item.sourceRevision })
    if (src) edges.push({ from: item.id, to: 'src:' + item.importId, relation: 'quoted_from' })
  }
  for (const claim of state.claims) {
    nodes.push({ id: claim.id, kind: 'claim', label: claim.key + ': ' + claim.value,
      status: claim.status, category: claim.category })
    edges.push({ from: 'professional', to: claim.id, relation: 'claims' })
    for (const id of claim.evidenceIds) if (state.evidence.some(ev => ev.id === id))
      edges.push({ from: claim.id, to: id, relation: 'supported_by', provenance: 'user_linked' })
  }
  const goals = state.profile.targetRoles.split(/[,\n;]/).map(s => s.trim()).filter(Boolean).slice(0, 20)
  for (let i = 0; i < goals.length; i++) {
    const id = 'goal:' + i
    nodes.push({ id, kind: 'goal', label: goals[i] })
    edges.push({ from: 'professional', to: id, relation: 'targets' })
  }
  for (const outcome of state.outcomes) {
    nodes.push({ id: outcome.id, kind: 'outcome', label: outcome.description, result: outcome.result,
      eventAt: outcome.eventAt, provenance: outcome.provenance || 'user_recorded' })
    edges.push({ from: 'professional', to: outcome.id, relation: 'recorded' })
    if (outcome.sourceSessionId) {
      const sessionNode = 'interview:' + outcome.sourceSessionId
      if (!nodes.some(n => n.id === sessionNode)) nodes.push({ id: sessionNode, kind: 'interview_session',
        label: 'Reviewed interview record', provenance: 'local_saved_history' })
      edges.push({ from: outcome.id, to: sessionNode, relation: 'recorded_from' })
    }
    for (const id of outcome.claimIds) if (state.claims.some(claim => claim.id === id))
      edges.push({ from: outcome.id, to: id, relation: 'observes' })
  }
  const conflicts = []
  const byKey = new Map()
  for (const claim of state.claims) {
    const key = claim.category.toLowerCase() + ':' + claim.key.toLowerCase()
    const prior = byKey.get(key) || []
    for (const earlier of prior) {
      if (earlier.value.toLowerCase() !== claim.value.toLowerCase()) {
        conflicts.push({ a: earlier.id, b: claim.id, key: claim.key })
        edges.push({ from: earlier.id, to: claim.id, relation: 'conflicts_with' })
      }
    }
    byKey.set(key, [...prior, claim])
  }
  return { schemaVersion: 2, nodes, edges, conflicts,
    staleEvidence: nodes.filter(row => row.kind === 'evidence' && row.stale).length,
    updatedAt: state.updatedAt }
}

// A deterministic action queue, not an LLM's invented skills or claims.
// Never change the professional state without an explicit user action.
export function buildProfessionalReviewQueue(state = loadProfessionalState(), imports = listApprovedImports()) {
  const graph = buildProfessionalGraph(state, imports)
  const stale = new Set(graph.nodes.filter(n => n.kind === 'evidence' && n.stale).map(n => n.id))
  const queue = []
  for (const evidence of state.evidence) if (stale.has(evidence.id)) {
    queue.push({ id: 'stale:' + evidence.id, type: 'stale_evidence', severity: 'warning',
      title: 'Recheck source quotation', detail: evidence.title || evidence.importId,
      action: 'Recheck this quote against the approved revision. Replace it manually if the text changed.' })
  }
  const conflictClaims = new Set(graph.conflicts.flatMap(c => [c.a, c.b]))
  for (const claim of state.claims) {
    if (conflictClaims.has(claim.id)) continue
    const currentQuotes = claim.evidenceIds.filter(id => !stale.has(id) && state.evidence.some(ev => ev.id === id))
    if (!currentQuotes.length) queue.push({ id: 'claim:' + claim.id, type: 'unverified_claim', severity: 'notice',
      title: 'Claim needs supporting evidence', detail: claim.key + ': ' + claim.value,
      action: 'Attach a verbatim quote from an approved source, or keep this explicitly self-reported.' })
  }
  for (const conflict of graph.conflicts) queue.push({ id: 'conflict:' + conflict.a + ':' + conflict.b,
    type: 'conflicting_claims', severity: 'warning', title: 'Review contradictory claims', detail: conflict.key,
    action: 'Compare the claims and supporting source quotations; choose what to retain manually.' })
  return queue.slice(0, 200)
}

// Deterministic ARCH evidence evaluation: no model inference, no external calls.
// A current quotation link records the user's association. It does not establish
// that the quote proves the claim.
export function evaluateProfessionalEvidence(state = loadProfessionalState(), imports = listApprovedImports()) {
  const graph = buildProfessionalGraph(state, imports)
  const staleIds = new Set(graph.nodes.filter(node => node.kind === 'evidence' && node.stale).map(node => node.id))
  const evidenceIds = new Set((state.evidence || []).map(item => item.id))
  const claims = state.claims || []
  const supported = claims.filter(claim => (claim.evidenceIds || []).some(id => evidenceIds.has(id) && !staleIds.has(id)))
  const conflicting = new Set((graph.conflicts || []).flatMap(pair => [pair.a, pair.b]))
  return Object.freeze({
    schemaVersion: 1,
    sources: imports.length,
    claims: claims.length,
    supportedClaims: supported.length,
    unsupportedClaims: claims.length - supported.length,
    conflictingClaims: conflicting.size,
    staleEvidence: staleIds.size,
    outcomes: (state.outcomes || []).length,
    // A complete review requires all claims to have current supporting evidence
    // and no unresolved contradictory claims; an empty profile is not complete.
    reviewReady: claims.length > 0 && supported.length === claims.length && conflicting.size === 0,
  })
}
