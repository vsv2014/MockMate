import { Router } from 'express'
import { store } from '../store.js'
import { requireAuth } from '../middleware/auth.js'
import { effectivePlan } from '../plans.js'
import { resolveCheckout, planForProviderPriceId } from '../checkoutPlans.js'
import { getCreditPack, parseCreditPacks } from '../commercial.js'
import { checkoutSuccessUrl, stripeSubscriptionCheckoutReady } from '../billingConfig.js'
import {
  activateCreditPurchase, checkoutAttribution, recordRefund, recordSettlement,
} from '../commercialService.js'
import { logEvent } from '../../../api/_lib/traceContext.js'

const router = Router()
let _stripe = null
async function stripe() {
  if (!process.env.STRIPE_SECRET_KEY) return null
  if (!_stripe) { const Stripe = (await import('stripe')).default; _stripe = new Stripe(process.env.STRIPE_SECRET_KEY) }
  return _stripe
}
const notConfigured = res => res.status(501).json({ error: 'Billing is not enabled on this server yet.' })
const PRO_STATUSES = new Set(['active', 'trialing', 'past_due'])
const entitled = sub => PRO_STATUSES.has(String(sub?.status || ''))
const stripeId = value => typeof value === 'string' ? value : value?.id || null
const successUrl = () => checkoutSuccessUrl()
const cancelUrl = () => process.env.BILLING_CANCEL_URL || 'https://mockmate.app/account'

async function setPlan(user, plan, extra = {}) {
  if (!user) return null
  if (user.plan === plan && !Object.keys(extra).length) return user
  return store().updateUser(user.id, { plan, ...extra })
}

async function subscriptionsForCustomer(s, customerId) {
  if (!customerId) return []
  const page = await s.subscriptions.list({ customer: customerId, status: 'all', limit: 100 })
  return page.data || []
}

/**
 * Map a Stripe subscription's price back to a catalog plan. The price ID is the
 * only trusted link between money and entitlement, so an unknown price yields
 * null instead of guessing a tier.
 */
function planForSubscription(sub, env = process.env) {
  const items = sub?.items?.data || []
  for (const item of items) {
    const priceId = stripeId(item?.price) || stripeId(item?.plan)
    const match = planForProviderPriceId('stripe', priceId, env)
    if (match) return match.planId
  }
  const single = stripeId(sub?.plan)
  const match = single ? planForProviderPriceId('stripe', single, env) : null
  return match ? match.planId : null
}

async function reconcileCustomerPlan(s, customerId) {
  if (!customerId) return null
  const user = await store().findUserByStripeCustomerId(customerId)
  if (!user) return null
  const subs = await subscriptionsForCustomer(s, customerId)
  const active = subs.filter(entitled)
  // Only a recognized provider price grants an entitlement. Never promote an
  // account because some unrelated active subscription happens to exist.
  const plan = active.map(sub => planForSubscription(sub)).find(Boolean)
  if (active.length && !plan) return user
  return setPlan(user, plan || 'free', { planExpiry: null })
}

export async function cancelUserSubscriptions(user) {
  if (!user?.stripeCustomerId) return { cancelled: 0 }
  const s = await stripe()
  if (!s) throw new Error('Billing is not configured; cannot safely delete a billed account.')
  const subs = await subscriptionsForCustomer(s, user.stripeCustomerId)
  let cancelled = 0
  for (const sub of subs) {
    if (['canceled', 'incomplete_expired'].includes(sub.status)) continue
    await s.subscriptions.cancel(sub.id)
    cancelled += 1
  }
  return { cancelled }
}

async function ensureCustomer(s, user) {
  if (user.stripeCustomerId) return { user, customerId: user.stripeCustomerId }
  const customer = await s.customers.create({ email: user.email, metadata: { userId: String(user.id) } })
  try {
    const updated = await store().updateUser(user.id, { stripeCustomerId: customer.id })
    return { user: updated || user, customerId: customer.id }
  } catch (error) {
    try { await s.customers.del(customer.id) } catch {}
    throw error
  }
}

async function attributionFor(user, body) {
  const attribution = await checkoutAttribution({ userId: user.id, referralCode: body?.referralCode })
  return attribution.referralCode ? { referralCode: attribution.referralCode } : {}
}

