import { workspaceTextSize } from './lib/typography.js'
import React, { useState, useEffect } from 'react'
import { startCheckout, openBillingPortal, deleteAccount, getReferralDashboard } from './auth/api'
import { buildAccountExport } from './lib/accountExport.js'
import {
  PLANS, formatAmountMinor, formatCount, isPaidPlan, normalizePlanId, planLabelFor, priceFor,
} from '../shared/commercial/catalog.js'
import { downloadTextFile } from './lib/clipboard.js'
import { T } from './auth/tokens'
import InstitutionalPilotPanel from './InstitutionalPilotPanel'

// Usage bars need a ceiling even before the session response lands. Take it from
// the same catalog the server meters against — the previous hand-typed copy
// showed 100,000 calls / 30,000 minutes for Pro, which is 50x the enforced
// allowance and no longer exists anywhere in the product.
const FALLBACK = Object.freeze(Object.fromEntries(Object.entries(PLANS).map(([id, plan]) => [
  id, Object.freeze({ llmCalls: plan.allowances.llmCalls, sttSeconds: plan.allowances.sttSeconds }),
])))
// The offer the upgrade button makes, derived from the catalog so the app can
// never advertise a price or allowance the server does not hold.
const UPGRADE_TARGET = 'pro'
const UPGRADE_PRICE = priceFor({ planId: UPGRADE_TARGET, interval: 'month' })
const UPGRADE_LABEL = PLANS[UPGRADE_TARGET].label
const UPGRADE_SUMMARY = `${formatCount(PLANS[UPGRADE_TARGET].allowances.llmCalls)} AI units and ${formatCount(Math.round(PLANS[UPGRADE_TARGET].allowances.sttSeconds / 60))} minutes a month`
const UPGRADE_BUTTON = `⚡ Upgrade to ${UPGRADE_LABEL} — ${formatAmountMinor(UPGRADE_PRICE.amountMinor, UPGRADE_PRICE.currency)}/month`
const PRICING_URL = 'https://mock-mate-theta-nine.vercel.app/pricing.html'
function openPricing() {
  if (typeof window === 'undefined') return
  if (window.electronAPI?.openExternal) window.electronAPI.openExternal(PRICING_URL)
  else window.open(PRICING_URL, '_blank', 'noopener')
}

