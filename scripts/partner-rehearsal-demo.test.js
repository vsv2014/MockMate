import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { runSyntheticPracticeDemo } from './partner-rehearsal-demo.mjs'
import { buildRoleRehearsalStarter } from './role-rehearsal-starter.mjs'
import { runApifyRoleRehearsal } from './apify-role-rehearsal.mjs'

const input={publicRole:'Backend Engineer',publicJobDescription:'TypeScript, database transactions and concurrency',approvedPublicInput:true}
describe('synthetic institutional rehearsal',()=>{
  it('executes canonical state machine and grounds every positive grade in a submitted synthetic answer',()=>{
    const {report,synthetic,grading}=runSyntheticPracticeDemo()
    expect(synthetic).toBe(true);expect(grading).toMatch(/not a live model/)
    expect(report.rehearsal.phase).toBe('complete')
    const r=report.rehearsal
    expect(r.comparison.afterScore).toBeGreaterThan(r.comparison.beforeScore)
    for (const row of [...r.comparison.original.flatMap(x=>[x.before,x.after]), ...r.comparison.changed]) {
      if(row.score>0) {
        const answer=row.evidence.phase==='initial'?r.initial:r.revised
        expect(answer.slice(row.evidence.start,row.evidence.end)).toBe(row.evidence.quote)
      }
    }
  })
})
describe('public role starter',()=>{
  it('uses canonical scenario selection and does not expose change/answer/rubric notes or raw JD',()=>{
    const starter=buildRoleRehearsalStarter(input)
    expect(starter).toMatchObject({purpose:'practice-only',role:input.publicRole})
    expect(starter.requirements.length).toBeGreaterThan(0)
    for(const field of ['change','referenceDesign','rubric','jobDescription','publicJobDescription'])expect(starter).not.toHaveProperty(field)
    expect(()=>buildRoleRehearsalStarter({...input,resume:'private'})).toThrow()
    expect(()=>buildRoleRehearsalStarter({...input,approvedPublicInput:false})).toThrow()
    for(const publicJobDescription of ['', '   '])expect(()=>buildRoleRehearsalStarter({...input,publicJobDescription})).toThrow(/bounded public role/)
  })
  it('keeps the hosted Actor schema aligned with runtime input validation',()=>{
    const schema=JSON.parse(readFileSync(new URL('../integrations/apify-role-rehearsal/.actor/input_schema.json',import.meta.url),'utf8'))
    expect(schema.additionalProperties).toBe(false)
    for(const field of ['publicRole','publicJobDescription']) {
      expect(schema.properties[field]).toMatchObject({minLength:1,pattern:'\\S'})
    }
  })
  it('uses only current Apify default store and dataset with explicit runtime',async()=>{
    const fetchImpl=vi.fn().mockResolvedValueOnce(new Response(JSON.stringify(input))).mockResolvedValueOnce(new Response('',{status:200})).mockResolvedValueOnce(new Response('',{status:201}))
    const env={APIFY_IS_AT_HOME:'1',APIFY_DEFAULT_KEY_VALUE_STORE_ID:'fixture123',APIFY_DEFAULT_DATASET_ID:'dataset123',APIFY_TOKEN:'synthetic'}
    expect(await runApifyRoleRehearsal({env,fetchImpl})).toEqual(buildRoleRehearsalStarter(input))
    const [get,put,post]=fetchImpl.mock.calls
    expect(get[0]).toBe('https://api.apify.com/v2/key-value-stores/fixture123/records/INPUT')
    expect(put[0]).toBe('https://api.apify.com/v2/key-value-stores/fixture123/records/OUTPUT')
    expect(put[1].method).toBe('PUT')
    expect(JSON.parse(put[1].body)).toEqual(buildRoleRehearsalStarter(input))
    expect(post[0]).toBe('https://api.apify.com/v2/datasets/dataset123/items')
    expect(post[1].method).toBe('POST')
    expect(JSON.parse(post[1].body)).toEqual(buildRoleRehearsalStarter(input))
    await expect(runApifyRoleRehearsal({env:{},fetchImpl})).rejects.toThrow()
    await expect(runApifyRoleRehearsal({env:{...env,APIFY_DEFAULT_DATASET_ID:'other/path'},fetchImpl})).rejects.toThrow()
    expect(fetchImpl).toHaveBeenCalledTimes(3)
  })
})

describe('Actor MCP result contract',()=>{
  it('declares the exact public starter keys for default dataset discovery',()=>{
    const actor=JSON.parse(readFileSync(new URL('../integrations/apify-role-rehearsal/.actor/actor.json',import.meta.url),'utf8'))
    expect(actor.storages.dataset).toBe('./dataset_schema.json')
    const schema=JSON.parse(readFileSync(new URL('../integrations/apify-role-rehearsal/.actor/dataset_schema.json',import.meta.url),'utf8'))
    const result=buildRoleRehearsalStarter(input)
    expect(schema.fields.additionalProperties).toBe(false)
    expect(Object.keys(schema.fields.properties).sort()).toEqual(Object.keys(result).sort())
    expect(schema.fields.required.sort()).toEqual(Object.keys(result).sort())
    for(const [key,value] of Object.entries(result)){
      expect(schema.fields.properties[key].type).toBe(Array.isArray(value)?'array':typeof value)
    }
    expect(schema.fields.properties.requirements.items.required.sort()).toEqual(['id','text'])
  })
  it('fails closed on invalid input or dataset-write failure without retries',async()=>{
    const env={APIFY_IS_AT_HOME:'1',APIFY_DEFAULT_KEY_VALUE_STORE_ID:'fixture123',APIFY_DEFAULT_DATASET_ID:'dataset123',APIFY_TOKEN:'synthetic'}
    const invalid=vi.fn().mockResolvedValue(new Response(JSON.stringify({...input,approvedPublicInput:false})))
    await expect(runApifyRoleRehearsal({env,fetchImpl:invalid})).rejects.toThrow()
    expect(invalid).toHaveBeenCalledTimes(1)
    const fail=vi.fn().mockResolvedValueOnce(new Response(JSON.stringify(input))).mockResolvedValueOnce(new Response('',{status:200})).mockResolvedValueOnce(new Response('',{status:503}))
    await expect(runApifyRoleRehearsal({env,fetchImpl:fail})).rejects.toThrow(/storage request failed/)
    expect(fail).toHaveBeenCalledTimes(3)
  })
})

it('bounds streamed Actor input without a trusted content-length and cancels before writing',async()=>{
  let chunks=0
  const cancelled=vi.fn()
  const stream=new ReadableStream({
    pull(controller){
      chunks++
      if(chunks>25){controller.close();return}
      controller.enqueue(new Uint8Array(10_001))
    },
    cancel:cancelled,
  })
  const fetchImpl=vi.fn(async()=>new Response(stream,{headers:{'content-length':'1'}}))
  const env={APIFY_IS_AT_HOME:'1',APIFY_DEFAULT_KEY_VALUE_STORE_ID:'fixture123',APIFY_DEFAULT_DATASET_ID:'dataset123',APIFY_TOKEN:'synthetic'}
  await expect(runApifyRoleRehearsal({env,fetchImpl})).rejects.toThrow(/Actor input too large/)
  expect(chunks).toBeLessThan(6)
  expect(cancelled).toHaveBeenCalled()
  expect(fetchImpl).toHaveBeenCalledTimes(1)
})
