// Async ownership rules shared by desktop and mobile. A generation identifies
// work, not a user identity; credential stores must also compare the exact token.

/** Mutable generation counter with optional AbortController ownership per run. */
export function createGeneration(label = 'gen') {
  let n = 0
  let active = null
  function advance(next = null) {
    const previous = active
    active = next
    const generation = ++n
    previous?.abort()
    return generation
  }
  return {
    label,
    current: () => n,
    bump: () => advance(),
    isCurrent: generation => generation === n,
    start() {
      const controller = new AbortController()
      const generation = advance(controller)
      return {
        signal: controller.signal,
        isCurrent: () => generation === n,
        finish() {
          if (active === controller) active = null
        },
      }
    },
  }
}

/** Sign-in/sign-up attempt fencing without coupling the UI to a credential store. */
export function createAuthenticationGeneration() {
  let revision = 0
  return {
    current: () => revision,
    start(canCommit = () => true) {
      const attempt = ++revision
      return () => attempt === revision && canCommit()
    },
    invalidate() { revision += 1 },
  }
}

/** Compare-and-set revision token for SecureStore/Electron credential adapters. */
export function createCredentialGeneration() {
  let revision = 0
  let writeQueue = Promise.resolve()
  return {
    current: () => revision,
    snapshot: () => revision,
    advance: () => ++revision,
    isCurrent: expected => expected === revision,
    exclusive(operation) {
      // SecureStore has no atomic compare-and-delete. Serialize adapters' read /
      // compare / write sequences; revision checks inside the operation still
      // decide whether that queued operation is allowed to commit.
      const result = writeQueue.then(operation, operation)
      writeQueue = result.then(() => undefined, () => undefined)
      return result
    },
  }
}
