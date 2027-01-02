import crypto from 'node:crypto'
import { Router } from 'express'
import { requireAuth } from '../middleware/auth.js'
import { store } from '../store.js'
import { resolveCheckout, planForProviderPriceId } from '../checkoutPlans.js'
import { getCreditPack, parseCreditPacks } from '../commercial.js'
import { activateCreditPurchase, checkoutAttribution, recordRefund, recordSettlement } from '../commercialService.js'
import {
  isClosedSubscription, isOpenSubscription, listAllLocalSubscriptions, reconcileUserSubscriptions,
} from '../razorpaySubscriptionUtils.js'
import { cancelResponse, readBoundedJSON } from '../../../shared/transport/httpCore.js'

const router = Router()
const API_BASE = 'https://api.razorpay.com/v1'
const subscriptionRecordId = id => `subscription:razorpay:${id}`

function configured() {
  return Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET)
}

async function razorpayRequest(path, { method = 'GET', body, request = fetch } = {}) {
  if (!configured()) throw Object.assign(new Error('Razorpay is not configured'), { status: 501 })
  const response = await request(`${API_BASE}${path}`, {
    method,
    headers: {
      Authorization: `Basic ${Buffer.from(`${process.env.RAZORPAY_KEY_ID}:${process.env.RAZORPAY_KEY_SECRET}`).toString('base64')}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(10_000),
  })
  try {
    const data = await readBoundedJSON(response, 1024 * 1024)
    if (!response.ok) throw Object.assign(new Error('Razorpay request failed'), { status: 502 })
    return data
  } catch (error) {
    if (error?.status === 502) throw error
    throw Object.assign(new Error('Razorpay request failed'), { status: 502, cause: error })
  } finally { await cancelResponse(response) }
}

export function verifyRazorpaySignature(rawBody, signature, secret = process.env.RAZORPAY_WEBHOOK_SECRET) {
  if (!secret || !signature || !Buffer.isBuffer(rawBody)) return false
  const expected = crypto.createHmac('sha256', String(secret)).update(rawBody).digest('hex')
  const supplied = String(signature)
  if (!/^[a-f0-9]{64}$/i.test(supplied)) return false
  const a = Buffer.from(expected, 'hex'); const b = Buffer.from(supplied.toLowerCase(), 'hex')
  return a.length === b.length && crypto.timingSafeEqual(a, b)
}

async function activateOrder(order, payment) {
  if (!order?.id || order.status !== 'paid') return { activated: false, reason: 'order_not_paid' }
  const notes = order.notes || {}
  const pack = getCreditPack(parseCreditPacks(process.env, 'razorpay'), notes.creditPack)
  if (!pack) throw new Error('Razorpay order references an unknown credit pack')
  if (Number(order.amount) !== pack.amountMinor || String(order.currency || '').toLowerCase() !== pack.currency) {
    throw new Error('Razorpay order amount or currency does not match the credit pack')
  }
  const user = notes.mockmateUserId ? await store().findUserById(notes.mockmateUserId).catch(() => null) : null
  if (user) await activateCreditPurchase({ provider: 'razorpay', eventId: order.id, userId: user.id, pack })
  else console.error(`[razorpay] UNATTRIBUTED paid order ${order.id}: money captured, no account linked, no credits granted. Manual review required (docs/PAYMENT_RECONCILIATION.md).`)
  await recordSettlement({
    provider: 'razorpay', eventId: order.id, userId: user?.id || null,
    purchaseKind: 'credit', currency: pack.currency, grossMinor: pack.amountMinor,
    feesMinor: null, aiCostMinor: null, paymentIntentId: payment?.id || order.payment_id || null,
    checkoutSessionId: order.id, referralCode: notes.referralCode,
  })
  return { activated: Boolean(user), userId: user?.id || null }
}

async function validateChargedSubscription({ userId, current, payment, existing, request }) {
  const mapped = planForProviderPriceId('razorpay', current.plan_id)
  if (!mapped) return { activated: false, reason: 'subscription_price_unknown' }
  let resolved
  try {
    resolved = resolveCheckout({
      provider: 'razorpay', planId: mapped.planId, currency: mapped.currency, interval: mapped.interval,
    })
  } catch {
    return { activated: false, reason: 'subscription_price_unknown' }
  }
  if (current.plan_id !== resolved.priceId) return { activated: false, reason: 'subscription_plan_or_state_mismatch' }
  if (existing?.data?.planId && existing.data.planId !== current.plan_id) {
    return { activated: false, reason: 'subscription_plan_mismatch' }
  }
  if (existing?.data?.mockmatePlan && existing.data.mockmatePlan !== mapped.planId) {
    return { activated: false, reason: 'subscription_entitlement_mismatch' }
  }
  // Legacy rows may lack amount/currency. Never use their presence as permission
  // to skip validation: the server catalog and captured payment are authoritative.
  if (existing?.data?.amountMinor != null && Number(existing.data.amountMinor) !== resolved.amountMinor) {
    return { activated: false, reason: 'subscription_amount_or_currency_mismatch' }
  }
  if (existing?.data?.currency && String(existing.data.currency).toUpperCase() !== resolved.currency) {
    return { activated: false, reason: 'subscription_amount_or_currency_mismatch' }
  }
  if (!['active', 'authenticated'].includes(current.status)) {
    return { activated: false, reason: 'subscription_plan_or_state_mismatch' }
  }

  const reconciliation = await reconcileUserSubscriptions({ store: store(), userId, request })
  const providerCurrent = reconciliation.owned.find(subscription => String(subscription.id) === String(current.id))
  if (!providerCurrent || providerCurrent.plan_id !== current.plan_id
    || providerCurrent.status !== current.status) {
    return { activated: false, reason: 'subscription_reconciliation_incomplete' }
  }
  const otherOpen = reconciliation.open.filter(subscription => String(subscription.id) !== String(current.id))
  if (otherOpen.length) return { activated: false, reason: 'multiple_open_subscriptions' }

  if (!payment?.id || payment.status !== 'captured' || payment.subscription_id !== current.id
    || !Number.isSafeInteger(Number(payment.amount))) {
    return { activated: false, reason: 'payment_not_captured_or_linked' }
  }
  if (Number(payment.amount) !== resolved.amountMinor
    || String(payment.currency || '').toUpperCase() !== resolved.currency) {
    return { activated: false, reason: 'subscription_amount_or_currency_mismatch' }
  }
  return { activated: true, planId: mapped.planId, resolved, reconciliation }
}

async function syncSubscription(eventType, entity, paymentEntity, request) {
  if (!entity?.id) return { activated: false, reason: 'missing_subscription' }
  // Always re-read the subscription. Webhook payloads can be delayed or reordered.
  const current = await request(`/subscriptions/${encodeURIComponent(entity.id)}`)
  if (!current?.id || current.id !== entity.id) throw new Error('Razorpay subscription identity mismatch')
  const recordId = subscriptionRecordId(current.id)
  const existing = await store().getCommercialRecord(recordId)
  const notes = current.notes || existing?.data?.notes || {}
  const userId = notes.mockmateUserId || existing?.userId || null
  if (existing && userId && String(existing.userId) !== String(userId)) {
    throw new Error('Razorpay subscription belongs to another account')
  }
  if (existing?.data?.planId && current.plan_id && existing.data.planId !== current.plan_id) {
    return { activated: false, reason: 'subscription_plan_mismatch', record: existing }
  }
  const data = {
    ...(existing?.data || {}), provider: 'razorpay', providerEventId: current.id,
    planId: current.plan_id || existing?.data?.planId || null,
    status: current.status, paidCount: Number(current.paid_count || 0),
    totalCount: Number(current.total_count || existing?.data?.totalCount || 0),
    currentStart: current.current_start || null, currentEnd: current.current_end || null,
    referralCode: notes.referralCode || existing?.data?.referralCode || null,
  }
  const saved = existing
    ? { record: await store().updateCommercialRecord(recordId, { data }), created: false }
    : await store().putCommercialRecord({ id: recordId, kind: 'subscription', userId, referrerUserId: null, data })
  const record = saved.record
  if (!userId) {
    console.error(`[razorpay] UNATTRIBUTED subscription ${entity.id}: no owner in notes, no plan granted. Manual review required (docs/PAYMENT_RECONCILIATION.md).`)
    return { activated: false, reason: 'subscription_owner_missing', record }
  }
  const user = await store().findUserById(userId).catch(() => null)
  if (!user) {
    console.error(`[razorpay] UNATTRIBUTED subscription ${entity.id}: no account linked, no plan granted. Manual review required (docs/PAYMENT_RECONCILIATION.md).`)
    return { activated: false, reason: 'subscription_owner_missing', record }
  }

  if (eventType === 'subscription.charged') {
    if (!paymentEntity?.id) return { activated: false, reason: 'missing_payment', record }
    const payment = await request(`/payments/${encodeURIComponent(paymentEntity.id)}`)
    if (payment?.id !== paymentEntity.id) return { activated: false, reason: 'payment_identity_mismatch', record }
    const validation = await validateChargedSubscription({ userId: user.id, current, payment, existing, request })
    if (!validation.activated) return { ...validation, record }
    const expiry = current.current_end ? new Date(Number(current.current_end) * 1000).toISOString() : null
    await store().updateUser(user.id, { plan: validation.planId, planExpiry: expiry })
    await recordSettlement({
      provider: 'razorpay', eventId: payment.id, userId: user.id, purchaseKind: 'subscription',
      currency: payment.currency, grossMinor: payment.amount, feesMinor: null, aiCostMinor: null,
      paymentIntentId: payment.id, checkoutSessionId: current.id, referralCode: data.referralCode,
    })
    return { activated: true, userId: user.id, record }
  }

  if (['cancelled', 'completed', 'expired', 'halted'].includes(current.status)) {
    const remaining = await listAllLocalSubscriptions(store(), user.id)
    const anotherActive = remaining.some(row => row.id !== recordId && isOpenSubscription(row.data))
    if (!anotherActive) await store().updateUser(user.id, { plan: 'free', planExpiry: null })
  }
  return { activated: false, reason: 'subscription_state_reconciled', record }
}

async function handleRazorpayRefund(eventType, entity, request) {
  if (!entity?.id) return { refunded: false, reason: 'missing_refund' }
  const refund = await request(`/refunds/${encodeURIComponent(entity.id)}`)
  // created/pending is not settled revenue. Wait for the processed event or a
  // later re-read showing the processor's final state.
  if (refund.status !== 'processed') return { refunded: false, reason: 'refund_not_processed' }
  if (!refund.payment_id) return { refunded: false, reason: 'refund_payment_missing' }
  const payment = await request(`/payments/${encodeURIComponent(refund.payment_id)}`)
  const result = await recordRefund({
    provider: 'razorpay', eventId: refund.id, refundMinor: refund.amount,
    paymentIntentId: refund.payment_id, checkoutSessionId: payment.order_id || null,
  })
  return { refunded: true, ...result }
}

export async function handleRazorpayEvent(event, { request = razorpayRequest } = {}) {
  // Razorpay uses `event`; accept `type` only for backwards-compatible test
  // adapters, never as a substitute for signature verification.
  const eventType = event?.event || event?.type
  if (eventType === 'order.paid') {
    const entity = event.payload?.order?.entity
    if (!entity?.id) return { activated: false, reason: 'missing_order' }
    const order = await request(`/orders/${encodeURIComponent(entity.id)}`)
    return activateOrder(order, event.payload?.payment?.entity)
  }
  if (eventType === 'payment.captured') {
    const paymentId = event.payload?.payment?.entity?.id
    if (!paymentId) return { activated: false, reason: 'missing_payment' }
    const payment = await request(`/payments/${encodeURIComponent(paymentId)}`)
    if (payment.status !== 'captured') return { activated: false, reason: 'payment_not_captured' }
    if (payment.subscription_id) {
      return syncSubscription('subscription.charged', { id: payment.subscription_id }, payment, request)
    }
    if (!payment.order_id) return { activated: false, reason: 'payment_order_missing' }
    const order = await request(`/orders/${encodeURIComponent(payment.order_id)}`)
    return activateOrder(order, payment)
  }
  if (['subscription.activated', 'subscription.charged', 'subscription.pending', 'subscription.cancelled', 'subscription.completed', 'subscription.expired', 'subscription.halted'].includes(eventType)) {
    return syncSubscription(eventType, event.payload?.subscription?.entity, event.payload?.payment?.entity, request)
  }
  if (['refund.created', 'refund.processed', 'refund.failed'].includes(eventType)) {
    return handleRazorpayRefund(eventType, event.payload?.refund?.entity, request)
  }
  return { activated: false, reason: 'unsupported_event' }
}

router.post('/checkout', requireAuth, async (req, res) => {
  if (!configured()) return res.status(501).json({ error: 'Razorpay checkout is not configured on this server.' })
  if (!process.env.RAZORPAY_WEBHOOK_SECRET) return res.status(503).json({ error: 'Razorpay checkout requires a verified webhook secret.' })
  try {
    const pack = getCreditPack(parseCreditPacks(process.env, 'razorpay'), req.body?.pack || req.body?.packId)
    if (!pack) return res.status(404).json({ error: 'That credit pack is not configured.', code: 'CREDIT_PACK_NOT_FOUND' })
    const user = await store().findUserById(req.userId)
    if (!user) return res.status(401).json({ error: 'Account not found' })
    const attribution = await checkoutAttribution({ userId: user.id, referralCode: req.body?.referralCode })
    const order = await razorpayRequest('/orders', {
      method: 'POST',
      body: {
        amount: pack.amountMinor, currency: pack.currency.toUpperCase(),
        receipt: `mm_${crypto.randomBytes(10).toString('hex')}`,
        notes: {
          mockmateUserId: String(user.id), creditPack: pack.id,
          ...(attribution.referralCode ? { referralCode: attribution.referralCode } : {}),
        },
      },
    })
    res.json({
      orderId: order.id, keyId: process.env.RAZORPAY_KEY_ID,
      amount: order.amount, currency: order.currency,
      pack: { id: pack.id, llmCalls: pack.llmCalls, sttSeconds: pack.sttSeconds },
    })
  } catch (error) {
    if (error?.status || ['REFERRAL_NOT_FOUND', 'SELF_REFERRAL'].includes(error?.code)) {
      return res.status(error.status || (error.code === 'SELF_REFERRAL' ? 409 : 400)).json({ error: error.message, code: error.code })
    }
    console.error('[razorpay] checkout:', error.message)
    res.status(502).json({ error: 'Could not start Razorpay checkout.' })
  }
})

async function acquireSubscriptionCheckout(userId) {
  if (typeof store().claimSubscriptionCheckout !== 'function') {
    throw Object.assign(new Error('Subscription checkout locking is unavailable'), { status: 503 })
  }
  const claimId = crypto.randomUUID()
  const result = await store().claimSubscriptionCheckout(userId, {
    claimId, expiresAt: Date.now() + 120_000,
  })
  if (!result?.claimed) {
    throw Object.assign(new Error(result?.reason === 'not_found' ? 'Account not found' : 'A subscription checkout is already in progress'), {
      status: result?.reason === 'not_found' ? 404 : 409,
    })
  }
  return claimId
}

router.post('/subscription/checkout', requireAuth, async (req, res) => {
  if (!configured()) return res.status(501).json({ error: 'Razorpay checkout is not configured on this server.' })
  if (!String(process.env.RAZORPAY_WEBHOOK_SECRET || '').trim()) return res.status(503).json({ error: 'Razorpay subscription checkout requires a verified webhook secret.' })
  // Server-owned resolution: the client chooses the plan, never the price.
  let resolved
  try {
    resolved = resolveCheckout({
      provider: 'razorpay',
      planId: req.body?.planId || req.body?.plan || 'pro',
      currency: req.body?.currency || undefined,
      interval: req.body?.interval || undefined,
    })
  } catch (error) {
    if (!error?.status) console.error('[razorpay] checkout resolution:', error.message)
    return res.status(error.status || 400).json({ error: error.message, code: error.code })
  }
  const planId = resolved.priceId
  // Razorpay needs an explicit cycle count per subscription. Annual plans bill
  // 12 months per cycle, so a repeat count of 5 covers five annual renewals.
  const defaultCount = resolved.interval === 'year' ? 5 : 12
  const totalCount = Number(process.env[`RAZORPAY_SUBSCRIPTION_TOTAL_COUNT_${resolved.interval.toUpperCase()}`]
    || process.env.RAZORPAY_SUBSCRIPTION_TOTAL_COUNT || defaultCount)
  if (!Number.isSafeInteger(totalCount) || totalCount < 1 || totalCount > 1200) {
    return res.status(503).json({ error: 'Razorpay subscription cycle count is invalid.' })
  }
  let checkoutClaim = null
  let createdSubscription = null
  let recordSaved = false
  try {
    const user = await store().findUserById(req.userId)
    if (!user) return res.status(401).json({ error: 'Account not found' })
    checkoutClaim = await acquireSubscriptionCheckout(user.id)
    const reconciliation = await reconcileUserSubscriptions({
      store: store(), userId: user.id, request: razorpayRequest,
    })
    if (reconciliation.open.length || reconciliation.local.some(row => isOpenSubscription(row.data))) {
      return res.status(409).json({ error: 'An active Razorpay subscription already exists or requires reconciliation.' })
    }
    const attribution = await checkoutAttribution({ userId: user.id, referralCode: req.body?.referralCode })
    const subscription = await razorpayRequest('/subscriptions', {
      method: 'POST',
      body: {
        plan_id: planId, total_count: totalCount, quantity: 1, customer_notify: true,
        notes: {
          mockmateUserId: String(user.id),
          mockmatePlan: resolved.planId,
          mockmateCurrency: resolved.currency,
          mockmateInterval: resolved.interval,
          ...(attribution.referralCode ? { referralCode: attribution.referralCode } : {}),
        },
      },
    })
    if (!subscription?.id) throw new Error('Razorpay returned no subscription identity')
    createdSubscription = subscription
    const data = {
      provider: 'razorpay', providerEventId: subscription.id, planId,
      mockmatePlan: resolved.planId, currency: resolved.currency, interval: resolved.interval, amountMinor: resolved.amountMinor,
      status: subscription.status, paidCount: Number(subscription.paid_count || 0), totalCount,
      currentStart: subscription.current_start || null, currentEnd: subscription.current_end || null,
      referralCode: attribution.referralCode || null,
    }
    await store().putCommercialRecord({ id: subscriptionRecordId(subscription.id), kind: 'subscription', userId: user.id, referrerUserId: null, data })
    recordSaved = true
    res.json({
      subscriptionId: subscription.id, keyId: process.env.RAZORPAY_KEY_ID, planId,
      plan: resolved.planId, currency: resolved.currency, interval: resolved.interval,
      amountMinor: resolved.amountMinor, shortUrl: subscription.short_url || null,
    })
  } catch (error) {
    if (createdSubscription?.id && !recordSaved) {
      // Do not leave an untracked billable subscription when the local write fails.
      await razorpayRequest(`/subscriptions/${encodeURIComponent(createdSubscription.id)}/cancel`, { method: 'POST', body: {} }).catch(() => {})
    }
    if (error?.status || ['REFERRAL_NOT_FOUND', 'SELF_REFERRAL'].includes(error?.code)) {
      return res.status(error.status || (error.code === 'SELF_REFERRAL' ? 409 : 400)).json({ error: error.message, code: error.code })
    }
    console.error('[razorpay] subscription checkout:', error.message)
    res.status(502).json({ error: 'Could not start Razorpay subscription checkout.' })
  } finally {
    if (checkoutClaim) {
      await store().releaseSubscriptionCheckout?.(req.userId, checkoutClaim).catch(error => {
        console.error('[razorpay] checkout claim release:', error.message)
      })
    }
  }
})

async function cancelSubscriptionRecord(record) {
  const path = `/subscriptions/${encodeURIComponent(record.data.providerEventId)}`
  let status
  try {
    const result = await razorpayRequest(`${path}/cancel`, { method: 'POST', body: {} })
    status = result.status || 'cancelled'
  } catch (error) {
    // The cancel call can fail because the subscription already closed. Check before giving up.
    const current = await razorpayRequest(path).catch(() => null)
    if (!current || !isClosedSubscription(current)) throw error
    status = current.status
  }
  await store().updateCommercialRecord(record.id, { data: { ...record.data, status } })
  return status
}

router.post('/subscription/cancel', requireAuth, async (req, res) => {
  if (!configured()) return res.status(501).json({ error: 'Razorpay checkout is not configured on this server.' })
  try {
    const user = await store().findUserById(req.userId)
    if (!user) return res.status(401).json({ error: 'Account not found' })
    const records = await listAllLocalSubscriptions(store(), user.id)
    const open = records.filter(row => isOpenSubscription(row.data) && row.data?.providerEventId)
    if (!open.length) return res.status(404).json({ error: 'No active Razorpay subscription was found.' })
    let status = 'cancelled'
    for (const record of open) status = await cancelSubscriptionRecord(record)
    await store().updateUser(user.id, { plan: 'free', planExpiry: null })
    res.json({ ok: true, status, cancelled: open.length })
  } catch (error) {
    console.error('[razorpay] subscription cancel:', error.message)
    res.status(502).json({ error: 'Could not cancel the Razorpay subscription.' })
  }
})

/**
 * Cancel every open Razorpay subscription owned by a user. Account deletion
 * calls this so a deleted account cannot keep being charged.
 *
 * Fails closed: if an open subscription cannot be cancelled and Razorpay does
 * not report it as already closed, this throws and the caller must not delete
 * the account. Re-running is safe: closed subscriptions are skipped.
 */
export async function cancelRazorpaySubscriptionsForUser(userId) {
  const records = await listAllLocalSubscriptions(store(), userId)
  const open = records.filter(row => isOpenSubscription(row.data) && row.data?.providerEventId)
  if (!open.length) return { cancelled: 0 }
  if (!configured()) {
    throw Object.assign(new Error('Razorpay is not configured; open subscriptions cannot be cancelled'), { status: 503 })
  }
  let cancelled = 0
  for (const record of open) {
    await cancelSubscriptionRecord(record)
    cancelled += 1
  }
  return { cancelled }
}

export async function razorpayWebhook(req, res) {
  if (!process.env.RAZORPAY_WEBHOOK_SECRET) return res.status(503).send('Razorpay webhook secret is not configured')
  if (!verifyRazorpaySignature(req.body, req.headers['x-razorpay-signature'], process.env.RAZORPAY_WEBHOOK_SECRET)) return res.status(400).send('Razorpay webhook signature invalid')
  let event
  try { event = JSON.parse(String(req.body || '{}')) }
  catch { return res.status(400).send('Razorpay webhook body invalid') }
  try {
    await handleRazorpayEvent(event)
    res.json({ received: true })
  } catch (error) {
    console.error('[razorpay] webhook handler:', error.message)
    res.status(500).end()
  }
}

export default router
