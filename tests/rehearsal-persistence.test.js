import { describe,it,expect } from 'vitest'
import { createRequire } from 'node:module'
import { mkdtempSync,rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { createRehearsal,advance,rehearsalReport,transcriptFor,saveDraft } from '../shared/rehearsal/engine.js'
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
