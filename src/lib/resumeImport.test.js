import { describe, expect, it, vi } from 'vitest'
import { commitResumePatch } from './resumeImport.js'

describe('resume patch account and persistence guards', () => {
  it('does not write an edit after the account changes', () => {
    const onPatch = vi.fn()
    expect(commitResumePatch('account-a', { resume: 'new' }, onPatch, 'account-b')).toEqual({
      ok: false, reason: 'account_changed',
    })
    expect(onPatch).not.toHaveBeenCalled()
  })

  it('reports a failed save without replacing the existing profile', () => {
    const onPatch = vi.fn(() => false)
    expect(commitResumePatch('account-a', { resume: 'new' }, onPatch, 'account-a')).toEqual({
      ok: false, reason: 'save_failed',
    })
    expect(onPatch).toHaveBeenCalledWith({ resume: 'new' })
  })

  it('commits only after the same-account patch succeeds', () => {
    const onPatch = vi.fn(() => true)
    expect(commitResumePatch('account-a', { resume: 'new' }, onPatch, 'account-a')).toEqual({ ok: true })
    expect(onPatch).toHaveBeenCalledOnce()
  })
})