export default function Account({ auth, onManageKeys }) {
  const user = auth?.user || {}
  const isGuest = !!auth?.guest
  // The server resolves plans through effectivePlan (free | byok | student |
  // pro, with stored `max`/`basic` aliases normalized). A two-branch ternary
  // here labelled every paying Student and BYOK subscriber "Free plan" and
  // offered them an upgrade to a plan they had already bought, so the label and
  // the paid/unpaid split both come from the catalog.
  const planId = normalizePlanId(auth?.plan) || 'free'
  const planLabel = isGuest ? 'Guest' : planLabelFor(auth?.plan)
  const limits = auth?.limits || FALLBACK[planId] || FALLBACK.free
  const usage = auth?.usage || { llmCalls: 0, sttSeconds: 0 }
  const credits = auth?.credits
  const sttMinutes = Math.round((usage.sttSeconds || 0) / 60)
  const sttLimitMinutes = Math.round((limits.sttSeconds || 0) / 60)

  const name = (user.name || '').trim()
  const initials = (name || user.email || (isGuest ? 'G' : '?')).split(/[\s@.]+/).filter(Boolean).slice(0, 2).map(s => s[0]?.toUpperCase()).join('') || '?'
  const isPaid = !isGuest && isPaidPlan(auth?.plan)

  const [signingOut, setSigningOut] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [accountMsg, setAccountMsg] = useState('')
  const [billingBusy, setBillingBusy] = useState(false)
  const [billingMsg, setBillingMsg] = useState('')
  const [referral, setReferral] = useState(null)
  const [referralBusy, setReferralBusy] = useState(false)
  const [referralMsg, setReferralMsg] = useState('')

  useEffect(() => {
    const onFocus = () => { auth?.refresh?.() }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [auth])

  async function signOut() {
    if (!window.confirm(isGuest ? 'Leave guest session and return to sign-in?' : 'Sign out of MockMate?')) return
    setSigningOut(true); setAccountMsg('')
    try { await auth?.logout?.() }
    catch (error) { setAccountMsg(error?.message || 'Could not sign out on this device. Please try again.') }
    finally { setSigningOut(false) }
  }

  async function removeAccount() {
    if (isGuest || deleting) return
    const typed = window.prompt('Delete your MockMate account, hosted data, and this account’s app-managed local recordings on this device? This cannot be undone. MP4 exports saved elsewhere are not deleted. Type DELETE to continue.')
    if (typed !== 'DELETE') return
    setDeleting(true); setAccountMsg('')
    try {
      await deleteAccount()
    } catch (e) {
      setAccountMsg(e?.message || 'Could not delete the account.')
      setDeleting(false)
    }
  }

  // Privacy access request: hosted sections from the server plus this device's
  // own stores. Provider keys and recording media are excluded by design.
  async function exportData() {
    if (isGuest || exporting) return
    setExporting(true); setAccountMsg('')
    try {
      const payload = await buildAccountExport()
      const stamp = new Date().toISOString().slice(0, 10)
      downloadTextFile(`mockmate-account-export-${stamp}.json`, JSON.stringify(payload, null, 2), 'application/json')
    } catch (error) {
      setAccountMsg(error?.message || 'Could not prepare your export. Please try again.')
    } finally { setExporting(false) }
  }

  async function upgrade() {
    setBillingBusy(true); setBillingMsg('')
    try { await startCheckout() }
    catch (e) { setBillingMsg(e?.message || 'Could not start checkout.') }
    finally { setBillingBusy(false) }
  }
  async function manageSubscription() {
    setBillingBusy(true); setBillingMsg('')
    try { await openBillingPortal() }
    catch (e) { setBillingMsg(e?.message || 'Could not open billing portal.') }
    finally { setBillingBusy(false) }
  }
  async function showReferrals() {
    setReferralBusy(true); setReferralMsg('')
    try { setReferral(await getReferralDashboard()) }
    catch (e) { setReferralMsg(e?.message || 'Could not load referrals.') }
    finally { setReferralBusy(false) }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={card}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <div style={{ width: 44, height: 44, borderRadius: '50%', flexShrink: 0, display: 'grid', placeItems: 'center', fontSize: workspaceTextSize(15), fontWeight: 700, color: '#fff', background: T.accent }}>{initials}</div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: workspaceTextSize(14), fontWeight: 700, color: T.text1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{isGuest ? 'Guest session' : (name || 'Your account')}</div>
            <div style={{ fontSize: workspaceTextSize(11), color: T.text3, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{isGuest ? 'Local only · BYOK on this device' : (user.email || '')}</div>
          </div>
          {isGuest ? <GuestBadge /> : <PlanBadge label={planLabel} paid={isPaid} />}
        </div>
      </div>

      {isGuest ? (
        <div style={card}>
          <div style={{ fontSize: workspaceTextSize(13), fontWeight: 600, color: T.text1, marginBottom: 6 }}>Exploring as a guest</div>
          <div style={{ fontSize: workspaceTextSize(12), color: T.text2, lineHeight: 1.5 }}>Sessions and keys stay on this device. Sign in for an account and Managed AI when the hosted backend is available.</div>
        </div>
      ) : (
      <div style={card}>
        <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 12 }}>
          <span style={sectionLabel}>USAGE THIS MONTH</span>
          <span style={{ fontSize: workspaceTextSize(10), color: T.text3 }}>{planLabel} plan{usage.period ? ` · ${usage.period}` : ''}</span>
        </div>
        <UsageBar label="AI responses" used={usage.llmCalls || 0} limit={limits.llmCalls} unit="calls" />
        <div style={{ height: 10 }} />
        <UsageBar label="Live transcription" used={sttMinutes} limit={sttLimitMinutes} unit="min" />
        {isPaid && (
          <>
            <div style={{ marginTop: 14, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 7, padding: '9px', background: 'rgba(251,191,36,0.1)', border: '1px solid rgba(251,191,36,0.3)', borderRadius: 8, fontSize: workspaceTextSize(12), color: '#fbbf24', fontWeight: 600 }}>✦ {planLabel} is active</div>
            {auth?.billing?.stripePortal ? <button onClick={manageSubscription} disabled={billingBusy} style={{ width: '100%', marginTop: 10, padding: '9px', background: 'rgba(255,255,255,0.04)', border: `1px solid ${T.borderStrong}`, color: T.text1, borderRadius: 8, fontSize: workspaceTextSize(12), fontWeight: 600, cursor: billingBusy ? 'default' : 'pointer', opacity: billingBusy ? 0.6 : 1 }}>{billingBusy ? 'Opening…' : 'Manage subscription'}</button> : <div style={{ fontSize: workspaceTextSize(10), color: T.text3, textAlign: 'center', marginTop: 8 }}>Subscription management is not configured on this deployment.</div>}
          </>
        )}
        {/* Student and BYOK are paid tiers but not the top one, so they keep an
            honest upgrade path instead of the offer disappearing. */}
        {planId !== 'pro' && (
          auth?.billing?.stripeCheckout ? (
            <>
              <button onClick={upgrade} disabled={billingBusy} style={{ ...upgradeBtn, opacity: billingBusy ? 0.6 : 1, cursor: billingBusy ? 'default' : 'pointer' }}>{billingBusy ? 'Opening checkout…' : UPGRADE_BUTTON}</button>
              <div style={{ fontSize: workspaceTextSize(10), color: T.text3, textAlign: 'center', marginTop: 6 }}>{UPGRADE_SUMMARY} · cancel anytime through the billing portal.</div>
            </>
          ) : (
            <>
              <button onClick={openPricing} style={{ ...upgradeBtn, cursor: 'pointer' }}>{isPaid ? 'Pricing & plan changes' : 'Pricing & checkout status'}</button>
              <div style={{ fontSize: workspaceTextSize(10), color: T.text3, textAlign: 'center', marginTop: 6 }}>{isPaid ? 'Plan changes are not enabled on this deployment; your current plan stays active.' : 'Paid checkout is not enabled on this deployment. Free practice remains available.'}</div>
            </>
          )
        )}

        {billingMsg && <div role="alert" aria-live="assertive" style={{ fontSize: workspaceTextSize(11), color: '#fbbf24', textAlign: 'center', marginTop: 8 }}>{billingMsg}</div>}
        <div style={{ marginTop: 16, paddingTop: 12, borderTop: `1px solid ${T.borderStrong}` }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
            <span style={sectionLabel}>PRACTICE CREDITS</span>
            <button onClick={showReferrals} disabled={referralBusy} style={{ border: 0, background: 'transparent', color: '#5eead4', cursor: 'pointer', fontSize: workspaceTextSize(10), padding: 0 }}>{referralBusy ? 'Loading…' : 'Referrals →'}</button>
          </div>
          <div style={{ fontSize: workspaceTextSize(11), color: T.text2, marginTop: 7 }}>{credits ? `${credits.llmCalls || 0} AI calls · ${Math.round((credits.sttSeconds || 0) / 60)} transcription min` : 'Credit status unavailable'}</div>
          {credits?.frozen && <div role="alert" style={{ fontSize: workspaceTextSize(10), color: '#fbbf24', marginTop: 6 }}>Credit redemption is frozen pending refund reconciliation. Contact support before using purchased credits.</div>}
          {referral && <div style={{ fontSize: workspaceTextSize(10), color: T.text2, marginTop: 8, overflowWrap: 'anywhere' }}>Referral code <b style={{ color: T.text1 }}>{referral.code}</b><br />{referral.path}<br />{referral.actual?.paidReferrals || 0} paid referrals · commission is paid only after settled positive margin.</div>}
          {referralMsg && <div role="alert" style={{ fontSize: workspaceTextSize(10), color: '#f87171', marginTop: 6 }}>{referralMsg}</div>}
        </div>
      </div>
      )}

      <button onClick={() => onManageKeys?.()} style={{ ...card, display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', textAlign: 'left', width: '100%' }}>
        <div style={{ flex: 1 }}>
          <div style={{ fontSize: workspaceTextSize(13), fontWeight: 600, color: T.text1 }}>API keys</div>
          <div style={{ fontSize: workspaceTextSize(10), color: T.text3, marginTop: 2 }}>Bring your own OpenAI / Claude / Gemini / Groq / Deepgram keys — managed in Settings.</div>
        </div>
        <span style={{ fontSize: workspaceTextSize(12), color: '#5eead4', fontWeight: 600, whiteSpace: 'nowrap' }}>Manage in Settings →</span>
      </button>

      <button onClick={signOut} disabled={signingOut || deleting} style={{ width: '100%', padding: '10px', background: '#3a1518', border: '1px solid #5a2228', color: '#ff8b8b', borderRadius: 8, fontSize: workspaceTextSize(12), fontWeight: 600, cursor: signingOut ? 'default' : 'pointer', opacity: signingOut ? 0.6 : 1 }}>
        {signingOut ? (isGuest ? 'Leaving…' : 'Signing out…') : (isGuest ? 'Leave guest session' : 'Sign out')}
      </button>
      {!isGuest && (
        <button onClick={exportData} disabled={exporting || deleting || signingOut} style={{ width: '100%', padding: '9px', background: 'transparent', border: `1px solid ${T.border}`, color: T.text2, borderRadius: 8, fontSize: workspaceTextSize(11), cursor: exporting ? 'default' : 'pointer', opacity: exporting ? 0.6 : 1 }}>
          {exporting ? 'Preparing your export…' : 'Export my data (JSON)'}
        </button>
      )}
      {!isGuest && (
        <button onClick={removeAccount} disabled={deleting || signingOut} style={{ width: '100%', padding: '9px', background: 'transparent', border: `1px solid ${T.borderStrong}`, color: '#f87171', borderRadius: 8, fontSize: workspaceTextSize(11), cursor: deleting ? 'default' : 'pointer', opacity: deleting ? 0.6 : 1 }}>
          {deleting ? 'Deleting account…' : 'Delete account and data'}
        </button>
      )}
      {accountMsg && <div role="alert" aria-live="assertive" style={{ fontSize: workspaceTextSize(11), color: '#f87171', textAlign: 'center' }}>{accountMsg}</div>}
    </div>
  )
}

function UsageBar({ label, used, limit, unit }) {
  const pct = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0
  const over = limit > 0 && used >= limit
  const near = pct >= 80
  const color = over ? '#f87171' : near ? '#fbbf24' : '#2dd4bf'
  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 5 }}>
        <span style={{ fontSize: workspaceTextSize(12), color: T.text1 }}>{label}</span>
        <span style={{ fontSize: workspaceTextSize(11), color: T.text2, fontVariantNumeric: 'tabular-nums' }}>{used} / {limit} {unit}</span>
      </div>
      <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={limit > 0 ? limit : 100}
        aria-valuenow={limit > 0 ? Math.min(used, limit) : 0} aria-valuetext={`${used} of ${limit} ${unit}${over ? ', limit reached' : ''}`}
        style={{ height: 6, borderRadius: 3, background: 'rgba(255,255,255,0.06)', overflow: 'hidden' }}>
        <div aria-hidden="true" style={{ width: `${pct}%`, height: '100%', borderRadius: 3, background: color, transition: 'width 0.3s' }} />
      </div>
    </div>
  )
}

// The badge names the plan the customer actually holds. It used to print a
// binary PRO/FREE, which mislabelled Student and BYOK subscribers.
function PlanBadge({ label, paid }) { return <span style={{ fontSize: workspaceTextSize(9), fontWeight: 700, letterSpacing: '0.06em', padding: '2px 8px', borderRadius: 5, color: paid ? '#fbbf24' : T.text2, background: paid ? 'rgba(251,191,36,0.15)' : 'rgba(255,255,255,0.06)', border: `1px solid ${paid ? 'rgba(251,191,36,0.3)' : 'rgba(255,255,255,0.1)'}` }}>{String(label || 'Free').toUpperCase()}</span> }
function GuestBadge() { return <span style={{ fontSize: workspaceTextSize(9), fontWeight: 700, letterSpacing: '0.06em', padding: '2px 8px', borderRadius: 5, color: '#5eead4', background: 'rgba(20,184,166,0.12)', border: '1px solid rgba(20,184,166,0.3)' }}>GUEST</span> }

const card = { background: 'rgba(255,255,255,0.04)', border: `1px solid ${T.borderStrong}`, borderRadius: 10, padding: '14px', fontFamily: T.font }
const sectionLabel = { fontSize: workspaceTextSize(9), fontWeight: 700, letterSpacing: '0.1em', color: T.text3 }
const upgradeBtn = { width: '100%', marginTop: 14, padding: '10px', border: 'none', borderRadius: 8, background: T.accent, color: '#fff', fontSize: workspaceTextSize(13), fontWeight: 600, fontFamily: T.font }
