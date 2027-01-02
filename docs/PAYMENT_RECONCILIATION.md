# Payment reconciliation runbook

Status: operational runbook. Applies to Razorpay and Stripe once live keys exist. No live
payments are enabled by this document.

## What the system does automatically
- A paid order or subscription is granted credits or a plan **only** when it links to a known
  MockMate account. Amount, currency, and plan are checked against the server catalog.
- A capture with no linked account is recorded as a revenue/settlement row with `userId` null.
  It grants nothing.
- The server writes a log line starting `UNATTRIBUTED paid order` or `UNATTRIBUTED subscription`.
  Search the backend logs for `UNATTRIBUTED` each business day.

## Daily check
1. Search backend logs for `UNATTRIBUTED` since the last check.
2. For each hit, note the provider order or subscription ID. Do not copy card or customer details.
3. Look up the ID in the provider dashboard (Razorpay or Stripe) and in the MockMate commercial records.

## Resolution
- **Buyer can be identified** (for example by the purchase email): confirm with the buyer, then
  link the purchase to their account through the manual procedure the account owner approves.
  Re-check amount, currency, and plan before any grant.
- **Buyer cannot be identified or does not respond within the refund window**: refund the payment
  through the provider dashboard, then record the refund reason in the ledger.
- Never grant paid access from frontend-reported payment success. Grants come only from
  server-verified provider state.

## Account deletion and open subscriptions
- Account deletion cancels open Razorpay and Stripe subscriptions first. If a cancel fails, deletion
  stops and the account is not removed. The user can retry.
- If deletion reports "Razorpay is not configured", restore the Razorpay keys, then retry. Do not
  remove the account by hand while a subscription is open.

## Owner actions (not engineering)
- Merchant verification, bank settlement, and live keys stay with the account owner.
- Tax (GST) invoicing and refund policy wording stay with the account owner and counsel.
