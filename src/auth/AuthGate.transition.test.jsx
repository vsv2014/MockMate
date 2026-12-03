import React from 'react'
import { renderToString } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vitest'
import AuthGate from './AuthGate'
import { clearToken, getToken } from './api'
import { activeAccountScope } from '../lib/accountScope'

const fixture = vi.hoisted(() => ({
  status: 'auth', view: 'login', session: null, revision: { current: 0 }, form: null,
}))

vi.mock('react', async importOriginal => {
  const react = await importOriginal()
  return {
    ...react,
    useState(initial) {
      const key = initial === 'loading' ? 'status' : initial === 'welcome' ? 'view' : initial === null ? 'session' : null
      return key ? [fixture[key], value => { fixture[key] = value }] : react.useState(initial)
    },
    useRef: initial => initial === 0 ? fixture.revision : react.useRef(initial),
  }
})
vi.mock('./Login', () => ({ default: props => { fixture.form = props; return null } }))
vi.mock('./Signup', () => ({ default: props => { fixture.form = props; return null } }))

function memoryStorage() {
  const data = new Map()
  return {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: key => data.delete(key),
  }
}

async function renderAuth(view) {
  await clearToken()
  Object.assign(fixture, { status: 'auth', view, session: null, revision: { current: 0 }, form: null })
  vi.stubGlobal('localStorage', memoryStorage())
  vi.stubGlobal('sessionStorage', memoryStorage())
  renderToString(<AuthGate>{() => null}</AuthGate>)
  return fixture.form
}

const account = { id: 'synthetic-account', name: 'Synthetic' }
const payload = { name: 'Synthetic', email: 'someone@test.invalid', password: 'synthetic-password' }
const reply = data => ({ ok: true, status: 200, json: async () => data })

afterEach(() => vi.unstubAllGlobals())

it('stays in Guest when an earlier sign-in verifies after the user leaves the form', async () => {
  const form = await renderAuth('login')
  const verification = Promise.withResolvers()
  const started = Promise.withResolvers()
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(reply({ token: 'synthetic-token', user: account }))
    .mockImplementationOnce((url, options) => {
      started.resolve([url, options.headers.Authorization])
      return verification.promise
    }))

  const attempt = form.onSubmit(payload)
  expect(await started.promise).toEqual([expect.stringMatching(/\/auth\/me$/), 'Bearer synthetic-token'])
  form.onGuest()
  verification.resolve(reply({ user: account }))

  await expect(attempt).rejects.toThrow('previous session')
  expect(fixture.session).toMatchObject({ guest: true })
  expect(fixture.status).toBe('ready')
  expect(activeAccountScope()).toBe('guest')
  expect(await getToken()).toBeNull()
})

it('leaves a completed stale signup on the sign-in page after the user switches views', async () => {
  const form = await renderAuth('signup')
  const signup = Promise.withResolvers()
  const fetch = vi.fn(() => signup.promise)
  vi.stubGlobal('fetch', fetch)

  const attempt = form.onSubmit(payload)
  form.onSwitchToLogin()
  signup.resolve(reply({ token: 'synthetic-token', user: account }))

  await expect(attempt).rejects.toThrow('previous session')
  expect(fixture.view).toBe('login')
  expect(fixture.session).toBeNull()
  expect(fetch).toHaveBeenCalledOnce()
  expect(await getToken()).toBeNull()
})

it('applies the verified account and onboarding view after an active local signup', async () => {
  const form = await renderAuth('signup')
  const fetch = vi.fn().mockResolvedValueOnce(reply({ token: 'synthetic-token', user: account }))
    .mockResolvedValueOnce(reply({ user: account, plan: 'free', usage: {} }))
  vi.stubGlobal('fetch', fetch)

  await form.onSubmit(payload)

  expect(fixture.view).toBe('onboarding')
  expect(fixture.session).toMatchObject({ user: account, plan: 'free' })
  expect(activeAccountScope()).toBe(account.id)
  expect(await getToken()).toBe('synthetic-token')
  expect(fetch).toHaveBeenCalledTimes(2)
})
