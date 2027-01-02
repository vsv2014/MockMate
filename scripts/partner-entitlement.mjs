// Operator CLI for SproutsData pilot entitlements in the durable partner
// store. Run on the server (same MOCKMATE_DATA_DIR / MONGO_URI as backend):
//   node scripts/partner-entitlement.mjs grant <userId> <maxUnitsPerSearch> [budgetUnits]
//   node scripts/partner-entitlement.mjs revoke <userId>
//   node scripts/partner-entitlement.mjs show <userId>
// Granting marks rightsApproved+authorized: only run this with an approved
// SproutsData data-rights/workspace agreement. Prints no secrets.
import { initPartnerStore, partnerStore, closePartnerStore } from '../backend/src/partnerStore.js'

export function parseEntitlementArgs(argv = []) {
  const [command, userId, maxUnitsRaw, budgetUnitsRaw] = argv
  if (!['grant', 'revoke', 'show'].includes(command) || typeof userId !== 'string'
      || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,199}$/.test(userId)) {
    throw new Error('Usage: partner-entitlement.mjs grant|revoke|show <userId> [maxUnits] [budgetUnits]')
  }
  if (command !== 'grant') return { command, userId }
  const maxUnits = Number(maxUnitsRaw)
  if (!Number.isSafeInteger(maxUnits) || maxUnits <= 0) {
    throw new Error('maxUnitsPerSearch must be a positive integer (USD micro-units, 100000 = $1).')
  }
  const budgetUnits = budgetUnitsRaw === undefined ? null : Number(budgetUnitsRaw)
  if (budgetUnits !== null && (!Number.isSafeInteger(budgetUnits) || budgetUnits <= 0)) {
    throw new Error('budgetUnits must be a positive integer when provided.')
  }
  return { command, userId, maxUnits, budgetUnits }
}

const isMain = typeof process.argv[1] === 'string'
  && import.meta.url === new URL(`file://${process.argv[1]}`).href

if (isMain) {
  try {
    const args = parseEntitlementArgs(process.argv.slice(2))
    await initPartnerStore()
    const store = partnerStore()
    if (args.command === 'grant') {
      const saved = await store.upsertPartnerEntitlement({
        provider: 'sproutsdata', userId: args.userId,
        rightsApproved: true, authorized: true,
        maxUnits: args.maxUnits, budgetUnits: args.budgetUnits,
      })
      console.log(JSON.stringify({ granted: true, userId: saved.userId, maxUnits: saved.maxUnits, budgetUnits: saved.budgetUnits }))
    } else if (args.command === 'revoke') {
      await store.upsertPartnerEntitlement({
        provider: 'sproutsdata', userId: args.userId,
        rightsApproved: false, authorized: false, maxUnits: null, budgetUnits: null,
      })
      console.log(JSON.stringify({ revoked: true, userId: args.userId }))
    } else {
      const grant = await store.getPartnerEntitlement('sproutsdata', args.userId)
      console.log(JSON.stringify(grant ? {
        userId: grant.userId, authorized: grant.authorized === true,
        rightsApproved: grant.rightsApproved === true,
        maxUnits: grant.maxUnits, budgetUnits: grant.budgetUnits,
      } : { userId: args.userId, granted: false }))
    }
  } catch (error) {
    console.error(error?.message || 'partner-entitlement failed')
    process.exitCode = 1
  } finally {
    await closePartnerStore().catch(() => {})
  }
}