router.post('/checkout', requireAuth, async (req, res) => {
  const s = await stripe(); if (!s) return notConfigured(res)
  // The client names the plan, currency and interval. The server owns both the
  // amount (catalog) and the provider price ID (env). A client-supplied amount
  // is ignored entirely rather than validated, so it can never influence price.
  let resolved
  try {
    resolved = resolveCheckout({
      provider: 'stripe',
      planId: req.body?.planId || req.body?.plan || 'pro',
      currency: req.body?.currency || undefined,
      interval: req.body?.interval || undefined,
    })
  } catch (error) {
    return res.status(error.status || 400).json({ error: error.message, code: error.code })
  }
  if (!stripeSubscriptionCheckoutReady()) return res.status(503).json({ error: 'Stripe checkout requires a verified webhook secret.' })
  try {
    let user = await store().findUserById(req.userId)
    if (!user) return res.status(401).json({ error: 'Account not found' })
    if (effectivePlan(user) !== 'free') {
      return res.status(409).json({ error: 'Your account already has an active paid plan. Use Manage subscription instead.' })
    }

    if (user.stripeCustomerId) {
      const active = (await subscriptionsForCustomer(s, user.stripeCustomerId)).filter(entitled)
      if (active.length) {
        const plan = active.map(sub => planForSubscription(sub)).find(Boolean)
        if (plan) await setPlan(user, plan, { planExpiry: null })
        return res.status(409).json({ error: 'An active subscription already exists. Use Manage subscription instead.' })
      }
    }
    const customer = await ensureCustomer(s, user)
    user = customer.user
    const attribution = await attributionFor(user, req.body)
    const metadata = {
      mockmateUserId: String(user.id),
      mockmatePlan: resolved.planId,
      mockmateCurrency: resolved.currency,
      mockmateInterval: resolved.interval,
      ...attribution,
    }
    const session = await s.checkout.sessions.create({
      mode: 'subscription', customer: customer.customerId, client_reference_id: String(user.id),
      line_items: [{ price: resolved.priceId, quantity: 1 }], allow_promotion_codes: true,
      metadata, subscription_data: { metadata },
      success_url: successUrl(), cancel_url: cancelUrl(),
    })
    res.json({
      url: session.url, planId: resolved.planId, currency: resolved.currency,
      interval: resolved.interval, amountMinor: resolved.amountMinor,
    })
  } catch (e) {
    if (e?.status || ['REFERRAL_NOT_FOUND', 'SELF_REFERRAL'].includes(e?.code)) {
      return res.status(e.status || (e.code === 'SELF_REFERRAL' ? 409 : 400)).json({ error: e.message, code: e.code })
    }
    console.error('[billing] checkout:', e.message)
    res.status(500).json({ error: 'Could not start checkout.' })
  }
})

router.post('/checkout/credits', requireAuth, async (req, res) => {
  const s = await stripe(); if (!s) return notConfigured(res)
  if (!process.env.STRIPE_WEBHOOK_SECRET) return res.status(503).json({ error: 'Stripe credit checkout requires a verified webhook secret.' })
  try {
    const packs = parseCreditPacks(process.env, 'stripe')
    const pack = getCreditPack(packs, req.body?.pack || req.body?.packId)
    if (!pack) return res.status(404).json({ error: 'That credit pack is not configured.', code: 'CREDIT_PACK_NOT_FOUND' })
    const user = await store().findUserById(req.userId)
    if (!user) return res.status(401).json({ error: 'Account not found' })
    const customer = await ensureCustomer(s, user)
    const attribution = await attributionFor(customer.user, req.body)
    const metadata = { mockmateUserId: String(user.id), creditPack: pack.id, ...attribution }
    const session = await s.checkout.sessions.create({
      mode: 'payment', customer: customer.customerId, client_reference_id: String(user.id),
      line_items: [{ price: pack.priceId, quantity: 1 }], allow_promotion_codes: true,
      metadata, payment_intent_data: { metadata }, receipt_email: user.email,
      success_url: successUrl(), cancel_url: cancelUrl(),
    })
    res.json({ url: session.url, pack: { id: pack.id, llmCalls: pack.llmCalls, sttSeconds: pack.sttSeconds } })
  } catch (e) {
    if (e?.status || ['REFERRAL_NOT_FOUND', 'SELF_REFERRAL'].includes(e?.code)) {
      return res.status(e.status || (e.code === 'SELF_REFERRAL' ? 409 : 400)).json({ error: e.message, code: e.code })
    }
    console.error('[billing] credit checkout:', e.message)
    res.status(500).json({ error: 'Could not start credit checkout.' })
  }
})

