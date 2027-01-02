export const OPEN_SUBSCRIPTION_STATUSES = new Set([
  'created', 'authenticated', 'active', 'pending', 'halted', 'paused',
])
export const CLOSED_SUBSCRIPTION_STATUSES = new Set(['cancelled', 'completed', 'expired'])
export const SUBSCRIPTION_PAGE_SIZE = 100
export const LOCAL_SUBSCRIPTION_PAGE_SIZE = 1000
export const MAX_SUBSCRIPTION_PAGES = 100

export function isOpenSubscription(subscription) {
  return OPEN_SUBSCRIPTION_STATUSES.has(subscription?.status)
}

export function isClosedSubscription(subscription) {
  return CLOSED_SUBSCRIPTION_STATUSES.has(subscription?.status)
}

function reconciliationError(message, code = 'subscription_reconciliation_incomplete') {
  return Object.assign(new Error(message), { status: 502, code })
}

/** Read every local subscription page; a capped list is not a complete ledger. */
export async function listAllLocalSubscriptions(store, userId) {
  const records = []
  const seenCursors = new Set()
  let before = null
  for (let page = 0; page < MAX_SUBSCRIPTION_PAGES; page += 1) {
    const batch = await store.listCommercialRecords({
      kind: 'subscription', userId: String(userId), limit: LOCAL_SUBSCRIPTION_PAGE_SIZE,
      ...(before ? { before } : {}),
    })
    if (!Array.isArray(batch)) throw reconciliationError('Subscription ledger returned an invalid page')
    records.push(...batch)
    if (batch.length < LOCAL_SUBSCRIPTION_PAGE_SIZE) return records
    const last = batch.at(-1)
    const cursor = `${last?.id}|${last?.createdAt}`
    if (!last?.id || !last?.createdAt || seenCursors.has(cursor)) {
      throw reconciliationError('Subscription ledger cursor did not advance')
    }
    seenCursors.add(cursor)
    before = { id: String(last.id), createdAt: last.createdAt }
  }
  throw reconciliationError('Subscription ledger exceeded the reconciliation page limit')
}

/**
 * Razorpay's subscription list uses skip/count pages. Do not invent a cursor
 * contract: a full final page at the safety limit is an incomplete result and
 * must fail closed instead of being mistaken for an empty subscription set.
 */
export async function listProviderSubscriptions(request) {
  const subscriptions = []
  for (let page = 0; page < MAX_SUBSCRIPTION_PAGES; page += 1) {
    const skip = page * SUBSCRIPTION_PAGE_SIZE
    const data = await request(`/subscriptions?count=${SUBSCRIPTION_PAGE_SIZE}&skip=${skip}`)
    if (!data || !Array.isArray(data.items)) {
      throw reconciliationError('Razorpay returned an invalid subscription list')
    }
    subscriptions.push(...data.items)
    if (data.items.length < SUBSCRIPTION_PAGE_SIZE) return subscriptions
  }
  throw reconciliationError('Razorpay subscription list exceeded the reconciliation page limit')
}

/** Include provider rows attributable by notes or by an existing local record. */
export function ownedProviderSubscriptions(providerSubscriptions, localRecords, userId) {
  const knownIds = new Set(localRecords.map(record => String(record.data?.providerEventId || '')))
  return providerSubscriptions.filter(subscription => {
    const notedOwner = String(subscription?.notes?.mockmateUserId || '')
    return (notedOwner && notedOwner === String(userId)) || knownIds.has(String(subscription?.id || ''))
  })
}

export async function reconcileUserSubscriptions({ store, userId, request }) {
  const [local, provider] = await Promise.all([
    listAllLocalSubscriptions(store, userId),
    listProviderSubscriptions(request),
  ])
  const owned = ownedProviderSubscriptions(provider, local, userId)
  return { local, provider, owned, open: owned.filter(isOpenSubscription) }
}
