// Exercise the real component callbacks using the existing dependency-free hook harness
// pattern from Duo.privacy.test.jsx. IPC and provider responses are synthetic.
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { getScenario } from '../shared/rehearsal/scenarios.js'
import { compareRehearsal, completeRehearsal, rehearsalReport, createRehearsal, nextRehearsalGrade, checkpointRehearsal } from '../shared/rehearsal/engine.js'
import { REHEARSAL_CLIENT_TIMEOUT_MS } from '../shared/rehearsal/deadline.js'
const hooks=vi.hoisted(()=>({current:null}))
const fixture=vi.hoisted(()=>({scope:'owner-a',rows:new Map(),save:vi.fn(),fetch:vi.fn(),list:vi.fn(),get:vi.fn(),remove:vi.fn()}))
vi.mock('react',async importOriginal=>{
  const react=await importOriginal()
  function slot(create){const h=hooks.current,index=h.cursor++;return h.values[index]??=create()}
  return {...react,
    useState(initial){const s=slot(()=>({current:typeof initial==='function'?initial():initial}));return [s.current,v=>{s.current=typeof v==='function'?v(s.current):v}]},
    useRef(initial){return slot(()=>({current:initial}))},
    useEffect(effect,deps){
      const s=slot(()=>({deps:null,cleanup:null}))
      if(!deps||!s.deps||deps.some((d,i)=>!Object.is(d,s.deps[i]))||deps.length!==s.deps.length){
        hooks.current.effects.push(()=>{s.cleanup?.();s.deps=deps;s.cleanup=effect()})
      }
    }
  }
})
vi.mock('./lib/accountScope',()=>({activeAccountScope:()=>fixture.scope,getScopedItem:(_k,f)=>f}))
vi.mock('./lib/apiClient',()=>({apiFetch:fixture.fetch}))
vi.mock('./history',()=>({loadRehearsalsAsync:fixture.list,getSessionAsync:fixture.get,saveSessionAsync:fixture.save,deleteSessionAsync:fixture.remove,replaceSavedEvaluationAsync:vi.fn()}))
vi.mock('./SoloFeedback',()=>({default:'rehearsal-feedback-fixture'}))
const {default:DesignRehearsal}=await import('./DesignRehearsal.jsx')
const {default:HistoryScreen}=await import('./sessions/HistoryScreen.jsx')
const kit={id:'kit-a',title:'Backend engineer'}
const profile={targetRole:'Backend engineer',jobDescription:'Inventory APIs'}
const key=id=>fixture.scope+':'+id
const owned=()=>[...fixture.rows].filter(([k])=>k.startsWith(fixture.scope+':')).map(([,r])=>r)
function store(args,{canCommit}={}){
  if(canCommit&&!canCommit())return null
  const existing=fixture.rows.get(key(args.runId))
  if((existing?.report.rehearsal.revision??null)!==args.rehearsalExpectedRevision)return null
  const entry={id:args.runId,mode:'solo',report:structuredClone(args.report),transcript:structuredClone(args.transcript),setup:{kitId:kit.id},evaluationStatus:args.evaluationStatus}
  fixture.rows.set(key(entry.id),entry)
  return entry
}
function evaluationReply(r){
  const s=getScenario(r.scenarioId,r.rubricVersion)
  const rows=(rubric,answer)=>rubric.map(x=>({id:x.id,score:3,quote:answer,comment:'Fixture grade',action:'Add a race test',...(x.criticalRule?{criticalViolation:false}:{})}))
  const c=compareRehearsal(r,{before:rows(s.rubric,r.initial),after:rows(s.rubric,r.revised),changed:rows(s.changedRubric,r.revised)})
  return {ok:true,json:async()=>({report:rehearsalReport(completeRehearsal(r,c))})}
}
function stagedReply(r){
  const s=getScenario(r.scenarioId,r.rubricVersion),stage=nextRehearsalGrade(r)
  const rubric=stage==='changed'?s.changedRubric:s.rubric,answer=stage==='before'?r.initial:r.revised
  const rows=rubric.map(x=>({id:x.id,score:3,quote:answer,comment:'Fixture grade',action:'Add a race test',...(x.criticalRule?{criticalViolation:false}:{})}))
  return {ok:true,json:async()=>({report:rehearsalReport(checkpointRehearsal(r,rows))})}
}
function harness(){
  const h={cursor:0,values:[],effects:[]},guard={current:null},onHome=vi.fn()
  return {guard,onHome,render(){
    h.cursor=0;h.effects=[];hooks.current=h
    try{const tree=DesignRehearsal({kit,profile,onHome,leaveGuardRef:guard});h.effects.forEach(effect=>effect());return tree}
    finally{hooks.current=null}
  },unmount(){h.values.forEach(s=>s.cleanup?.())}}
}
function find(tree,predicate){
  if(Array.isArray(tree)){for(const child of tree){const hit=find(child,predicate);if(hit)return hit}return null}
  if(!tree?.props)return null
  return predicate(tree)?tree:find(tree.props.children,predicate)
}
function button(tree,label){const node=find(tree,n=>n.type==='button'&&n.props.children===label);expect(node,label).toBeTruthy();expect(node.props.disabled).not.toBe(true);return node}
const click=(h,label)=>button(h.render(),label).props.onClick()
const editor=h=>find(h.render(),n=>n.type==='textarea')
const type=(h,value)=>{const node=editor(h);expect(node.props.disabled).not.toBe(true);node.props.onChange({target:{value}})}
const settle=async()=>{for(let i=0;i<12;i++)await Promise.resolve()}
async function mount(){const h=harness();h.render();await settle();return h}
async function initial(h){await click(h,'Start rehearsal');await click(h,'Clarify constraints')}
async function submitted(h){await initial(h);type(h,'Initial design');await click(h,'Submit initial design');type(h,'Revised design');await click(h,'Save revised design')}
beforeEach(()=>{
  vi.useFakeTimers();fixture.scope='owner-a';fixture.rows.clear()
  vi.stubGlobal('window',{addEventListener:vi.fn(),removeEventListener:vi.fn()})
  fixture.save.mockReset().mockImplementation(async(...args)=>store(...args))
  fixture.list.mockReset().mockImplementation(async(offset=0)=>({sessions:owned().slice(offset,offset+25).map(r=>({id:r.id,kitId:r.setup.kitId,rehearsal:structuredClone(r.report.rehearsal)})),total:owned().length}))
  fixture.get.mockReset().mockImplementation(async id=>fixture.rows.get(key(id))||null)
  fixture.remove.mockReset().mockImplementation(async id=>fixture.rows.delete(key(id)))
  fixture.fetch.mockReset().mockImplementation(async(_path,opts)=>evaluationReply(JSON.parse(opts.body).config.rehearsal))
})
afterEach(()=>{vi.clearAllTimers();vi.useRealTimers();vi.unstubAllGlobals()})
describe('Design Rehearsal journey callbacks',()=>{
  it('shows context-specific clarification facts and stores them with the attempt',async()=>{
    const h=await mount()
    await click(h,'Start rehearsal')
    const scenario=getScenario(owned()[0].report.rehearsal.scenarioId)
    type(h,scenario.clarification[0].question)
    fixture.fetch.mockResolvedValueOnce({ok:true,json:async()=>({report:{clarification:[scenario.clarification[0].answer]}})})
    await click(h,'Clarify constraints')
    expect(owned()[0].report.rehearsal.clarificationResponse).toEqual([scenario.clarification[0].answer])
    expect(find(h.render(),n=>n.type==='p'&&n.props.children===scenario.clarification[0].answer)).toBeTruthy()
    h.unmount()
  })
  it('keeps editing during a checkpoint, flushes the newest draft before navigation, and restores on restart',async()=>{
    const h=await mount();await initial(h);type(h,'Draft one')
    const slow=Promise.withResolvers()
    fixture.save.mockImplementationOnce(async(...args)=>{await slow.promise;return store(...args)})
    click(h,'Save draft');expect(editor(h).props.disabled).not.toBe(true);type(h,'Draft two')
    const leaving=h.guard.current();slow.resolve()
    expect(await leaving).toBe(true)
    expect(owned()[0].report.rehearsal.draft).toBe('Draft two')
    h.unmount();const restarted=await mount();await click(restarted,'Resume')
    expect(editor(restarted).props.value).toBe('Draft two')
    restarted.unmount()
  })
  it('recovers a failed evaluation, cancels stale responses, scores and exports through History, and deletes',async()=>{
    const h=await mount();await submitted(h)
    fixture.fetch.mockResolvedValueOnce({ok:false,json:async()=>({error:'fixture error'})})
    await click(h,'Evaluate comparison');expect(owned()[0].evaluationStatus).toBe('failed')
    const pending=Promise.withResolvers()
    fixture.fetch.mockReturnValueOnce(pending.promise)
    const request=click(h,'Evaluate comparison');await settle()
    click(h,'Cancel evaluation');const req=fixture.fetch.mock.calls.at(-1)[1]
    expect(req.signal.aborted).toBe(true)
    pending.resolve(evaluationReply(owned()[0].report.rehearsal));await request
    expect(owned()[0].report.rehearsal.phase).toBe('evaluate')
    await click(h,'Evaluate comparison')
    const feedback=find(h.render(),n=>n.type==='rehearsal-feedback-fixture')
    expect(feedback.props.report.rehearsal.comparison.afterScore).toBe(60)
    const history=HistoryScreen({history:{openSession:owned()[0],openHistory:vi.fn()}})
    const saved=find(history,n=>n.type==='rehearsal-feedback-fixture')
    expect(saved.props.allowRetry).toBe(false)
    expect(saved.props.report.rehearsal.comparison).toEqual(feedback.props.report.rehearsal.comparison)
    await click(h,'Retry revised design')
    expect(owned()).toHaveLength(2)
    expect(editor(h).props.value).toBe('')
    h.unmount();const restarted=await mount();await click(restarted,'Delete')
    expect(owned()).toHaveLength(1);restarted.unmount()
  })
  it('does not persist a late evaluation across an account switch',async()=>{
    const h=await mount();await submitted(h)
    const saved=owned()[0],pending=Promise.withResolvers()
    fixture.fetch.mockReturnValueOnce(pending.promise)
    const request=click(h,'Evaluate comparison');await settle()
    fixture.scope='owner-b';pending.resolve(evaluationReply(saved.report.rehearsal));await request
    expect(owned()).toHaveLength(0);expect(h.render()).toBeNull()
    h.unmount();fixture.scope='owner-a'
    expect(owned()[0].report.rehearsal.phase).toBe('evaluate')
  })
})

