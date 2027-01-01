// Synthetic account smoke against the packaged loopback account backend.
// Never point this at a hosted service; uses an isolated CI/test profile.
import assert from 'node:assert/strict'
import { randomUUID, randomBytes } from 'node:crypto'

if (process.env.GITHUB_ACTIONS !== 'true' && process.env.MOCKMATE_RUN_SYNTHETIC_AUTH_SMOKE !== '1') {
  throw new Error('Run only with an isolated test profile (MOCKMATE_RUN_SYNTHETIC_AUTH_SMOKE=1)')
}
const base = 'http://127.0.0.1:4000'
const credentials = () => ({
  email: 'test-' + randomUUID() + '@example.invalid',
  password: 'Aa9!' + randomBytes(24).toString('hex'),
  name: 'MockMate synthetic CI user',
})
async function call(route, expected, { method = 'GET', body, token } = {}) {
  const response = await fetch(base + route, {
    method, headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    redirect: 'error', signal: AbortSignal.timeout(15000),
  })
  assert.equal(response.status, expected, method + ' ' + route + ' returned unexpected status')
  return response.json()
}
const health = await call('/health', 200)
const ready = await call('/ready', 200)
assert.equal(health.service, 'mockmate-backend')
assert.equal(ready.hosted, false)
assert.equal(ready.store, 'file', 'Synthetic smoke requires isolated file-store mode')
const accounts = [credentials(), credentials()]
const tokens = []
try {
  for (const account of accounts) {
    const result = await call('/auth/signup', 201, { method: 'POST', body: account })
    assert.ok(result.token, 'Expected immediate local account session')
    tokens.push(result.token)
    assert.equal((await call('/auth/me', 200, { token: result.token })).user.email, account.email)
  }
  const [a, b] = tokens
  await call('/auth/signup', 409, { method: 'POST', body: accounts[0] })
  await call('/auth/login', 401, { method: 'POST', body: { ...accounts[0], password: 'invalid' } })
  await call('/auth/me', 401)
  const login = await call('/auth/login', 200, { method: 'POST', body: accounts[0] })
  assert.ok(login.token)
  assert.equal((await call('/auth/me', 200, { token: login.token })).user.email, accounts[0].email)
  const refreshed = await call('/auth/refresh', 200, { token: login.token, method: 'POST' })
  assert.ok(refreshed.token)
  assert.equal((await call('/auth/me', 200, { token: refreshed.token })).user.email, accounts[0].email)
  await call('/arch/capabilities', 200, { token: refreshed.token })
  await call('/auth/logout', 200, { token: refreshed.token, method: 'POST' })
  await call('/me', 200, { token: a, method: 'DELETE' })
  tokens[0] = null
  await call('/auth/me', 401, { token: a })
  assert.equal((await call('/auth/me', 200, { token: b })).user.email, accounts[1].email)
  console.log('Packaged loopback auth smoke passed: signup, duplicate/bad login, sign-in, refresh, ARCH capability, sign-out acknowledgement, account deletion and account isolation.')
} finally {
  for (const token of tokens.filter(Boolean)) {
    await call('/me', 200, { method: 'DELETE', token })
  }
}
