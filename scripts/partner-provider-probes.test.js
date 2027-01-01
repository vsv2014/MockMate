import { describe, expect, it, vi } from 'vitest'
import { practiceMeetingPlatform, startAgentCallPractice, agentCallPracticeStatus, endAgentCallPractice, probeSproutsSearch, probeSproutsCompanyLookup } from './partner-provider-probes.mjs'

const json = (body, status=200) => new Response(JSON.stringify(body), {status,headers:{'Content-Type':'application/json'}})
const permit = fetchImpl => ({authorized:true, apiKey:'synthetic-test-key', fetchImpl})
const meeting = {purpose:'mock-interview',participantConsent:true,providerDisclosure:true,meetingUrl:'https://meet.google.com/abc-defg-hij'}
describe('developer-only AgentCall control-plane probe', () => {
  it('rejects unapproved calls, untrusted hosts and unconsented/non-practice contexts before fetch', async () => {
    const fetchImpl=vi.fn()
    for (const bad of [{...meeting,participantConsent:false},{...meeting,purpose:'real-interview'},{...meeting,meetingUrl:'https://meet.google.com.evil.test/abc-defg-hij'},{...meeting,meetingUrl:'https://user@meet.google.com/abc-defg-hij'}]) {
      await expect(startAgentCallPractice(bad,permit(fetchImpl))).rejects.toThrow()
    }
    await expect(startAgentCallPractice(meeting,{...permit(fetchImpl),authorized:false})).rejects.toThrow()
    expect(fetchImpl).not.toHaveBeenCalled()
  })
  it('allows only reviewed link shapes and uses a visible bounded direct-mode bot', async () => {
    expect(practiceMeetingPlatform('https://teams.microsoft.com/l/meetup-join/example')).toBe('teams')
    expect(practiceMeetingPlatform('https://us02web.zoom.us/j/123456789?pwd=example')).toBe('zoom')
    const fetchImpl=vi.fn(async()=>json({call_id:'call-fixture',status:'bot_joining',call_token:'never-return'},201))
    const result=await startAgentCallPractice(meeting,permit(fetchImpl))
    expect(result).toEqual({callId:'call-fixture',provider:'agentcall',platform:'meet',status:'bot_joining'})
    const [url,opts]=fetchImpl.mock.calls[0];const body=JSON.parse(opts.body)
    expect(url).toBe('https://api.agentcall.dev/v1/calls')
    expect(opts.headers.Authorization).toBe('Bearer synthetic-test-key')
    expect(opts.redirect).toBe('error')
    expect(body).toMatchObject({mode:'audio',voice_strategy:'direct',max_duration:900000,transcription:true,disclosure:{enabled:true}})
    expect(body).not.toHaveProperty('webhook_url')
  })
  it('confirms end status after conflict and does not falsely report cleanup', async () => {
    const fetchImpl=vi.fn().mockResolvedValueOnce(json({error:'already ended'},409)).mockResolvedValueOnce(json({call_id:'call-fixture',status:'ended'}))
    expect(await endAgentCallPractice('call-fixture',permit(fetchImpl))).toEqual({callId:'call-fixture',status:'ended'})
    expect(fetchImpl.mock.calls.map(c=>[c[0],c[1].method||'GET'])).toEqual([['https://api.agentcall.dev/v1/calls/call-fixture','DELETE'],['https://api.agentcall.dev/v1/calls/call-fixture','GET']])
    const still=vi.fn().mockResolvedValueOnce(json({},409)).mockResolvedValueOnce(json({call_id:'call-fixture',status:'bot_ready'}))
    await expect(endAgentCallPractice('call-fixture',permit(still))).rejects.toThrow(/not confirmed/)
    await expect(agentCallPracticeStatus('call-../secret',permit(still))).rejects.toThrow()
  })
  it('does not retry a failed paid start or expose remote diagnostic data', async () => {
    const fetchImpl=vi.fn().mockRejectedValue(new Error('secret'))
    await expect(startAgentCallPractice(meeting,permit(fetchImpl))).rejects.toThrow(/Do not automatically retry/)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })
})
describe('developer-only SproutsData acceptance probe', () => {
  it('uses a server-side key, approved search category and capped results; emits aggregate counts only', async () => {
    const fetchImpl=vi.fn(async()=>json({results:[{id:'fixture',category:'job_opening',secret:'private record'}],has_more:false,meta:{credits_charged:0.5,charged_usd:'0.005'}}))
    const result=await probeSproutsSearch({category:'job_opening',publicQuery:'backend engineer Hyderabad'},permit(fetchImpl))
    expect(result).toEqual({category:'job_opening',resultCount:1,hasMore:false,creditsCharged:0.5,chargedUsd:'0.005'})
    const [url,opts]=fetchImpl.mock.calls[0]
    expect(url).toBe('https://api.sproutsdata.ai/v1/search')
    expect(opts.headers['X-API-Key']).toBe('synthetic-test-key')
    expect(opts.headers).not.toHaveProperty('Origin')
    expect(JSON.parse(opts.body)).toMatchObject({mode:'fast',limit:5})
  })
  it('preserves found:false and does not infer or redistribute a missing company', async () => {
    const fetchImpl=vi.fn(async()=>json({results:[{id:'example.test',found:false,matches:[]}],meta:{credits_charged:0,charged_usd:'0'}}))
    expect(await probeSproutsCompanyLookup({publicDomain:'example.test'},permit(fetchImpl))).toEqual({found:false,creditsCharged:0,chargedUsd:'0'})
    await expect(probeSproutsSearch({category:'person',publicQuery:'someone'},permit(fetchImpl))).rejects.toThrow()
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })
  it('fails closed on omitted cost, authorization and unexpected rows; no retry', async () => {
    const fetchImpl=vi.fn(async()=>json({results:[]}))
    await expect(probeSproutsSearch({category:'company',publicQuery:'example'},permit(fetchImpl))).rejects.toThrow(/cost/)
    await expect(probeSproutsSearch({category:'company',publicQuery:'example'},{...permit(fetchImpl),authorized:false})).rejects.toThrow()
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })
})
