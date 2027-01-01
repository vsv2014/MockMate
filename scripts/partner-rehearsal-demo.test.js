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
  })
  it('uses only current Apify default store INPUT/OUTPUT with explicit runtime',async()=>{
    const fetchImpl=vi.fn().mockResolvedValueOnce(new Response(JSON.stringify(input))).mockResolvedValueOnce(new Response('',{status:200}))
    const env={APIFY_IS_AT_HOME:'1',APIFY_DEFAULT_KEY_VALUE_STORE_ID:'fixture123',APIFY_TOKEN:'synthetic'}
    expect(await runApifyRoleRehearsal({env,fetchImpl})).toEqual(buildRoleRehearsalStarter(input))
    const [get,put]=fetchImpl.mock.calls
    expect(get[0]).toBe('https://api.apify.com/v2/key-value-stores/fixture123/records/INPUT')
    expect(put[0]).toBe('https://api.apify.com/v2/key-value-stores/fixture123/records/OUTPUT')
    expect(put[1].method).toBe('PUT')
    expect(JSON.parse(put[1].body)).toEqual(buildRoleRehearsalStarter(input))
    await expect(runApifyRoleRehearsal({env:{},fetchImpl})).rejects.toThrow()
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })
})