it('rebases history after deletion and does not skip older rows across kits',async()=>{
  for(let i=0;i<28;i++){
    const r=createRehearsal('rehearsal_page_'+i,'equipment-loans')
    fixture.rows.set(key(r.id),{id:r.id,setup:{kitId:i===24?'other-kit':kit.id},report:rehearsalReport(r)})
  }
  const h=await mount()
  expect(find(h.render(),n=>n.key==='rehearsal_page_25')).toBeNull()
  await click(h,'Delete')
  expect(fixture.list).toHaveBeenLastCalledWith(0)
  expect(find(h.render(),n=>n.key==='rehearsal_page_25')).toBeTruthy()
  await click(h,'Load earlier rehearsals');await settle()
  expect(fixture.list).toHaveBeenLastCalledWith(25)
  for(const i of [25,26,27])expect(find(h.render(),n=>n.key==='rehearsal_page_'+i)).toBeTruthy()
  expect(find(h.render(),n=>n.key==='rehearsal_page_0')).toBeNull()
  expect(find(h.render(),n=>n.key==='rehearsal_page_24')).toBeNull()
  expect(find(h.render(),n=>n.type==='button'&&n.props.children==='Load earlier rehearsals')).toBeNull()
  h.unmount()
})
it('blocks next exercise, leave and duplicate retry while retry persistence is pending',async()=>{
  const h=await mount();await submitted(h);await click(h,'Evaluate comparison')
  const feedback=find(h.render(),n=>n.type==='rehearsal-feedback-fixture')
  const pending=Promise.withResolvers()
  fixture.save.mockImplementationOnce(async(...args)=>{await pending.promise;return store(...args)})
  const retry=click(h,'Retry revised design')
  feedback.props.onAgain() // same-tick stale callback, before disabled state renders
  const during=find(h.render(),n=>n.type==='rehearsal-feedback-fixture')
  expect(during).toBeTruthy();expect(during.props.onAgainDisabled).toBe(true)
  during.props.onAgain()
  expect(await h.guard.current()).toBe(false)
  const preventDefault=vi.fn()
  const listener=window.addEventListener.mock.calls.filter(x=>x[0]==='beforeunload').at(-1)[1]
  listener({preventDefault})
  expect(preventDefault).toHaveBeenCalledOnce()
  expect(find(h.render(),n=>n.type==='button'&&n.props.children==='Retry revised design').props.disabled).toBe(true)
  expect(owned()).toHaveLength(1)
  pending.resolve();await retry
  expect(owned()).toHaveLength(2);expect(editor(h).props.value).toBe('')
  feedback.props.onAgain() // callback for the previous completed attempt
  expect(editor(h)).toBeTruthy()
  h.unmount()
})

