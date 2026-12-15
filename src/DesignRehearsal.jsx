import React, { useEffect, useRef, useState } from 'react'
import { workspaceTheme as T } from './auth/tokens'
import { apiFetch } from './lib/apiClient'
import { activeAccountScope } from './lib/accountScope'
import { loadRehearsalsAsync, getSessionAsync, saveSessionAsync, deleteSessionAsync } from './history'
import { getScenario, SCENARIOS, selectScenario } from '../shared/rehearsal/scenarios.js'
import { createRehearsal, validateSession, advance, completeRehearsal, rehearsalReport, retryRehearsal, transcriptFor, saveDraft } from '../shared/rehearsal/engine.js'
import SoloFeedback from './SoloFeedback'

const panel={background:T.surface1,border:'1px solid '+T.border,borderRadius:T.rCard,padding:16}
const button={minHeight:44,padding:'8px 14px',background:T.surface2,color:T.text1,border:'1px solid '+T.borderStrong,borderRadius:T.rCtrl,cursor:'pointer'}
const newId=()=> 'rehearsal_'+crypto.randomUUID()
export default function DesignRehearsal({kit,profile={},onHome,leaveGuardRef}) {
  const [scope]=useState(activeAccountScope)
  const [record,setRecord]=useState(null),[answer,setAnswer]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[past,setPast]=useState([]),[loading,setLoading]=useState(true)
  const [selection,setSelection]=useState(()=>selectScenario(profile).id)
  const [saving,setSaving]=useState(false),[pageOffset,setPageOffset]=useState(0),[hasMore,setHasMore]=useState(false)
  const recordRef=useRef(null),answerRef=useRef(''),draftTask=useRef(null),leaving=useRef(false)
  const setCurrent=r=>{recordRef.current=r;setRecord(r)}
  const setDraft=value=>{answerRef.current=value;setAnswer(value)}
  const lock=useRef(false), controller=useRef(null), alive=useRef(false), sequence=useRef(0)
  const current=()=>alive.current&&activeAccountScope()===scope
  const loadPage=async(offset,generation)=>{
    setLoading(true)
    try {
      const page=await loadRehearsalsAsync(offset)
      if(!current()||generation!==sequence.current)return
      const rows=[]
      for(const row of page.sessions) {
        if(row.kitId===kit?.id && row.rehearsal) {
          try{rows.push(validateSession(row.rehearsal))}catch{}
        }
      }
      setPast(old=>offset===0?rows:[...old,...rows.filter(r=>!old.some(x=>x.id===r.id))])
      setPageOffset(offset+page.sessions.length)
      setHasMore(offset+page.sessions.length<page.total && page.sessions.length>0)
      const recent=rows.find(x=>x.phase==='complete')
      if(offset===0&&recent?.comparison?.next?.scenarioId)setSelection(recent.comparison.next.scenarioId)
    }catch{if(current()&&generation===sequence.current)setError('Could not load rehearsal history. Retry or reopen the Ready Room.')}
    finally{if(current()&&generation===sequence.current)setLoading(false)}
  }
  useEffect(()=>{
    alive.current=true
    void loadPage(0,++sequence.current)
    return()=>{alive.current=false;++sequence.current;controller.current?.abort()}
  },[kit?.id,scope])
  const save=async(r, canCommit, failed=false, expectedRevision=null)=>{
    if(!canCommit())return false
    const report=rehearsalReport(r)
    if(failed){report.verdict='Design rehearsal evaluation failed';report.summary='Answers saved. Resume to retry scoring.'}
    const saved=await saveSessionAsync({runId:r.id,rehearsalExpectedRevision:expectedRevision,report,transcript:transcriptFor(r),config:{kitId:kit?.id,kitName:kit?.title,interviewSetup:{kitId:kit?.id,kitName:kit?.title,targetRole:profile.targetRole,targetCompany:profile.targetCompany}},profile,captureStatus:'captured',evaluationStatus:r.phase==='complete'?'scored':failed?'failed':'pending'},{canCommit})
    if(!saved||!canCommit())return false
    setPast(old=>[r,...old.filter(x=>x.id!==r.id)])
    return true
  }
  const work=async(fn)=>{
    if(lock.current||leaving.current||!current())return
    lock.current=true;setBusy(true);setError('')
    const ac=new AbortController();controller.current=ac;const gen=++sequence.current
    const valid=()=>current()&&!ac.signal.aborted&&gen===sequence.current
    try{if(draftTask.current) await draftTask.current; if(valid()) await fn(valid,ac.signal)}catch(e){if(valid())setError(e?.message==='storage_failed'?'Could not save. Your current screen remains available; retry before leaving.':'Operation failed. Your last saved answers remain available; retry.')}
    finally{if(controller.current===ac){lock.current=false;controller.current=null;if(current())setBusy(false)}}
  }
  const commit=async(r,valid,{keepAnswer=false}={})=>{
    const previous=recordRef.current
    if(!await save(r,valid,false,previous?.id===r.id?previous.revision:null))throw new Error('storage_failed')
    if(valid()){setCurrent(r);if(!keepAnswer)setDraft(r.draft||'')}
  }
  const start=()=>work(async valid=>commit(createRehearsal(newId(),selection),valid))
  const isDirty=()=>{const r=recordRef.current;return !!(r&&['clarify','initial','revised'].includes(r.phase)&&answerRef.current!==r.draft)}
  const dirty=record&&['clarify','initial','revised'].includes(record.phase)&&answer!==record.draft
  // Serialize draft checkpoints, but do not lock the editor. A newer edit stays
  // dirty and is flushed after the in-flight revision commits.
  const flushDraft=()=>{
    if(draftTask.current)return draftTask.current
    if(!isDirty())return Promise.resolve(true)
    setSaving(true)
    const task=(async()=>{
      try {
        while(current()&&isDirty()){
          const snapshot=recordRef.current
          const draft=saveDraft(snapshot,answerRef.current)
          const valid=()=>current()&&recordRef.current?.id===snapshot.id&&recordRef.current?.revision===snapshot.revision
          await commit(draft,valid,{keepAnswer:true})
          if(!current()||recordRef.current?.revision!==draft.revision)return false
        }
        return current()
      }catch{if(current())setError('Could not save your draft. Retry before leaving.');return false}
      finally{if(current())setSaving(false)}
    })()
    draftTask.current=task
    void task.finally(()=>{if(draftTask.current===task)draftTask.current=null})
    return task
  }
  const persistDraft=()=>{if(!lock.current&&!leaving.current){setError('');void flushDraft()}}
  useEffect(()=>{
    if(!dirty||busy||saving||error)return
    const timer=setTimeout(persistDraft,150)
    return()=>clearTimeout(timer)
  },[dirty,answer,busy,saving,error,record?.revision])
  const flushBeforeLeave=async()=>{
    if(lock.current||leaving.current||!current())return false
    leaving.current=true
    setBusy(true)
    try{
      if(!await flushDraft()||isDirty())return false
      return current()
    }finally{leaving.current=false;if(current())setBusy(false)}
  }
  useEffect(()=>{
    if(leaveGuardRef)leaveGuardRef.current=flushBeforeLeave
    const protect=e=>{if(lock.current||leaving.current||isDirty()||draftTask.current){e.preventDefault();e.returnValue=false}}
    window.addEventListener('beforeunload',protect)
    return()=>{if(leaveGuardRef?.current===flushBeforeLeave)leaveGuardRef.current=null;window.removeEventListener('beforeunload',protect)}
  })
  const leave=async()=>{if(await flushBeforeLeave())onHome()}
  const submit=()=>work(async(valid,signal)=>{
    if(!await flushDraft()||!valid())return
    const submitted=recordRef.current, input=answerRef.current
    let next=advance(submitted,input)
    if(submitted.phase==='clarify'&&input.trim()){
      const response=await apiFetch('/api/evaluate',{method:'POST',headers:{'Content-Type':'application/json'},signal,body:JSON.stringify({config:{rehearsalClarification:next},transcript:transcriptFor(next),provider:''})})
      const data=await response.json()
      if(!valid())return
      if(!response.ok||!Array.isArray(data.report?.clarification))throw new Error('clarification_failed')
      next=validateSession({...next,clarificationResponse:data.report.clarification})
    }
    await commit(next,valid)
  })
  const score=()=>work(async(valid,signal)=>{
    const r=recordRef.current
    try{
      const response=await apiFetch('/api/evaluate',{method:'POST',headers:{'Content-Type':'application/json'},signal,body:JSON.stringify({config:{rehearsal:r},transcript:transcriptFor(r),provider:''})})
      const data=await response.json()
      if(!valid())return
      if(!response.ok||!data.report?.rehearsal?.comparison)throw new Error('evaluation_failed')
      const result=completeRehearsal(r,data.report.rehearsal.comparison)
      const existing=await getSessionAsync(r.id)
      if(!valid())return
      if(existing?.report?.rehearsal?.revision!==r.revision)throw new Error('stale_rehearsal')
      await commit(result,valid)
    }catch(e){if(valid()&&e.message!=='stale_rehearsal'){
      const existing=await getSessionAsync(r.id)
      if(valid()&&existing?.report?.rehearsal?.revision===r.revision)await save(r,valid,true,r.revision)
    }throw e}
  })
  const cancel=()=>{++sequence.current;controller.current?.abort();setError('Cancelled. Resume from the last committed step.')}
  const remove=r=>work(async valid=>{
    await deleteSessionAsync(r.id)
    if(!valid())return
    setPast(x=>x.filter(y=>y.id!==r.id))
    if(recordRef.current?.id===r.id){setCurrent(null);setDraft('')}
    // Deletion shifts the underlying account-wide offset, including rows
    // belonging to other kits. Rebase from page zero rather than skipping a row.
    setPageOffset(0);setHasMore(false)
    await loadPage(0,sequence.current)
  })
  const resume=r=>{if(!lock.current&&!leaving.current&&!draftTask.current&&!busy&&!saving&&current()){setCurrent(r);setDraft(r.draft||'');setError('')}}
  const nextExercise=()=>{
    if(lock.current||leaving.current||draftTask.current||!current())return
    const r=recordRef.current
    if(r?.phase!=='complete'||r.id!==record?.id||r.revision!==record.revision)return
    setSelection(r.comparison.next.scenarioId);setCurrent(null);setDraft('')
  }
  const retry=()=>work(valid=>{
    const r=recordRef.current
    if(r?.phase!=='complete'||r.id!==record?.id||r.revision!==record.revision)return
    return commit(retryRehearsal(r,newId()),valid)
  })
  const scenario=record&&getScenario(record.scenarioId)
  if(activeAccountScope()!==scope)return null
  return <div className="mm-content-medium" style={{display:'grid',gap:14,color:T.text1,fontFamily:T.font}}>
    <header style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:10}}><h1>Design Rehearsal</h1><button style={button} disabled={busy} onClick={leave}>Ready Room</button></header>
    <div role="status">{kit?.title||profile.targetRole||'Interview Kit'} · Low-level design</div>
    {error&&<div role="alert" style={panel}>{error}</div>}
    {busy&&record?.phase==='evaluate'&&<button style={button} onClick={cancel}>Cancel evaluation</button>}
    {!record?<>
      <section style={panel}><h2>Choose a scenario</h2><p>Suggested using the Kit role and materials, or the last completed exercise.</p>
        <select aria-label="Scenario" value={selection} onChange={e=>setSelection(e.target.value)} disabled={busy||loading}>{SCENARIOS.map(s=><option key={s.id} value={s.id}>{s.title} · {s.difficulty}</option>)}</select>{' '}
        <button style={button} disabled={busy||loading} onClick={start}>Start rehearsal</button>
      </section>
      <section style={panel}><h2>Practice history</h2>{loading?<p>Loading saved sessions…</p>:past.length===0?<p>No rehearsals yet.</p>:past.map(r=><div key={r.id} style={{display:'flex',alignItems:'center',gap:10,flexWrap:'wrap',marginBottom:10}}><span>{getScenario(r.scenarioId).title} · {r.phase}{r.comparison&&(' · '+r.comparison.beforeScore+'% → '+r.comparison.afterScore+'%')}</span><button style={button} disabled={busy||loading} onClick={()=>resume(r)}>{r.phase==='complete'?'Review':'Resume'}</button><button style={button} disabled={busy||loading} onClick={()=>remove(r)}>Delete</button></div>)}{hasMore&&<button style={button} disabled={loading||busy} onClick={()=>void loadPage(pageOffset,++sequence.current)}>Load earlier rehearsals</button>}</section>
    </>:record.phase==='complete'?<>
      <SoloFeedback report={rehearsalReport(record)} transcript={transcriptFor(record)} onAgain={nextExercise} onAgainDisabled={busy} onAgainLabel="Next exercise" />
      <button style={button} disabled={busy} onClick={retry}>Retry revised design</button>
    </>:<section style={panel}>
      <h2>{scenario.title}</h2><p>{scenario.prompt}</p><ul>{scenario.requirements.map(x=><li key={x.id}>{x.text}</li>)}</ul>
      {record.phase!=='clarify'&&<details open={record.phase==='initial'}><summary>Clarification responses</summary>{record.clarifications&&<p style={{whiteSpace:'pre-wrap'}}>{record.clarifications}</p>}{record.clarificationResponse.length?record.clarificationResponse.map(x=><p key={x}>{x}</p>):<p>No additional facts supplied. State reasonable assumptions.</p>}</details>}
      {['revised','evaluate'].includes(record.phase)&&<><h3>Changed requirement</h3><p>{scenario.change.text}</p><ul>{scenario.change.requirements.map(x=><li key={x.id}>{x.text}</li>)}</ul><details><summary>Initial design</summary><p style={{whiteSpace:'pre-wrap'}}>{record.initial}</p></details></>}
      {record.phase==='evaluate'?<><h3>Revised design saved</h3><p style={{whiteSpace:'pre-wrap'}}>{record.revised}</p><button style={button} disabled={busy} onClick={score}>{busy?'Evaluating…':'Evaluate comparison'}</button></>:<>
        <label htmlFor="rehearsal-answer">{record.phase==='clarify'?'Ask clarifying questions (optional)':record.phase==='initial'?'Describe your initial design, invariants, tests and trade-offs':'Revise the full design, preserving original requirements'}</label>
        <textarea id="rehearsal-answer" rows={9} maxLength={12000} style={{width:'100%',boxSizing:'border-box',background:T.surface2,color:T.text1,margin:'8px 0'}} value={answer} disabled={busy} onChange={e=>setDraft(e.target.value)}/>
        <p role="status">{saving?'Saving draft…':dirty?'Unsaved draft':busy?'Working…':'Draft saved'}</p>
        <button style={button} disabled={busy||saving||!dirty} onClick={persistDraft}>Save draft</button>{' '}
        <button style={button} disabled={busy||(record.phase!=='clarify'&&!answer.trim())} onClick={submit}>{record.phase==='clarify'?'Clarify constraints':record.phase==='initial'?'Submit initial design':'Save revised design'}</button>
      </>}
    </section>}
  </div>
}
