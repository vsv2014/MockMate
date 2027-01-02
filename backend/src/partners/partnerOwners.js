// Synchronous owner-fence registry for partner pilots. The AgentCall pilot
// and voice bridge require a synchronous isCurrentOwner check (they cannot
// await a database on every frame). Authenticated routes establish that the
// JWT account exists at request time; account deletion revokes the owner
// here first, which fences any in-flight pilot/voice work in this process.
const revoked = new Set()

export function revokePartnerOwner(userId) {
  if (typeof userId === 'string' && userId) revoked.add(userId)
}

export function partnerOwnerRevoked(userId) {
  return revoked.has(userId)
}

export function isPartnerOwnerCurrent(userId) {
  return typeof userId === 'string' && /^[A-Za-z0-9_-]{1,200}$/.test(userId) && !revoked.has(userId)
}
