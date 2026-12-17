import { describe, expect, it, vi } from 'vitest'
import { CompanionSessionStore, stopAndClearCompanion, type CompanionIdStorage } from './companionSession'

class MemoryStorage implements CompanionIdStorage {
  readonly values = new Map<string, string>()
  async getItemAsync(key: string) { return this.values.get(key) ?? null }
  async setItemAsync(key: string, value: string) { this.values.set(key, value) }
  async deleteItemAsync(key: string) { this.values.delete(key) }
}

const ownerA = '64f000000000000000000001'
const ownerB = '64f000000000000000000002'
const companionId = '64f000000000000000000010'

describe('secure phone-companion session recovery', () => {
  it('restores a paired session only for the account that saved it', async () => {
    const storage = new MemoryStorage()
    const sessions = new CompanionSessionStore(storage)

    await sessions.save(ownerA, companionId)

    expect(await sessions.load(ownerA)).toBe(companionId)
    expect(await sessions.load(ownerB)).toBe('')
    expect([...storage.values.values()]).toEqual([companionId])
  })

  it('clears only the selected account and never persists the one-time code', async () => {
    const storage = new MemoryStorage()
    const sessions = new CompanionSessionStore(storage)
    await sessions.save(ownerA, companionId)
    await sessions.save(ownerB, '64f000000000000000000011')

    await sessions.clear(ownerA)

    expect(await sessions.load(ownerA)).toBe('')
    expect(await sessions.load(ownerB)).toBe('64f000000000000000000011')
    expect([...storage.values.values()]).not.toContain('ABCD-EFGH-JK23')
  })

  it('removes corrupt or stale IDs and rejects invalid IDs when saving', async () => {
    const storage = new MemoryStorage()
    const sessions = new CompanionSessionStore(storage)
    await storage.setItemAsync(`mockmate.phone-companion.id.${ownerA}`, 'not-an-object-id')

    expect(await sessions.load(ownerA)).toBe('')
    await expect(sessions.save(ownerA, 'not-an-object-id')).rejects.toThrow('Invalid phone-companion ID')
    await expect(sessions.load('')).rejects.toThrow('A valid account is required')
  })

  it('stops the relay and clears its stored ID', async () => {
    const stopRelay = vi.fn(async (_id: string) => ({ ok: true }))
    const clearStoredId = vi.fn(async () => true)

    await expect(stopAndClearCompanion(companionId, stopRelay, clearStoredId)).resolves.toEqual({
      relayStopped: true,
      companionIdCleared: true,
    })
    expect(stopRelay).toHaveBeenCalledWith(companionId)
    expect(clearStoredId).toHaveBeenCalledOnce()
  })

  it('clears local state after network failure and recognizes an already-ended relay', async () => {
    const networkFailure = Object.assign(new Error('offline'), { status: 0 })
    const stopRelay = vi.fn(async (_id: string) => { throw networkFailure })
    const clearStoredId = vi.fn(async () => true)

    await expect(stopAndClearCompanion(companionId, stopRelay, clearStoredId)).resolves.toEqual({
      relayStopped: false,
      companionIdCleared: true,
    })
    expect(clearStoredId).toHaveBeenCalledOnce()

    const missing = Object.assign(new Error('already stopped'), { status: 404 })
    await expect(stopAndClearCompanion(companionId, async () => { throw missing }, async () => true)).resolves.toEqual({
      relayStopped: true,
      companionIdCleared: true,
    })
  })

  it('still reports relay cleanup when secure-storage deletion fails', async () => {
    await expect(stopAndClearCompanion(
      companionId,
      async () => ({ ok: true }),
      async () => { throw new Error('secure storage unavailable') },
    )).resolves.toEqual({ relayStopped: true, companionIdCleared: false })
  })
})