it('reconciles an evaluation committed to SQLite while cancellation awaits the IPC acknowledgement',async()=>{
  const h=await mount();await submitted(h)
  const entered=Promise.withResolvers(),ack=Promise.withResolvers()
  fixture.save.mockImplementationOnce(async(...args)=>{
    const committed=store(...args)
    entered.resolve()
    await ack.promise
    return committed
  })
  const request=click(h,'Evaluate comparison')
  await entered.promise
  expect(owned()[0].report.rehearsal.phase).toBe('complete')
  click(h,'Cancel evaluation')
  expect(await h.guard.current()).toBe(false)
  ack.resolve();await request
  const feedback=find(h.render(),n=>n.type==='rehearsal-feedback-fixture')
  expect(feedback?.props.report.rehearsal).toEqual(owned()[0].report.rehearsal)
  expect(fixture.fetch).toHaveBeenCalledTimes(1)
  h.unmount()
})

it('recovers a committed evaluation whose SQLite acknowledgement was lost',async()=>{
  const h=await mount();await submitted(h)
  fixture.save.mockImplementationOnce(async(...args)=>{store(...args);return null})
  await click(h,'Evaluate comparison')
  const feedback=find(h.render(),n=>n.type==='rehearsal-feedback-fixture')
  expect(feedback?.props.report.rehearsal).toEqual(owned()[0].report.rehearsal)
  expect(fixture.fetch).toHaveBeenCalledTimes(1)
  h.unmount()
})

