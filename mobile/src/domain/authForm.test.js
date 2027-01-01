import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../../shared/transport/errors.js'

// Run the actual AuthScreen submission handler without mounting React Native.
// The same fixture makes account-verification and ownership failures deterministic.
const source = readFileSync(new URL('../../App.tsx', import.meta.url), 'utf8')
const authScreen = source.slice(source.indexOf('function AuthScreen('), source.indexOf('function MainApp('))
const submitSource = authScreen.match(/^  const submit = async \(\) => \{[\s\S]*?^  \}/m)?.[0]
if (!submitSource) throw new Error('AuthScreen submission handler not found')

function formHarness(signup = true) {
  const attempt = { current: null }
  const api = {
    signup: vi.fn(async () => ({ verificationRequired: true, user: null })),
    login: vi.fn(async () => ({ id: 'test-account' })),
  }
  const onAuthenticated = vi.fn(async () => {})
  const setVerificationEmail = vi.fn()
  const setPassword = vi.fn()
  const setBusy = vi.fn()
  const setError = vi.fn()
  const setNotice = vi.fn()
  const deps = {
    attempt, api, signup, name: 'QA account', email: ' qa@test.invalid ', password: 'qa-password',
    verificationEmail: '', ApiError,
    onAuthenticated, setVerificationEmail, setPassword, setBusy, setError, setNotice,
  }
  const submit = new Function(...Object.keys(deps), `${submitSource}\nreturn submit`)(...Object.values(deps))
  return { ...deps, submit }
}

describe('mobile AuthScreen signup and attempt ownership', () => {
  it('shows verification instructions and clears the password without loading an authenticated account', async () => {
    const form = formHarness()
    await form.submit()
    expect(form.setVerificationEmail).toHaveBeenCalledExactlyOnceWith('qa@test.invalid')
    expect(form.setPassword).toHaveBeenCalledExactlyOnceWith('')
    expect(form.onAuthenticated).not.toHaveBeenCalled()
    expect(form.setBusy).toHaveBeenLastCalledWith(false)
  })

  it('loads the account only after immediate signup success or sign-in', async () => {
    const created = formHarness()
    created.api.signup.mockResolvedValueOnce({ verificationRequired: false, user: null })
    await created.submit()
    expect(created.onAuthenticated).toHaveBeenCalledOnce()
    expect(created.setVerificationEmail).not.toHaveBeenCalled()
    const signedIn = formHarness(false)
    await signedIn.submit()
    expect(signedIn.onAuthenticated).toHaveBeenCalledOnce()
    expect(signedIn.api.signup).not.toHaveBeenCalled()
  })

  it('offers verification recovery when an existing account has not verified its email', async () => {
    const form = formHarness(false)
    form.api.login.mockRejectedValueOnce(new ApiError('Please verify your email.', 403, { code: 'email_unverified' }))
    await form.submit()
    expect(form.setVerificationEmail).toHaveBeenCalledExactlyOnceWith('qa@test.invalid')
    expect(form.setPassword).toHaveBeenCalledExactlyOnceWith('')
    expect(form.onAuthenticated).not.toHaveBeenCalled()
  })

  it('does not start a duplicate authentication attempt while a signup is in flight', async () => {
    const reply = Promise.withResolvers()
    const form = formHarness()
    form.api.signup.mockReturnValue(reply.promise)
    const first = form.submit()
    const second = form.submit()
    reply.resolve({ verificationRequired: true, user: null })
    await Promise.all([first, second])
    expect(form.api.signup).toHaveBeenCalledOnce()
  })

  it('ignores a verification response after the AuthScreen unmounts or loses attempt ownership', async () => {
    const reply = Promise.withResolvers()
    const form = formHarness()
    form.api.signup.mockReturnValueOnce(reply.promise)
    const pending = form.submit()
    form.attempt.current = null
    reply.resolve({ verificationRequired: true, user: null })
    await pending
    expect(form.setVerificationEmail).not.toHaveBeenCalled()
    expect(form.onAuthenticated).not.toHaveBeenCalled()
    expect(form.setBusy).not.toHaveBeenLastCalledWith(false)
  })
})
