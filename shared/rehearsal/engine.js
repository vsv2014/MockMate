import { CONTRACT_VERSION, getScenario, SCENARIOS } from './scenarios.js'
export const MAX_ANSWER = 12000
export const PHASES = Object.freeze(['clarify','initial','revised','evaluate','complete'])
const GRADING_VERSION = 1
const invalid = (message, status=400) => Object.assign(new Error(message), {status})
const text = (v, max=MAX_ANSWER, allowEmpty=false) => {
  if (typeof v !== 'string' || v.length > max || (!allowEmpty && !v.trim())) throw invalid('Invalid rehearsal answer.')
  return v
}
export function createRehearsal(id, scenarioId, rubricVersion) {
  const s = getScenario(scenarioId,rubricVersion)
  if (!s || typeof id !== 'string' || !/^rehearsal_[a-zA-Z0-9_-]{1,100}$/.test(id)) throw invalid('Unknown rehearsal session or scenario.')
  return { contractVersion:CONTRACT_VERSION,id,scenarioId,scenarioVersion:s.version,rubricVersion:s.rubricVersion,changeId:s.change.id,phase:'clarify',revision:0,clarifications:'',clarificationResponse:[],draft:'',initial:'',revised:'',comparison:null }
}
export function validateSession(record, { ready=false }={}) {
  if (!record || record.contractVersion !== CONTRACT_VERSION) throw invalid('Unsupported rehearsal contract version.')
  const base=createRehearsal(record.id,record.scenarioId,record.rubricVersion)
  if (record.scenarioVersion!==base.scenarioVersion || record.rubricVersion!==base.rubricVersion || record.changeId!==base.changeId || !PHASES.includes(record.phase) || !Number.isSafeInteger(record.revision) || record.revision<0) throw invalid('Unsupported rehearsal version or state.')
  text(record.clarifications,MAX_ANSWER,true); text(record.initial,MAX_ANSWER,true); text(record.revised,MAX_ANSWER,true)
  const draft=text(record.draft??'',MAX_ANSWER,true)
  const clarificationResponse=record.clarificationResponse??[]
  if (!Array.isArray(clarificationResponse) || clarificationResponse.some(f=>!getScenario(record.scenarioId).clarification.some(c=>c.answer===f))) throw invalid('Invalid clarification facts.')
  const index=PHASES.indexOf(record.phase)
  if ((index<2 && record.initial) || (index<3 && record.revised) || (index>=2 && !record.initial.trim()) || (index>=3 && !record.revised.trim()) || (ready && record.phase!=='evaluate')) throw invalid('Invalid rehearsal phase.')
  if (record.phase==='complete' && !record.comparison) throw invalid('Missing comparison.')
  if (record.phase!=='complete' && record.comparison!=null) throw invalid('Unexpected comparison.')
  const normalized = {...base,phase:record.phase,revision:record.revision,clarifications:record.clarifications,clarificationResponse,draft,initial:record.initial,revised:record.revised,comparison:null}
  if(record.grading!=null) normalized.grading=validateGrading(normalized,record.grading)
  if (record.phase === 'complete') {
    const grounded = validateComparison({...normalized, phase:'evaluate'}, record.comparison)
    // Verify derived fields, offsets, phase, deltas, gaps and next exercise.
    if (!sameJson(record.comparison, grounded)) throw invalid('Corrupt rehearsal comparison.')
    normalized.comparison = grounded
  }
  return normalized
}
export function saveDraft(record, input) {
  const r=validateSession(record)
  if (!['clarify','initial','revised'].includes(r.phase)) throw invalid('Rehearsal already submitted.')
  return {...r,draft:text(input,MAX_ANSWER,true),revision:r.revision+1}
}
export function advance(record, input) {
  const r=validateSession(record)
  if (r.phase==='clarify') return {...r,clarifications:text(input,MAX_ANSWER,true),draft:'',phase:'initial',revision:r.revision+1}
  if (r.phase==='initial') return {...r,initial:text(input),draft:'',phase:'revised',revision:r.revision+1}
  if (r.phase==='revised') return {...r,revised:text(input),draft:'',phase:'evaluate',revision:r.revision+1}
  throw invalid('Rehearsal already submitted.')
}
export function retryRehearsal(record, newId) {
  const r=validateSession(record)
  if (r.phase!=='complete') throw invalid('Complete the current rehearsal first.')
  const retry={...createRehearsal(newId,r.scenarioId,r.rubricVersion),phase:'revised',initial:r.initial,clarifications:r.clarifications,clarificationResponse:r.clarificationResponse,revision:2}
  // The candidate-facing initial requirements and the submitted initial answer
  // have not changed. Carry the validated baseline, never the old revised grades.
  retry.grading={version:GRADING_VERSION,initialContext:gradingContextKey(retry),before:r.comparison.original.map(x=>x.before)}
  return validateSession(retry)
}
export function transcriptFor(record) {
  const r=validateSession(record),s=getScenario(r.scenarioId,r.rubricVersion)
  const turns=[{role:'interviewer',text:s.prompt+'\n'+s.requirements.map(x=>x.text).join('\n')}]
  if(r.clarifications) turns.push({role:'candidate',text:r.clarifications})
  if(r.phase!=='clarify') turns.push({role:'interviewer',text:'Initial design. '+(r.clarificationResponse.join(' ')||'No additional facts supplied.')})
  if(r.initial) turns.push({role:'candidate',text:r.initial})
  if(r.revised) turns.push({role:'interviewer',text:s.change.text},{role:'candidate',text:r.revised})
  return turns
}
// Exact contiguous evidence is necessary, not sufficient, for a semantically correct grade.
// Reject malformed outputs rather than silently treating unsupported model claims as candidate failures.
export function groundRows(raw, rubric, answer, phase) {
  if (!Array.isArray(raw) || raw.length!==rubric.length) throw invalid('Incomplete rehearsal scorecard.',502)
  return rubric.map(c=>{
    const matches=raw.filter(x=>x?.id===c.id),row=matches[0]
    if(matches.length!==1 || !Number.isInteger(row.score)||row.score<0||row.score>5||typeof row.comment!=='string'||!row.comment.trim()||row.comment.length>600||typeof row.action!=='string'||row.action.length>400||(row.score<5&&!row.action.trim())) throw invalid('Invalid rehearsal scorecard row.',502)
    const quote=row.quote
    if(typeof quote!=='string'||quote.length>240 || (row.score>0&&!quote.trim()) || (quote && !quote.trim())) throw invalid('Missing rehearsal evidence.',502)
    const start=quote?answer.indexOf(quote):-1
    if(quote && start<0) throw invalid('Rehearsal evidence was not present in the answer.',502)
    if(c.criticalRule && typeof row.criticalViolation!=='boolean') throw invalid('Missing critical correctness assessment.',502)
    if(c.criticalRule && row.criticalViolation && (!quote||!row.action.trim())) throw invalid('Critical violation requires exact evidence and corrective action.',502)
    const criticalViolation=c.criticalRule&&row.criticalViolation===true
    return {id:c.id,name:c.name,score:criticalViolation?Math.min(1,row.score):row.score,comment:row.comment.trim(),action:row.action.trim(),evidence:quote?{phase,quote,start,end:start+quote.length}:null,...(c.criticalRule?{criticalViolation}:{})}
  })
}
// The key detects incompatible/stale local checkpoints without duplicating a full
// answer in every request. It is a content-compatibility check, not an auth or
// metering credential. Every row is independently grounded against the answer.
function gradingContextKey(r, revised=false) {
  const input=JSON.stringify([GRADING_VERSION,r.contractVersion,r.scenarioId,r.scenarioVersion,r.rubricVersion,r.changeId,r.clarificationResponse,r.initial,...(revised?[r.revised]:[])])
  let a=2166136261,b=2246822519
  for(let i=0;i<input.length;i++){
    const c=input.charCodeAt(i)
    a=Math.imul(a^c,16777619)>>>0
    b=Math.imul(b^(c+i),3266489917)>>>0
  }
  return input.length+':'+a.toString(36)+':'+b.toString(36)
}
function unpack(rows) {
  if(!Array.isArray(rows))throw invalid('Malformed rehearsal scorecard.')
  return rows.map(x=>{
    if(!x||typeof x!=='object') throw invalid('Malformed rehearsal scorecard.')
    return {id:x.id,score:x.score,comment:x.comment,action:x.action,quote:x.evidence?.quote??'',criticalViolation:x.criticalViolation}
  })
}
function validateGrading(r,grading) {
  if(!['revised','evaluate'].includes(r.phase)||grading?.version!==GRADING_VERSION||grading.initialContext!==gradingContextKey(r))throw invalid('Incompatible rehearsal grading checkpoint.')
  const s=getScenario(r.scenarioId,r.rubricVersion)
  const before=groundRows(unpack(grading.before),s.rubric,r.initial,'initial')
  const normalized={version:GRADING_VERSION,initialContext:gradingContextKey(r),before}
  if(grading.after!==undefined){
    if(r.phase!=='evaluate'||grading.revisedContext!==gradingContextKey(r,true))throw invalid('Incompatible revised grading checkpoint.')
    normalized.revisedContext=gradingContextKey(r,true)
    normalized.after=groundRows(unpack(grading.after),s.rubric,r.revised,'revised')
  }
  if(!sameJson(grading,normalized))throw invalid('Corrupt rehearsal grading checkpoint.')
  return normalized
}
export function nextRehearsalGrade(record) {
  const r=validateSession(record,{ready:true})
  return !r.grading?'before':!r.grading.after?'after':'changed'
}
// Commit exactly one newly validated grade, or produce the complete comparison
// when the last grade arrives. Validation happens before advancing the revision.
export function checkpointRehearsal(record, rows) {
  const r=validateSession(record,{ready:true}),s=getScenario(r.scenarioId,r.rubricVersion)
  const stage=nextRehearsalGrade(r)
  if(stage==='before')return validateSession({...r,revision:r.revision+1,grading:{version:GRADING_VERSION,initialContext:gradingContextKey(r),before:groundRows(rows,s.rubric,r.initial,'initial')}})
  if(stage==='after')return validateSession({...r,revision:r.revision+1,grading:{...r.grading,revisedContext:gradingContextKey(r,true),after:groundRows(rows,s.rubric,r.revised,'revised')}})
  return completeRehearsal(r,compareRehearsal(r,{before:unpack(r.grading.before),after:unpack(r.grading.after),changed:rows}))
}
// Neither later grades nor a stale response may replace an already committed
// score. A legacy full evaluation response remains usable if its input and any
// previously committed grades match exactly.
export function acceptRehearsalStep(previous,incoming) {
  const r=validateSession(previous,{ready:true}),next=validateSession(incoming)
  const {revision,phase,grading,comparison,...input}=r
  const {revision:nextRevision,phase:nextPhase,grading:nextGrading,comparison:nextComparison,...nextInput}=next
  if(!sameJson(input,nextInput)||nextRevision!==revision+1||!['evaluate','complete'].includes(nextPhase))throw invalid('Unexpected rehearsal grading response.')
  if(nextPhase==='complete'){
    assertPriorGrades(r,nextComparison.original.map(x=>x.before),nextComparison.original.map(x=>x.after))
    return next
  }
  const stage=nextRehearsalGrade(r)
  if(stage==='changed'||!nextGrading||((stage==='before')!==!nextGrading.after))throw invalid('Unexpected rehearsal grading stage.')
  assertPriorGrades(r,nextGrading.before,nextGrading.after)
  return next
}
function assertPriorGrades(r,before,after) {
  if((r.grading?.before&&!sameJson(r.grading.before,before))||(r.grading?.after&&!sameJson(r.grading.after,after)))throw invalid('Rehearsal grading checkpoint changed.')
}
export function compareRehearsal(record, grades) {
  const r=validateSession(record,{ready:true}),s=getScenario(r.scenarioId,r.rubricVersion)
  const before=groundRows(grades?.before,s.rubric,r.initial,'initial')
  const after=groundRows(grades?.after,s.rubric,r.revised,'revised')
  const changed=groundRows(grades?.changed,s.changedRubric,r.revised,'revised')
  assertPriorGrades(r,before,after)
  const original=before.map((b,i)=>({id:b.id,name:b.name,before:b,after:after[i],delta:after[i].score-b.score,status:after[i].score>b.score?'improved':after[i].score<b.score?'regressed':'unchanged'}))
  const remainingGaps=[...after,...changed].filter(x=>x.score<4).sort((a,b)=>a.score-b.score).map(x=>({id:x.id,name:x.name,score:x.score,action:x.action,evidence:x.evidence}))
  const weakest=remainingGaps[0]
  const next=weakest?{scenarioId:s.id,criterionId:weakest.id,exercise:weakest.action}: {scenarioId:SCENARIOS.find(x=>x.id!==s.id).id,criterionId:null,exercise:'Try a different design domain and defend the invariants.'}
  // An explicit invariant violation cannot be hidden behind high design/style scores.
  const percent=rows=>Math.min(rows.some(x=>x.criticalViolation)?59:100,Math.round(100*rows.reduce((sum,x)=>sum+x.score,0)/(5*rows.length)))
  return {contractVersion:CONTRACT_VERSION,scenarioId:s.id,scenarioVersion:s.version,rubricVersion:s.rubricVersion,changeId:s.change.id,original,changed,remainingGaps,next,beforeScore:percent(before),afterScore:percent(after),changedScore:percent(changed)}
}
function sameJson(a,b) {
  if (a === b) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a)!==Array.isArray(b)) return false
  const keys=Object.keys(b)
  return Object.keys(a).length===keys.length && keys.every(k=>Object.hasOwn(a,k)&&sameJson(a[k],b[k]))
}
function validateComparison(r, comparison) {
  if(comparison?.scenarioId!==r.scenarioId||comparison?.scenarioVersion!==r.scenarioVersion||comparison?.rubricVersion!==r.rubricVersion||comparison?.changeId!==r.changeId||comparison?.contractVersion!==r.contractVersion) throw invalid('Comparison version mismatch.')
  const s=getScenario(r.scenarioId,r.rubricVersion)
  if(!Array.isArray(comparison.original)||comparison.original.length!==s.rubric.length||!Array.isArray(comparison.changed)||comparison.changed.length!==s.changedRubric.length) throw invalid('Malformed rehearsal comparison.')
  return compareRehearsal(r,{before:unpack(comparison.original.map(x=>x?.before)),after:unpack(comparison.original.map(x=>x?.after)),changed:unpack(comparison.changed)})
}
export function completeRehearsal(record, comparison) {
  const r=validateSession(record,{ready:true})
  const grounded=validateComparison(r,comparison)
  // The comparison already contains each validated row; avoid persisting two
  // copies of the grades when all stages are complete.
  const {grading,...base}=r
  return {...base,phase:'complete',revision:r.revision+1,comparison:grounded}
}
export function rehearsalReport(record) {
  const r=validateSession(record), c=r.comparison, s=getScenario(r.scenarioId,r.rubricVersion)
  return {rehearsal:r,overallScore:c?.afterScore??null,verdict:c?'Design rehearsal complete':'Design rehearsal in progress',summary:c?'Original requirements: '+c.beforeScore+'% → '+c.afterScore+'%. New requirements: '+c.changedScore+'%. Next: '+c.next.exercise:s.title+': '+r.phase,dimensions:c?.original.map(x=>({name:x.name,score:x.after.score,comment:x.after.comment}))||[],strengths:[],improvements:c?.remainingGaps.map(x=>x.action)||[],practiceGaps:[]}
}