router.post('/portal', requireAuth, async (req, res) => {
  const s = await stripe(); if (!s) return notConfigured(res)
  try {
    const user = await store().findUserById(req.userId)
    if (!user?.stripeCustomerId) return res.status(400).json({ error: 'No subscription yet.' })
    await reconcileCustomerPlan(s, user.stripeCustomerId).catch(error => { logEvent('warn', 'billing', 'portal_reconcile_failed', { message: String(error?.message || error).slice(0, 200) }); return null })
    const session = await s.billingPortal.sessions.create({
      customer: user.stripeCustomerId,
      return_url: cancelUrl(),
    })
    res.json({ url: session.url })
  } catch (e) {
    console.error('[billing] portal:', e.message)
    res.status(500).json({ error: 'Could not open billing portal.' })
  }
})

router.post('/reconcile', requireAuth, async (req, res) => {
  const s = await stripe(); if (!s) return notConfigured(res)
  try {
    const user = await store().findUserById(req.userId)
    if (!user) return res.status(401).json({ error: 'Account not found' })
    if (!user.stripeCustomerId) return res.json({ reconciled: true, plan: effectivePlan(user) })
    const updated = await reconcileCustomerPlan(s, user.stripeCustomerId)
    res.json({ reconciled: true, plan: effectivePlan(updated || user) })
  } catch (e) {
    console.error('[billing] reconcile:', e.message)
    res.status(500).json({ error: 'Could not reconcile billing status.' })
  }
})

async function stripePaymentDetails(s, session) {
  const paymentIntentId = typeof session.payment_intent === 'string'
    ? session.payment_intent : session.payment_intent?.id || null
  if (!paymentIntentId) return { paymentIntentId: null, feesMinor: null }
  try {
    const intent = typeof session.payment_intent === 'object' && session.payment_intent.latest_charge !== undefined
      ? session.payment_intent
      : await s.paymentIntents.retrieve(paymentIntentId, { expand: ['latest_charge.balance_transaction'] })
    const charge = typeof intent.latest_charge === 'object' ? intent.latest_charge : null
    const fee = charge?.balance_transaction?.fee
    return { paymentIntentId, feesMinor: Number.isSafeInteger(fee) ? fee : null }
  } catch (error) {
    // A missing processor fee must never become a zero-fee commission assumption.
    logEvent('warn', 'billing', 'payment_details_unavailable', { message: String(error?.message || error).slice(0, 200) })
    return { paymentIntentId, feesMinor: null }
  }
}

async function userForSession(session) {
  const userId = stripeId(session.client_reference_id) || stripeId(session.metadata?.mockmateUserId)
  return userId ? store().findUserById(userId).catch(() => null) : null
}

async function handleCheckoutCompleted(s, session) {
  const user = await userForSession(session)
  if (!user) {
    logEvent('warn', 'billing', 'checkout_completed_unresolvable_user', {})
    return
  }
  const customerId = stripeId(session.customer)
  if (customerId && user.stripeCustomerId !== customerId) {
    await store().updateUser(user.id, { stripeCustomerId: customerId })
  }

  if (session.mode === 'payment') {
    if (session.payment_status !== 'paid') return
    const packId = session.metadata?.creditPack
    const pack = packId ? getCreditPack(parseCreditPacks(process.env, 'stripe'), packId) : null
    if (packId && !pack) throw new Error('Paid checkout references an unknown credit pack')
    if (pack && (session.amount_total !== pack.amountMinor || String(session.currency || '').toLowerCase() !== pack.currency)) {
      throw new Error('Paid checkout amount or currency does not match the credit pack')
    }
    if (pack) await activateCreditPurchase({ provider: 'stripe', eventId: session.id, userId: user.id, pack })
    const details = await stripePaymentDetails(s, session)
    await recordSettlement({
      provider: 'stripe', eventId: session.id, userId: user.id,
      purchaseKind: pack ? 'credit' : 'one_time', currency: session.currency,
      grossMinor: session.amount_total, feesMinor: details.feesMinor, aiCostMinor: null,
      paymentIntentId: details.paymentIntentId, checkoutSessionId: session.id,
      referralCode: session.metadata?.referralCode,
    })
    return
  }

  // A Checkout completion alone is not an entitlement. Verify the actual subscription.
  const subscriptionId = stripeId(session.subscription)
  if (subscriptionId) {
    const sub = await s.subscriptions.retrieve(subscriptionId)
    const plan = entitled(sub) ? planForSubscription(sub) : 'free'
    if (plan) await setPlan(user, plan, { stripeCustomerId: customerId, planExpiry: null })
  }
}

