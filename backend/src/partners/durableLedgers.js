// Adapters from the durable partner store (backend/src/partnerStore.js) to the
// exact ledger contracts consumed by the AgentCall and SproutsData pilots.
// The pilots keep their fail-closed semantics; these adapters only supply the
// atomic, persisted/resumed-after-restart implementations they require.

export function createDurableSproutsLedger(store) {
  if (!store) throw new Error('A durable partner store is required.')
  return {
    async entitlement(userId) {
      const grant = await store.getPartnerEntitlement('sproutsdata', userId)
      if (!grant) return null
      return {
        authorized: grant.authorized === true,
        rightsApproved: grant.rightsApproved === true,
        maxUnits: grant.maxUnits,
        ...(Number.isSafeInteger(grant.budgetUnits) ? { budgetUnits: grant.budgetUnits } : {}),
      }
    },
    reserve: input => store.reservePartnerSpend(input),
    dispatch: input => store.dispatchPartnerSpend(input),
    // Settle is idempotent in the store for the same units; the service treats
    // anything other than literal true as a reconciliation error.
    settle: async input => (await store.settlePartnerSpend(input)) === true,
    uncertain: input => store.markPartnerSpendUncertain(input),
  }
}

export function createDurableAgentCallLedger(store) {
  if (!store) throw new Error('A durable partner store is required.')
  return {
    reserveStart: input => store.reserveAgentCallPractice(input),
    markDispatched: input => store.markAgentCallDispatched(input),
    releaseUndispatched: input => store.releaseAgentCallUndispatched(input),
    recordProviderCall: input => store.recordAgentCallProviderCall(input),
    markReconciliation: input => store.markAgentCallReconciliation(input),
    getOwned: input => store.getAgentCallPractice(input),
    claimEnd: input => store.claimAgentCallEnd(input),
    recordProviderEnd: input => store.recordAgentCallProviderEnd(input),
    // Voice sessions authorize each external dispatch (connect / TTS speak)
    // through this durable, owner+call-bound approval log.
    authorizeDispatch: input => store.authorizeAgentCallDispatch(input),
    listForOwner: ownerId => store.listAgentCallPractices(ownerId),
    // Hosted restart sweep: reclaim practices left 'active' by a crashed
    // process so their owner slot frees up. Server-side only.
    listActive: () => store.listActiveAgentCallPractices(),
  }
}
