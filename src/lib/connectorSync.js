import { applyApprovedRemoteUpdate } from './connectedSources'

// Returns the acknowledged count, or null when the caller must stop this pass.
// The request throws on a rejected acknowledgement. Each caller owns its transport.
export async function applyConnectorSyncUpdates(updates, { canCommit, request, onFailure, onFailureReported }) {
  let applied = 0
  for (const update of updates) {
    if (!canCommit()) return null
    try {
      const outcome = await applyApprovedRemoteUpdate(update, { canCommit })
      if (outcome.deferred || !canCommit()) return null
      await request({ op: 'sync-ack', importId: update.importId, sha256: update.sha256 })
      applied += 1
    } catch (error) {
      if (!canCommit()) return null
      if (error?.code === 'source_sync_superseded') continue
      onFailure?.(error, update.importId)
      await request({ op: 'sync-apply-failed', importId: update.importId, sha256: update.sha256 }).catch(() => {})
      onFailureReported?.()
    }
  }
  return applied
}
