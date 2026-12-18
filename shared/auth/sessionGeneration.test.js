import { describe, expect, it } from 'vitest'
import {
  createAuthenticationGeneration,
  createCredentialGeneration,
  createGeneration,
} from './sessionGeneration.js'

describe('shared session generations', () => {
  it('aborts superseded work and ignores stale cleanup', () => {
    const lane = createGeneration('turn')
    const first = lane.start()
    const second = lane.start()
    expect(first.signal.aborted).toBe(true)
    expect(first.isCurrent()).toBe(false)
    expect(second.isCurrent()).toBe(true)
    first.finish()
    lane.bump()
    expect(second.signal.aborted).toBe(true)
    expect(second.isCurrent()).toBe(false)
  })

  it('invalidates bumped and completed work without aborting finished requests', () => {
    const lane = createGeneration('turn')
    const first = lane.bump()
    const second = lane.bump()
    expect(lane.isCurrent(first)).toBe(false)
    expect(lane.isCurrent(second)).toBe(true)

    const completed = lane.start()
    completed.finish()
    lane.bump()
    expect(completed.signal.aborted).toBe(false)
    expect(completed.isCurrent()).toBe(false)
  })

  it('fences an older sign-in attempt even for the same account', () => {
    const auth = createAuthenticationGeneration()
    const older = auth.start()
    const newer = auth.start()
    expect(older()).toBe(false)
    expect(newer()).toBe(true)
    auth.invalidate()
    expect(newer()).toBe(false)
  })

  it('serializes secure-storage writes so an older operation cannot finish over a newer one', async () => {
    const credentials = createCredentialGeneration()
    const order = []
    const firstRelease = Promise.withResolvers()
    const first = credentials.exclusive(async () => {
      order.push('first:start')
      await firstRelease.promise
      order.push('first:end')
    })
    const second = credentials.exclusive(async () => { order.push('second') })
    await Promise.resolve()
    expect(order).toEqual(['first:start'])
    firstRelease.resolve()
    await Promise.all([first, second])
    expect(order).toEqual(['first:start', 'first:end', 'second'])
  })

  it('allows a credential adapter to compare-and-set only its own revision', () => {
    const credentials = createCredentialGeneration()
    const oldRequest = credentials.snapshot()
    const signedInRevision = credentials.advance()
    expect(credentials.isCurrent(oldRequest)).toBe(false)
    expect(credentials.isCurrent(signedInRevision)).toBe(true)
    expect(credentials.advance()).toBe(signedInRevision + 1)
    expect(credentials.isCurrent(signedInRevision)).toBe(false)
  })
})
