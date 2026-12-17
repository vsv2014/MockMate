import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createSessionStoreBridge } from '../../electron/session-store-bridge.cjs'
import { loadSessionsAsync, getSessionAsync, replaceSavedEvaluationAsync, saveSessionAsync } from '../history.js'
import { createRehearsal, advance, rehearsalReport, transcriptFor } from '../../shared/rehearsal/engine.js'
import { activeAccountScope } from './accountScope.js'

let request, local, scopes
beforeEach(() => {
  local=new Map(); scopes=new Map()
  vi.stubGlobal('localStorage',{ getItem:key => local.get(key) ?? null,setItem:(key,value) => local.set(key,String(value)),removeItem:key => local.delete(key) })
  vi.stubGlobal('sessionStorage',{ getItem:key => scopes.get(key) ?? null,setItem:(key,value) => scopes.set(key,value),removeItem:key => scopes.delete(key) })
  request=vi.fn(async ({op}) => op==='status' ? { enabled:true } : op==='import' ? { enabled:true,ok:true,value:{ verified:true } } : op==='get' ? { enabled:true,ok:true,value:null } : { enabled:true,ok:true,value:{ sessions:[],total:0 } })
  vi.stubGlobal('window',{ electronAPI:{ sessionStore:{ request } } })
})
afterEach(() => vi.unstubAllGlobals())
describe('desktop SQLite adapter boundary', () => {
  it('uses the raw legacy array without calling the age/pruning reader or deleting source', async () => {
    const raw=JSON.stringify([{ id:'old',ts:1,transcript:[],report:{ overallScore:null } }])
    local.set('mm-sessions::guest',raw)
    await loadSessionsAsync()
    const imported=request.mock.calls.find(([arg]) => arg.op==='import')?.[0]
    expect(imported.raw).toBe(raw)
    expect(local.get('mm-sessions::guest')).toBe(raw)
  })
  it('does not downgrade a failed SQLite save into a localStorage write', async () => {
    request.mockImplementation(async ({op}) => op==='status' ? { enabled:true } : op==='save' ? { enabled:true,ok:false,code:'disk_full' } : { enabled:true,ok:true,value:null })
    expect(await saveSessionAsync({ runId:'sqlite-run',report:{ overallScore:80 },transcript:[] })).toBeNull()
    expect(local.has('mm-sessions::guest')).toBe(false)
  })
  it('does not write an old-account request after scope changes during the status await', async () => {
    request.mockImplementation(async () => { scopes.set('mm-active-account-scope','new-account'); return { enabled:true } })
    expect(activeAccountScope()).toBe('guest')
    expect(await saveSessionAsync({ runId:'old',report:{ overallScore:1 } })).toBeNull()
    expect(request).toHaveBeenCalledTimes(1)
  })

  it.each(['status', 'get'])('does not save a cancelled report after a pending SQLite %s request', async delayedOp => {
    scopes.set('mm-active-account-scope', `cancelled-solo-${delayedOp}`)
    const entered = Promise.withResolvers()
    const resume = Promise.withResolvers()
    let current = true
    request.mockImplementation(async ({ op }) => {
      if (op === delayedOp) {
        entered.resolve()
        await resume.promise
      }
      return { enabled: true, ok: true, value: op === 'save' ? { id: 'cancelled-solo' } : null }
    })

    const pending = saveSessionAsync({ runId: 'cancelled-solo', report: { overallScore: 80 } }, { canCommit: () => current })
    await entered.promise
    current = false
    resume.resolve()

    await expect(pending).resolves.toBeNull()
    expect(request.mock.calls.map(([args]) => args.op)).not.toContain('save')
  })

  it('returns the authoritative committed rehearsal even if cancellation happens before the SQLite acknowledgement', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'mockmate-rehearsal-cancel-'))
    const bridge = createSessionStoreBridge({
      directory,
      safeStorage: { isEncryptionAvailable: () => true, encryptString: value => Buffer.from(value) },
    })
    scopes.set('mm-active-account-scope','rehearsal-owner')
    const scope = activeAccountScope()
    const initial = createRehearsal('rehearsal_cancel_boundary','equipment-loans')
    const next = advance(initial,'')
    const args = (r,expected) => ({ runId:r.id, rehearsalExpectedRevision:expected, report:rehearsalReport(r),transcript:transcriptFor(r) })
    const written = Promise.withResolvers(), ack = Promise.withResolvers()
    let current = true, delayAck = false
    request.mockImplementation(async payload => {
      if (payload.op === 'status') return { enabled: true }
      try {
        const value = await bridge.request(payload)
        if(delayAck && payload.op === 'save'){written.resolve();await ack.promise}
        return { ok: true, value }
      } catch (error) { return { ok: false, code: error.message } }
    })
    try {
      expect(await saveSessionAsync(args(initial,null))).not.toBeNull()
      delayAck=true
      const pending=saveSessionAsync(args(next,0),{canCommit:()=>current})
      await written.promise
      current=false
      expect((await bridge.request({op:'get',scope,runId:initial.id})).report.rehearsal).toEqual(next)
      ack.resolve()
      expect((await pending).report.rehearsal).toEqual(next)
      expect((await getSessionAsync(initial.id)).report.rehearsal).toEqual(next)
      expect(await bridge.request({op:'get',scope:'other-owner',runId:initial.id})).toBeNull()
    } finally {
      ack.resolve()
      await bridge.close()
      rmSync(directory,{recursive:true,force:true})
    }
  })

  it('does not recreate a SQLite session deleted immediately before its evaluation write', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'mockmate-retry-delete-'))
    const bridge = createSessionStoreBridge({
      directory,
      safeStorage: { isEncryptionAvailable: () => true, encryptString: value => Buffer.from(value) },
    })
    const scope = activeAccountScope()
    const runId = 'deleted-during-score'
    const transcript = [{ role: 'candidate', text: 'Synthetic practice response' }]

    try {
      await bridge.request({ op: 'save', scope, entry: {
        id: runId, ts: 100, mode: 'live', captureStatus: 'captured', evaluationStatus: 'failed', transcript,
      } })
      request.mockImplementation(async payload => {
        if (payload.op === 'status') return { enabled: true }
        if (payload.op === 'save' || payload.op === 'replace-evaluation') {
          await bridge.request({ op: 'delete', scope, runId })
        }
        try { return { ok: true, value: await bridge.request(payload) } }
        catch (error) { return { ok: false, code: error.message } }
      })

      const result = await replaceSavedEvaluationAsync(runId, { overallScore: 82 }, { expectedTranscript: transcript })
        .catch(error => error)
      expect(await bridge.request({ op: 'get', scope, runId })).toBeNull()
      expect(result).toMatchObject({ message: 'Saved session is no longer available' })
    } finally {
      await bridge.close()
      rmSync(directory, { recursive: true, force: true })
    }
  })
})
