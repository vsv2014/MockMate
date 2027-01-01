import { afterEach, describe, expect, it, vi } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { createPartnerStoreFile } from '../partnerStore.js'
import { createDurableAgentCallLedger, createDurableSproutsLedger } from './durableLedgers.js'
import { createSproutsJobsService } from './sproutsJobsService.js'
import { createAgentCallPilot } from './agentCallPilot.js'

const dirs = []
function freshStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mockmate-ledgers-'))
  dirs.push(dir)
  return { dir, store: createPartnerStoreFile(dir) }
}
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } })
const meeting = { purpose: 'mock-interview', participantConsent: true, providerDisclosure: true, meetingUrl: 'https://meet.google.com/abc-defg-hij' }

describe('durable SproutsData ledger with the real service', () => {
  it('quotes, reserves, dispatches and settles in durable storage, surviving restart', async () => {
    const { dir, store } = freshStore()
    await store.upsertPartnerEntitlement({
      provider: 'sproutsdata', userId: 'user-a', rightsApproved: true,
      authorized: true, maxUnits: 1000, budgetUnits: 1000,
    })
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(json({ operation: 'search', basis: 'page', usd: '0.00500', covered: true }))
      .mockResolvedValueOnce(json({
        has_more: true,
        results: [{ category: 'job_opening', id: 'fixture-1' }, { category: 'job_opening', id: 'fixture-2' }],
        meta: { charged_usd: '0.00500' },
      }))
    const service = createSproutsJobsService({
      enabled: true, apiKey: 'synthetic-key', ledger: createDurableSproutsLedger(store), fetchImpl,
    })
    expect(await service.search('user-a', { publicRole: 'Backend Engineer', consent: true }))
      .toEqual({ provider: 'sproutsdata', resultCount: 2, hasMore: true })
    await store.close()

    const reopened = createPartnerStoreFile(dir)
    const rows = JSON.parse(fs.readFileSync(path.join(dir, 'partner-db.json'), 'utf8')).reservations
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ userId: 'user-a', state: 'settled', settledUnits: 500, units: 500 })
    // A fresh user whose per-search cap is below the quote never reaches the
    // paid search call.
    await reopened.upsertPartnerEntitlement({
      provider: 'sproutsdata', userId: 'user-b', rightsApproved: true,
      authorized: true, maxUnits: 100, budgetUnits: 100,
    })
    const quoteOnlyFetch = vi.fn(async () => json({ operation: 'search', basis: 'page', usd: '0.00500', covered: true }))
    const capped = createSproutsJobsService({
      enabled: true, apiKey: 'synthetic-key', ledger: createDurableSproutsLedger(reopened), fetchImpl: quoteOnlyFetch,
    })
    await expect(capped.search('user-b', { publicRole: 'Designer', consent: true }))
      .rejects.toMatchObject({ status: 402 })
    expect(quoteOnlyFetch).toHaveBeenCalledTimes(1)
    await reopened.close()
  })

  it('leaves an uncertain durable row (never refunds) when the paid response is lost', async () => {
    const { dir, store } = freshStore()
    await store.upsertPartnerEntitlement({
      provider: 'sproutsdata', userId: 'user-a', rightsApproved: true, authorized: true, maxUnits: 1000,
    })
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(json({ operation: 'search', basis: 'page', usd: '0.00500', covered: true }))
      .mockRejectedValueOnce(new Error('response lost'))
    const service = createSproutsJobsService({
      enabled: true, apiKey: 'synthetic-key', ledger: createDurableSproutsLedger(store), fetchImpl,
    })
    await expect(service.search('user-a', { publicRole: 'Backend Engineer', consent: true }))
      .rejects.toThrow(/reconciliation/)
    const persisted = JSON.parse(fs.readFileSync(path.join(dir, 'partner-db.json'), 'utf8'))
    expect(persisted.reservations[0].state).toBe('uncertain')
    await store.close()
  })
})

describe('durable AgentCall ledger with the real pilot', () => {
  it('runs start/status/end against durable rows and resumes after restart', async () => {
    const { dir, store } = freshStore()
    const transport = {
      start: vi.fn(async () => ({ callId: 'call-durable-1', status: 'bot_joining' })),
      status: vi.fn(async () => ({ callId: 'call-durable-1', status: 'bot_ready' })),
      end: vi.fn(async () => ({ callId: 'call-durable-1', status: 'ended' })),
    }
    const pilot = createAgentCallPilot({
      enabled: true,
      ledger: createDurableAgentCallLedger(store),
      transport,
      isCurrentOwner: id => id === 'owner-a',
    })
    expect(await pilot.start('owner-a', 'practice-durable', meeting))
      .toEqual({ practiceId: 'practice-durable', status: 'bot_joining' })
    await store.close()

    const reopened = createPartnerStoreFile(dir)
    const pilot2 = createAgentCallPilot({
      enabled: true,
      ledger: createDurableAgentCallLedger(reopened),
      transport,
      isCurrentOwner: id => id === 'owner-a',
    })
    expect(await pilot2.status('owner-a', 'practice-durable'))
      .toEqual({ practiceId: 'practice-durable', status: 'bot_ready' })
    expect(await pilot2.end('owner-a', 'practice-durable'))
      .toMatchObject({ status: 'ended', providerEndConfirmed: true })
    const row = await reopened.getAgentCallPractice({ ownerId: 'owner-a', practiceId: 'practice-durable' })
    expect(row).toMatchObject({ state: 'ended', callId: 'call-durable-1' })
    expect(JSON.stringify(row)).not.toMatch(/meet\.google|meetingUrl/)
    await reopened.close()
  })
})
