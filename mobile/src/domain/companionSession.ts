import { companionStorageKey, isValidCompanionId } from '../../../shared/contracts/companion.js'

export type CompanionIdStorage = {
  getItemAsync(key: string): Promise<string | null>
  setItemAsync(key: string, value: string): Promise<void>
  deleteItemAsync(key: string): Promise<void>
}

function storageKey(ownerId: string) {
  return companionStorageKey(ownerId)
}

/**
 * Keeps only the account-bound opaque server ID in OS-backed secure storage. The
 * pairing code is never persisted, and account-scoped keys prevent cross-account
 * recovery on a shared device.
 */
export class CompanionSessionStore {
  constructor(private readonly storage: CompanionIdStorage) {}

  async load(ownerId: string): Promise<string> {
    const key = storageKey(ownerId)
    const value = await this.storage.getItemAsync(key)
    const id = String(value || '').trim()
    if (!id) return ''
    if (isValidCompanionId(id)) return id
    await this.storage.deleteItemAsync(key).catch(() => {})
    return ''
  }

  async save(ownerId: string, companionId: string): Promise<void> {
    const id = String(companionId || '').trim()
    if (!isValidCompanionId(id)) throw new Error('Invalid phone-companion ID.')
    await this.storage.setItemAsync(storageKey(ownerId), id)
  }

  async clear(ownerId: string): Promise<void> {
    await this.storage.deleteItemAsync(storageKey(ownerId))
  }
}

export type CompanionCleanupResult = {
  relayStopped: boolean
  companionIdCleared: boolean
  /** Account logout also reports recovery-owner key removal; relay-only cleanup omits it. */
  ownerIdCleared?: boolean
}

/**
 * Make Stop/sign-out best-effort on the network but unconditional locally: even
 * when the relay DELETE fails, clear the device's saved ID and let the relay TTL
 * (or desktop cleanup) remove any unreachable server record.
 */
export async function stopAndClearCompanion(
  companionId: string,
  stopRelay: (id: string) => Promise<unknown>,
  clearStoredId: () => Promise<boolean>,
): Promise<CompanionCleanupResult> {
  let relayStopped = !companionId
  if (companionId) {
    try {
      await stopRelay(companionId)
      relayStopped = true
    } catch (error) {
      relayStopped = Boolean(error && typeof error === 'object' && 'status' in error && error.status === 404)
    }
  }

  let companionIdCleared = false
  try { companionIdCleared = await clearStoredId() } catch { /* local sign-out must continue */ }
  return { relayStopped, companionIdCleared }
}
