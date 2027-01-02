import { parseCreditPacks } from './commercial.js'
import { configuredPrices } from './checkoutPlans.js'

const present = (env, name) => Boolean(String(env?.[name] || '').trim())

function hasCreditPacks(env, provider) {
  try { return parseCreditPacks(env, provider).length > 0 } catch { return false }
}

export function stripeSubscriptionCheckoutReady(env = process.env) {
  return present(env, 'STRIPE_SECRET_KEY') && present(env, 'STRIPE_WEBHOOK_SECRET') && configuredPrices('stripe', env).length > 0
}

export function stripeCreditCheckoutReady(env = process.env) {
  return present(env, 'STRIPE_SECRET_KEY') && present(env, 'STRIPE_WEBHOOK_SECRET') && hasCreditPacks(env, 'stripe')
}

export function razorpayCreditCheckoutReady(env = process.env) {
  return present(env, 'RAZORPAY_KEY_ID') && present(env, 'RAZORPAY_KEY_SECRET')
    && present(env, 'RAZORPAY_WEBHOOK_SECRET') && hasCreditPacks(env, 'razorpay')
}

export function razorpaySubscriptionCheckoutReady(env = process.env) {
  return present(env, 'RAZORPAY_KEY_ID') && present(env, 'RAZORPAY_KEY_SECRET')
    && present(env, 'RAZORPAY_WEBHOOK_SECRET') && configuredPrices('razorpay', env).length > 0
}

// Capabilities describe a complete flow, not merely the presence of a provider
// key. In particular, a checkout without a verified webhook cannot safely grant
// paid entitlements and must not be advertised as available.
export function billingCapabilities(env = process.env) {
  return {
    stripeCheckout: stripeSubscriptionCheckoutReady(env),
    stripeCreditCheckout: stripeCreditCheckoutReady(env),
    stripePortal: present(env, 'STRIPE_SECRET_KEY'),
    razorpayCheckout: razorpayCreditCheckoutReady(env),
    razorpaySubscription: razorpaySubscriptionCheckoutReady(env),
  }
}

export function checkoutSuccessUrl(env = process.env) {
  const url = new URL(env.BILLING_SUCCESS_URL || 'https://mockmate.app/upgraded')
  url.searchParams.set('session_id', '{CHECKOUT_SESSION_ID}')
  // Stripe requires the literal placeholder; URLSearchParams correctly escapes
  // it for ordinary URL use, so restore only that exact placeholder afterward.
  return url.toString().replace('%7BCHECKOUT_SESSION_ID%7D', '{CHECKOUT_SESSION_ID}')
}