it('adopts a newer persisted evaluation instead of sending a duplicate provider request',async()=>{
  const h=await mount();await submitted(h)
  const existing=owned()[0]
  const response=await evaluationReply(existing.report.rehearsal).json()
  existing.report=response.report
  await click(h,'Evaluate comparison')
  expect(fixture.fetch).not.toHaveBeenCalled()
  const feedback=find(h.render(),n=>n.type==='rehearsal-feedback-fixture')
  expect(feedback?.props.report.rehearsal).toEqual(existing.report.rehearsal)
  h.unmount()
})


it('persists each grade before dispatching another and restarts from the last validated checkpoint',async()=>{
  const h=await mount();await submitted(h)
  const stages=[]
  fixture.fetch.mockImplementation(async(_path,opts)=>{
    const {config,transcript}=JSON.parse(opts.body)
    expect(config.rehearsalStep).toBe(true);expect(transcript).toBeUndefined()
    const r=config.rehearsal
    expect(r).toEqual(owned()[0].report.rehearsal)
    const stage=nextRehearsalGrade(r);stages.push(stage)
    return stages.length===2?{ok:false,json:async()=>({error:'fixture error'})}:stagedReply(r)
  })
  await click(h,'Evaluate comparison')
  expect(stages).toEqual(['before','after'])
  const before=structuredClone(owned()[0].report.rehearsal.grading.before)
  expect(owned()[0].evaluationStatus).toBe('failed')
  h.unmount()
  const restarted=await mount();await click(restarted,'Resume');await click(restarted,'Evaluate comparison')
  expect(stages).toEqual(['before','after','after','changed'])
  expect(owned()[0].report.rehearsal.comparison.original.map(x=>x.before)).toEqual(before)
  expect(find(restarted.render(),n=>n.type==='rehearsal-feedback-fixture')).toBeTruthy()
  restarted.unmount()
})