async function handleInvoicePaymentSucceeded(s, invoice) {
  // Credit checkouts have their own verified session path; only subscription
  // invoices enter this recurring-revenue path.
  const subscriptionId = stripeId(invoice.subscription)
  if (!subscriptionId || !invoice.amount_paid) return
  const user = await store().findUserByStripeCustomerId(stripeId(invoice.customer))
  if (!user) return
  let subscription = null
  if (typeof s.subscriptions?.retrieve === 'function') subscription = await s.subscriptions.retrieve(subscriptionId)
  if (subscription && entitled(subscription)) {
    const plan = planForSubscription(subscription)
    if (plan) await setPlan(user, plan, { planExpiry: null })
  }
  await recordSettlement({
    provider: 'stripe', eventId: invoice.id, userId: user.id, purchaseKind: 'subscription',
    currency: invoice.currency, grossMinor: invoice.amount_paid, feesMinor: null, aiCostMinor: null,
    paymentIntentId: typeof invoice.payment_intent === 'string' ? invoice.payment_intent : invoice.payment_intent?.id || null,
    referralCode: subscription?.metadata?.referralCode,
  })
}

async function handleRefund(s, refund) {
  // A webhook payload is a notification, not proof of final state. Re-read the
  // refund when possible and never apply a pending/failed refund to the ledger.
  if (!refund?.id) return
  const current = s.refunds?.retrieve ? await s.refunds.retrieve(refund.id) : refund
  if (current?.status !== 'succeeded') return
  const paymentIntentId = stripeId(current.payment_intent)
  let user = null
  const customerId = stripeId(current.customer)
  if (customerId) user = await store().findUserByStripeCustomerId(customerId).catch(error => { logEvent('warn', 'billing', 'refund_user_lookup_failed', { message: String(error?.message || error).slice(0, 200) }); return null })
  await recordRefund({
    provider: 'stripe', eventId: current.id, refundMinor: current.amount,
    paymentIntentId, userId: user?.id,
  })
}

export async function handleStripeEvent(event, s) {
  if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') {
    await handleCheckoutCompleted(s, event.data.object)
  } else if (event.type === 'invoice.payment_succeeded') {
    await handleInvoicePaymentSucceeded(s, event.data.object)
  } else if (['customer.subscription.deleted', 'customer.subscription.updated', 'customer.subscription.created'].includes(event.type)) {
    await reconcileCustomerPlan(s, event.data.object.customer)
  } else if (['refund.created', 'refund.updated'].includes(event.type)) {
    await handleRefund(s, event.data.object)
  } else if (event.type === 'charge.refunded') {
    for (const refund of event.data.object.refunds?.data || []) await handleRefund(s, refund)
  }
}

// How long a Stripe event stays locked to the delivery that is processing it.
const STRIPE_EVENT_LEASE_MS = 60_000

export async function stripeWebhook(req, res) {
  const s = await stripe(); if (!s) return res.status(501).end()
  if (!process.env.STRIPE_WEBHOOK_SECRET) return res.status(503).send('Stripe webhook secret is not configured')

  let event
  try {
    event = s.webhooks.constructEvent(req.body, req.headers['stripe-signature'], process.env.STRIPE_WEBHOOK_SECRET)
  } catch (e) {
    logEvent('warn', 'billing', 'webhook_signature_invalid', { message: String(e?.message || e).slice(0, 200) })
    return res.status(400).send('Webhook signature invalid')
  }

  // Dedupe by Stripe event ID. Business-key idempotency (purchase IDs) already prevents double
  // credit, but event-level dedupe also stops repeated side effects such as emails and
  // subscription writes. Status "failed" or "processing" is reprocessed, so a failed attempt is
  // never skipped on redelivery.
  const recordId = `stripe-event:${event.id}`
  try {
    const startedAt = Date.now()
    const { record, created } = await store().putCommercialRecord({
      id: recordId, kind: 'stripe_event', data: { type: event.type, status: 'processing', startedAt },
    })
    if (!created && record.data?.status === 'processed') return res.json({ received: true, duplicate: true })
    // A delivery that is still inside its lease is running now. Answer non-2xx so Stripe retries
    // later, instead of processing the same event twice in parallel. A stale lease is taken over.
    if (!created && record.data?.status === 'processing' && startedAt - Number(record.data?.startedAt || 0) < STRIPE_EVENT_LEASE_MS) {
      return res.status(409).json({ error: 'Event is already being processed' })
    }
    await store().updateCommercialRecord(recordId, { data: { type: event.type, status: 'processing', startedAt } })
    await handleStripeEvent(event, s)
    await store().updateCommercialRecord(recordId, { data: { type: event.type, status: 'processed' } })
    res.json({ received: true })
  } catch (e) {
    console.error('[billing] webhook handler:', e.message)
    await store().updateCommercialRecord(recordId, { data: { type: event.type, status: 'failed' } }).catch(() => {})
    res.status(500).end()
  }
}

export default router
