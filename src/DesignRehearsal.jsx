import React, { useEffect, useRef, useState } from 'react'
import { workspaceTheme as T } from './auth/tokens'
import { apiFetch } from './lib/apiClient'
import { activeAccountScope } from './lib/accountScope'
import { loadSessionsAsync, getSessionAsync, saveSessionAsync, deleteSessionAsync } from './history'
import { getScenario, SCENARIOS, selectScenario } from '../shared/rehearsal/scenarios.js'
import { createRehearsal, validateSession, advance, completeRehearsal, rehearsalReport, retryRehearsal, transcriptFor, saveDraft } from '../shared/rehearsal/engine.js'
import SoloFeedback from './SoloFeedback'

const panel={background:T.surface1,border:'1px solid '+T.border,borderRadius:T.rCard,padding:16}
const button={minHeight:44,padding:'8px 14px',background:T.surface2,color:T.text1,border:'1px solid '+T.borderStrong,borderRadius:T.rCtrl,cursor:'pointer'}
const newId=()=> 'rehearsal_'+crypto.randomUUID()
export default function DesignRehearsal({kit,profile={},onHome}) {
  const [scope]=useState(activeAccountScope)
  const [record,setRecord]=useState(null),[answer,setAnswer]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[past,setPast]=useState([]),[loading,setLoading]=useState(true)
  const [selection,setSelection]=useState(()=>selectScenario(profile).id)
  const lock=useRef(false), controller=useRef(null), alive=useRef(false), sequence=useRef(0)
  const current=()=>alive.current&&activeAccountScope()===scope
  useEffect(()=>{
    alive.current=true
    const generation=++sequence.current
    ;(async()=>{
      try {
        let offset=0, rows=[]
        while(true){
          const page=await loadSessionsAsync(offset)
          if(!current()||generation!==sequence.current)return
          for(const row of page.sessions.filter(x=>x.id.startsWith('rehearsal_'))){
            const item=await getSessionAsync(row.id,{legacyReadOnly:row.legacyReadOnly===true})
            if(!current()||generation!==sequence.current)return
            if(item?.setup?.kitId===kit?.id && item.report?.rehearsal){try{rows.push(validateSession(item.report.rehearsal))}catch{}}
          }
          offset+=page.sessions.length
          if(!page.sessions.length||offset>=page.total)break
        }
        setPast(rows)
        const recent=rows.find(x=>x.phase==='complete')
        if(recent?.comparison?.next?.scenarioId)setSelection(recent.comparison.next.scenarioId)
      }catch{if(current()&&generation===sequence.current)setError('Could not load rehearsal history. Reopen the Ready Room to retry.')}
      finally{if(current()&&generation===sequence.current)setLoading(false)}
    })()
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
    if(lock.current||!current())return
    lock.current=true;setBusy(true);setError('')
    const ac=new AbortController();controller.current=ac;const gen=++sequence.current
    const valid=()=>current()&&!ac.signal.aborted&&gen===sequence.current
    try{await fn(valid,ac.signal)}catch(e){if(valid())setError(e?.message==='storage_failed'?'Could not save. Your current screen remains available; retry before leaving.':'Operation failed. Your last saved answers remain available; retry.')}
    finally{if(controller.current===ac){lock.current=false;controller.current=null;if(current())setBusy(false)}}
  }
  const commit=async(r,valid,{keepAnswer=false}={})=>{
    if(!await save(r,valid,false,record?.id===r.id?record.revision:null))throw new Error('storage_failed')
    if(valid()){setRecord(r);if(!keepAnswer)setAnswer(r.draft||'')}
  }
  const start=()=>work(async valid=>commit(createRehearsal(newId(),selection),valid))
  const persistDraft=()=>work(async valid=>commit(saveDraft(record,answer),valid,{keepAnswer:true}))
  const dirty=record&&['clarify','initial','revised'].includes(record.phase)&&answer!==record.draft
  useEffect(()=>{
    if(!dirty||busy||error)return
    const timer=setTimeout(persistDraft,700)
    return()=>clearTimeout(timer)
  },[dirty,answer,busy,error,record?.revision])
  const leave=()=>{
    if(lock.current)return
    if(dirty)work(async valid=>{await commit(saveDraft(record,answer),valid);if(valid())onHome()})
    else onHome()
  }
  const submit=()=>work(async(valid,signal)=>{
    let next=advance(record,answer)
    if(record.phase==='clarify'&&answer.trim()){
      const response=await apiFetch('/api/evaluate',{method:'POST',headers:{'Content-Type':'application/json'},signal,body:JSON.stringify({config:{rehearsalClarification:next},transcript:transcriptFor(next),provider:''})})
      const data=await response.json()
      if(!valid())return
      if(!response.ok||!Array.isArray(data.report?.clarification))throw new Error('clarification_failed')
      next=validateSession({...next,clarificationResponse:data.report.clarification})
    }
    await commit(next,valid)
  })
  const score=()=>work(async(valid,signal)=>{
    const r=record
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
  const remove=r=>work(async valid=>{await deleteSessionAsync(r.id);if(valid()){setPast(x=>x.filter(y=>y.id!==r.id));if(record?.id===r.id){setRecord(null);setAnswer('')}}})
  const resume=r=>{if(!busy&&current()){setRecord(r);setAnswer(r.draft||'');setError('')}}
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
      <section style={panel}><h2>Practice history</h2>{loading?<p>Loading saved sessions…</p>:past.length===0?<p>No rehearsals yet.</p>:past.map(r=><div key={r.id} style={{display:'flex',alignItems:'center',gap:10,flexWrap:'wrap',marginBottom:10}}><span>{getScenario(r.scenarioId).title} · {r.phase}{r.comparison&&(' · '+r.comparison.beforeScore+'% → '+r.comparison.afterScore+'%')}</span><button style={button} disabled={busy} onClick={()=>resume(r)}>{r.phase==='complete'?'Review':'Resume'}</button><button style={button} disabled={busy} onClick={()=>remove(r)}>Delete</button></div>)}</section>
    </>:record.phase==='complete'?<>
      <SoloFeedback report={rehearsalReport(record)} transcript={transcriptFor(record)} onAgain={()=>{setSelection(record.comparison.next.scenarioId);setRecord(null)}} onAgainLabel="Next exercise" />
      <button style={button} disabled={busy} onClick={()=>work(valid=>commit(retryRehearsal(record,newId()),valid))}>Retry revised design</button>
    </>:<section style={panel}>
      <h2>{scenario.title}</h2><p>{scenario.prompt}</p><ul>{scenario.requirements.map(x=><li key={x.id}>{x.text}</li>)}</ul>
      {record.phase!=='clarify'&&<details open={record.phase==='initial'}><summary>Clarification responses</summary>{record.clarifications&&<p style={{whiteSpace:'pre-wrap'}}>{record.clarifications}</p>}{record.clarificationResponse.length?record.clarificationResponse.map(x=><p key={x}>{x}</p>):<p>No additional facts supplied. State reasonable assumptions.</p>}</details>}
      {['revised','evaluate'].includes(record.phase)&&<><h3>Changed requirement</h3><p>{scenario.change.text}</p><ul>{scenario.change.requirements.map(x=><li key={x.id}>{x.text}</li>)}</ul><details><summary>Initial design</summary><p style={{whiteSpace:'pre-wrap'}}>{record.initial}</p></details></>}
      {record.phase==='evaluate'?<><h3>Revised design saved</h3><p style={{whiteSpace:'pre-wrap'}}>{record.revised}</p><button style={button} disabled={busy} onClick={score}>{busy?'Evaluating…':'Evaluate comparison'}</button></>:<>
        <label htmlFor="rehearsal-answer">{record.phase==='clarify'?'Ask clarifying questions (optional)':record.phase==='initial'?'Describe your initial design, invariants, tests and trade-offs':'Revise the full design, preserving original requirements'}</label>
        <textarea id="rehearsal-answer" rows={9} maxLength={12000} style={{width:'100%',boxSizing:'border-box',background:T.surface2,color:T.text1,margin:'8px 0'}} value={answer} disabled={busy} onChange={e=>setAnswer(e.target.value)}/>
        <p role="status">{dirty?'Unsaved draft':busy?'Working…':'Draft saved'}</p>
        <button style={button} disabled={busy||!dirty} onClick={persistDraft}>Save draft</button>{' '}
        <button style={button} disabled={busy||(record.phase!=='clarify'&&!answer.trim())} onClick={submit}>{record.phase==='clarify'?'Clarify constraints':record.phase==='initial'?'Submit initial design':'Save revised design'}</button>
      </>}
    </section>}
  </div>
}