it('stops after cancellation of an in-flight checkpoint save without discarding that committed grade',async()=>{
  const h=await mount();await submitted(h)
  fixture.fetch.mockImplementation(async(_path,opts)=>stagedReply(JSON.parse(opts.body).config.rehearsal))
  const entered=Promise.withResolvers(),ack=Promise.withResolvers()
  fixture.save.mockImplementationOnce(async(...args)=>{const committed=store(...args);entered.resolve();await ack.promise;return committed})
  const request=click(h,'Evaluate comparison');await entered.promise
  const checkpoint=structuredClone(owned()[0].report.rehearsal)
  expect(nextRehearsalGrade(checkpoint)).toBe('after')
  click(h,'Cancel evaluation');ack.resolve();await request
  expect(fixture.fetch).toHaveBeenCalledTimes(1)
  await click(h,'Evaluate comparison')
  expect(fixture.fetch).toHaveBeenCalledTimes(3)
  expect(JSON.parse(fixture.fetch.mock.calls[1][1].body).config.rehearsal).toEqual(checkpoint)
  h.unmount()
})

it('blocks retries until unknown IPC commit state can be reloaded',async()=>{
  const h=await mount();await submitted(h)
  fixture.save.mockImplementationOnce(async(...args)=>{
    store(...args)
    fixture.get.mockRejectedValueOnce(new Error('database_request_timeout'))
    return null
  })
  await click(h,'Evaluate comparison')
  expect(await h.guard.current()).toBe(false)
  expect(find(h.render(),n=>n.type==='button'&&n.props.children==='Evaluate comparison').props.disabled).toBe(true)
  await click(h,'Reload saved progress')
  expect(find(h.render(),n=>n.type==='rehearsal-feedback-fixture')?.props.report.rehearsal).toEqual(owned()[0].report.rehearsal)
  expect(fixture.fetch).toHaveBeenCalledTimes(1)
  h.unmount()
})

it('times out an unresponsive evaluation body, retains progress and ignores the late result',async()=>{
  const h=await mount();await submitted(h)
  const body=Promise.withResolvers(),entered=Promise.withResolvers()
  fixture.fetch.mockImplementationOnce(async(_path,opts)=>stagedReply(JSON.parse(opts.body).config.rehearsal))
  fixture.fetch.mockResolvedValueOnce({ok:true,json:()=>{entered.resolve();return body.promise}})
  const request=click(h,'Evaluate comparison');await entered.promise
  const checkpoint=structuredClone(owned()[0].report.rehearsal)
  expect(nextRehearsalGrade(checkpoint)).toBe('after')
  await vi.advanceTimersByTimeAsync(REHEARSAL_CLIENT_TIMEOUT_MS)
  await request
  expect(fixture.fetch.mock.calls[1][1].signal.aborted).toBe(true)
  expect(owned()[0].evaluationStatus).toBe('pending')
  expect(owned()[0].report.rehearsal).toEqual(checkpoint)
  expect(find(h.render(),n=>n.props.role==='alert')?.props.children).toContain('Evaluation timed out')
  fixture.fetch.mockImplementation(async(_path,opts)=>stagedReply(JSON.parse(opts.body).config.rehearsal))
  await click(h,'Evaluate comparison')
  const scored=structuredClone(owned()[0].report.rehearsal)
  body.resolve(await stagedReply(checkpoint).json());await settle()
  expect(owned()[0].report.rehearsal).toEqual(scored)
  expect(fixture.fetch).toHaveBeenCalledTimes(4)
  h.unmount()
})


