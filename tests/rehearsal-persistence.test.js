import { describe,it,expect } from 'vitest'
import { getScenario } from '../shared/rehearsal/scenarios.js'
import { evaluateRehearsal } from '../api/_lib/rehearsal.js'
import { createRequire } from 'node:module'
import { mkdtempSync,rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { createRehearsal,advance,rehearsalReport,transcriptFor,saveDraft,checkpointRehearsal,acceptRehearsalStep } from '../shared/rehearsal/engine.js'
const require=createRequire(import.meta.url)
const {SessionStore}=require('../electron/session-store.cjs')
const entry=(r,expected)=>({id:r.id,ts:Date.now(),mode:'solo',transcript:transcriptFor(r),report:rehearsalReport(r),rehearsalExpectedRevision:expected})
describe('rehearsal SQLite checkpoints',()=>{
  it('resumes drafts after restart, isolates owners, and rejects stale updates after deletion',()=>{
    const dir=mkdtempSync(join(tmpdir(),'mm-rehearsal-')),path=join(dir,'sessions.sqlite'),key=randomBytes(32)
    let store=new SessionStore(path,key)
    try{
      const initial=createRehearsal('rehearsal_persistence','equipment-loans')
      const saved=advance(initial,'Clarify overlap')
      const draft=saveDraft(saved,'Unsubmitted design')
      store.save('owner-a',entry(initial,null));store.save('owner-a',entry(saved,0));store.save('owner-a',entry(draft,1))
      expect(()=>store.save('owner-a',entry(saved,0))).toThrow('stale_rehearsal')
      expect(store.get('owner-b',initial.id)).toBeNull()
      store.close();store=new SessionStore(path,key)
      expect(store.get('owner-a',initial.id).report.rehearsal).toEqual(draft)
      expect(store.get('owner-a',initial.id)).not.toHaveProperty('rehearsalExpectedRevision')
      store.save('owner-b',entry(initial,null));store.delete('owner-a',initial.id)
      expect(()=>store.save('owner-a',entry(advance(draft,'Initial answer'),2))).toThrow('stale_rehearsal')
      expect(store.get('owner-a',initial.id)).toBeNull();expect(store.get('owner-b',initial.id).report.rehearsal).toEqual(initial)
    }finally{store.close();rmSync(dir,{recursive:true,force:true})}
  })
})

it('returns only bounded rehearsal pages from the requested owner',()=>{
  const store=new SessionStore(':memory:',randomBytes(32))
  try {
    for(let i=0;i<28;i++){
      const r=createRehearsal('rehearsal_page_'+i,'equipment-loans')
      store.save('owner-a',{...entry(r,null),ts:i+1,setup:{kitId:'kit-a'}})
    }
    const other=createRehearsal('rehearsal_other','equipment-loans')
    store.save('owner-b',entry(other,null))
    store.save('owner-a',{id:'ordinary',ts:100,mode:'solo',transcript:[],report:{}})
    const first=store.list('owner-a',0,{rehearsals:true}), second=store.list('owner-a',25,{rehearsals:true})
    expect(first.total).toBe(28);expect(first.sessions).toHaveLength(25);expect(second.sessions).toHaveLength(3)
    expect(first.sessions[0].id).toBe('rehearsal_page_27')
    expect(first.sessions.every(x=>x.kitId==='kit-a')).toBe(true)
    expect(store.list('owner-b',0,{rehearsals:true}).total).toBe(1)
    expect(store.list('owner-a').total).toBe(29)
  } finally {store.close()}
})

it('does not display a forged or damaged rehearsal score in History',()=>{
  const store=new SessionStore(':memory:',randomBytes(32))
  try{
    store.save('owner-a',{id:'rehearsal_corrupt',ts:Date.now(),mode:'solo',transcript:[],score:100,report:{rehearsal:{comparison:{afterScore:100}}}})
    expect(store.list('owner-a').sessions[0]).toMatchObject({score:null,verdict:'Rehearsal feedback unavailable'})
    expect(store.get('owner-a','rehearsal_corrupt').score).toBe(100) // preserve bytes for recovery
  }finally{store.close()}
})

it('recovers validated intermediate grade checkpoints across SQLite restarts without rerunning completed grades',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'mm-rehearsal-grades-')),path=join(dir,'sessions.sqlite'),key=randomBytes(32)
  let store=new SessionStore(path,key)
  try{
    const r=advance(advance(advance(createRehearsal('rehearsal_checkpoint','equipment-loans'),''),'Initial answer'),'Revised answer')
    const scenario=getScenario(r.scenarioId,r.rubricVersion)
    const rows=(rubric,answer)=>rubric.map(x=>({id:x.id,score:3,quote:answer,comment:'Grade comment',action:'Add a race test',...(x.criticalRule?{criticalViolation:false}:{})}))
    const before=checkpointRehearsal(r,rows(scenario.rubric,r.initial))
    store.save('owner-a',entry(r,null))
    store.save('owner-a',entry(before,r.revision))
    store.close();store=new SessionStore(path,key)
    const recovered=store.get('owner-a',r.id).report.rehearsal
    expect(recovered).toEqual(before)
    expect(store.get('owner-b',r.id)).toBeNull()
    const calls=[]
    const completeJSON=async opts=>{
      const {scenario,answer}=JSON.parse(opts.messages[1].content)
      calls.push({answer,changed:!!scenario.change})
      return {rows:rows(scenario.rubric,answer)}
    }
    const after=acceptRehearsalStep(recovered,(await evaluateRehearsal({rehearsal:recovered,step:true,completeJSON})).rehearsal)
    store.save('owner-a',entry(after,recovered.revision))
    store.close();store=new SessionStore(path,key)
    const second=store.get('owner-a',r.id).report.rehearsal
    const final=acceptRehearsalStep(second,(await evaluateRehearsal({rehearsal:second,step:true,completeJSON})).rehearsal)
    store.save('owner-a',entry(final,second.revision))
    expect(store.get('owner-a',r.id).report.rehearsal.phase).toBe('complete')
    expect(final.comparison.original.map(x=>x.before)).toEqual(before.grading.before)
    expect(calls).toEqual([{answer:r.revised,changed:false},{answer:r.revised,changed:true}])
  } finally {store.close();rmSync(dir,{recursive:true,force:true})}
})