it('recognizes a gateway timeout before attempting to parse a non-JSON response body',async()=>{
  const h=await mount();await submitted(h)
  const json=vi.fn(async()=>{throw new SyntaxError('invalid JSON')})
  fixture.fetch.mockResolvedValueOnce({ok:false,status:504,json})
  await click(h,'Evaluate comparison')
  expect(json).not.toHaveBeenCalled()
  expect(find(h.render(),n=>n.props.role==='alert')?.props.children).toContain('Evaluation timed out')
  expect(owned()[0].evaluationStatus).toBe('failed')
  await click(h,'Evaluate comparison')
  expect(find(h.render(),n=>n.type==='rehearsal-feedback-fixture')).toBeTruthy()
  h.unmount()
})

it('keeps the write lock through a deadline while a grade checkpoint acknowledgement is pending',async()=>{
  const h=await mount();await submitted(h)
  fixture.fetch.mockImplementation(async(_path,opts)=>stagedReply(JSON.parse(opts.body).config.rehearsal))
  const entered=Promise.withResolvers(),ack=Promise.withResolvers()
  fixture.save.mockImplementationOnce(async(...args)=>{const committed=store(...args);entered.resolve();await ack.promise;return committed})
  const request=click(h,'Evaluate comparison');await entered.promise
  const checkpoint=structuredClone(owned()[0].report.rehearsal)
  await vi.advanceTimersByTimeAsync(REHEARSAL_CLIENT_TIMEOUT_MS)
  expect(await h.guard.current()).toBe(false)
  expect(fixture.fetch).toHaveBeenCalledTimes(1)
  ack.resolve();await request
  expect(owned()[0].report.rehearsal).toEqual(checkpoint)
  expect(find(h.render(),n=>n.props.role==='alert')?.props.children).toContain('Evaluation timed out')
  await click(h,'Evaluate comparison')
  expect(fixture.fetch).toHaveBeenCalledTimes(3)
  h.unmount()
})

it('does not adopt an old-owner committed response after the account changes while awaiting its acknowledgement',async()=>{
  const h=await mount();await submitted(h)
  const entered=Promise.withResolvers(),ack=Promise.withResolvers()
  fixture.save.mockImplementationOnce(async(...args)=>{const committed=store(...args);entered.resolve();await ack.promise;return committed})
  const request=click(h,'Evaluate comparison');await entered.promise
  fixture.scope='owner-b'
  ack.resolve();await request
  expect(owned()).toHaveLength(0)
  expect(h.render()).toBeNull()
  h.unmount();fixture.scope='owner-a'
  expect(owned()[0].report.rehearsal.phase).toBe('complete')
  const resumed=await mount();await click(resumed,'Review')
  expect(find(resumed.render(),n=>n.type==='rehearsal-feedback-fixture')).toBeTruthy()
  resumed.unmount()
})

it('bounds a hanging pre-provider read and ignores its stale result after a successful retry',async()=>{
  const h=await mount();await submitted(h)
  const saved=structuredClone(owned()[0]),entered=Promise.withResolvers(),pending=Promise.withResolvers()
  fixture.get.mockImplementationOnce(async()=>{entered.resolve();return pending.promise})
  const request=click(h,'Evaluate comparison');await entered.promise
  await vi.advanceTimersByTimeAsync(REHEARSAL_CLIENT_TIMEOUT_MS)
  await request
  expect(fixture.fetch).not.toHaveBeenCalled()
  expect(owned()[0]).toEqual(saved)
  expect(find(h.render(),n=>n.props.role==='alert')?.props.children).toContain('Evaluation timed out')
  await click(h,'Evaluate comparison')
  const complete=structuredClone(owned()[0].report.rehearsal)
  expect(complete.phase).toBe('complete')
  pending.resolve(saved);await settle()
  expect(find(h.render(),n=>n.type==='rehearsal-feedback-fixture')?.props.report.rehearsal).toEqual(complete)
  h.unmount()
})
