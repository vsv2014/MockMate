import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'

const source = readFileSync(new URL('./ConnectedSources.jsx', import.meta.url), 'utf8')
const functionBody = (name, next) => source.slice(
  source.lastIndexOf('\n', source.indexOf(`function ${name}(`)),
  source.lastIndexOf('\n', source.indexOf(`function ${next}(`)),
)

function approvalHarness() {
  const preview = { sha256: 'fixture-hash', revision: 'r1', title: 'First source' }
  const draft = { ...preview, connectedAccountId: 'account-x', provider: 'github', sourceId: 'notes' }
  const record = { ...draft, id: 'import-1' }
  const deps = {
    preview, draft, confirmed: true, importAutoSync: true,
    activeAccountScope: () => 'owner-1',
    sourceBrowseSerialRef: { current: 1 },
    mountedRef: { current: true },
    setBusy: vi.fn(), setDraft: vi.fn(), setPreview: vi.fn(),
    setConfirmed: vi.fn(), setImportAutoSync: vi.fn(), setMessage: vi.fn(), setConnections: vi.fn(),
    blank: () => ({ title: '' }),
    refresh: vi.fn(),
    readableError: error => error.message,
    connectorRequest: vi.fn(),
    approveSelectedSource: vi.fn(async () => ({ record })),
  }
  const consentHandler = (state) => {
    const [, handler] = source.match(new RegExp('checked=\\{' + state + '\\}[^>]*onChange=\\{(e => [^}]+)\\}'))
    return handler
  }
  const callbacks = new Function(...Object.keys(deps), `
    let busy = null;
    const noteBusy = setBusy;
    setBusy = next => { busy = next; noteBusy(next); };
    ${functionBody('change', 'refresh')}
    ${functionBody('importApproved', 'deleteImport')}
    return {
      importApproved, change,
      changeApproval: ${consentHandler('confirmed')},
      changeSync: ${consentHandler('importAutoSync')}
    }`)(...Object.values(deps))
  return { ...deps, ...callbacks }
}

describe('connected source approval lifecycle', () => {
  it.each(['changeApproval', 'changeSync'])('checks consent again when %s changes during remote validation', async handlerName => {
    const harness = approvalHarness()
    let completeRead
    harness.connectorRequest.mockReturnValueOnce(new Promise(resolve => { completeRead = resolve }))

    const pending = harness.importApproved()
    harness[handlerName]({ target: { checked: false } })
    completeRead(harness.preview)
    await pending

    expect(harness.connectorRequest).toHaveBeenCalledTimes(1)
    expect(harness.approveSelectedSource).not.toHaveBeenCalled()
  })

  it.each([true, false])('keeps newer draft and notice after subscription settles (success=%s)', async succeeds => {
    const harness = approvalHarness()
    let completeSubscription
    let failSubscription
    let subscriptionStarted
    const started = new Promise(resolve => { subscriptionStarted = resolve })
    harness.connectorRequest.mockResolvedValueOnce(harness.preview).mockImplementationOnce(() => {
      subscriptionStarted()
      return new Promise((resolve, reject) => { completeSubscription = resolve; failSubscription = reject })
    })

    const pending = harness.importApproved()
    await started
    harness.change('title', 'Second source')
    harness.setMessage('Reviewing another source.')
    if (succeeds) completeSubscription({ subscriptions: [] })
    else failSubscription(new Error('Subscription failed'))
    await pending

    expect(harness.approveSelectedSource).toHaveBeenCalledTimes(1)
    expect(harness.setDraft).toHaveBeenCalledTimes(1)
    expect(harness.setDraft.mock.calls[0][0](harness.draft).title).toBe('Second source')
    expect(harness.setMessage).toHaveBeenLastCalledWith('Reviewing another source.')
    expect(harness.setConnections).not.toHaveBeenCalled()
  })

  it('publishes a saved source and finishes updating its confirmed sync settings', async () => {
    const harness = approvalHarness()
    let completeSubscription
    let subscriptionStarted
    const started = new Promise(resolve => { subscriptionStarted = resolve })
    harness.connectorRequest.mockResolvedValueOnce(harness.preview).mockImplementationOnce(() => {
      subscriptionStarted()
      return new Promise(resolve => { completeSubscription = resolve })
    })

    const pending = harness.importApproved()
    await started
    expect(harness.setBusy).toHaveBeenLastCalledWith('subscribing')
    expect(harness.refresh).toHaveBeenCalledTimes(1)
    harness.changeSync({ target: { checked: false } })
    expect(harness.setImportAutoSync).not.toHaveBeenCalled()

    const state = { subscriptions: [] }
    completeSubscription(state)
    await pending
    expect(harness.setConnections).toHaveBeenCalledWith(state)
    expect(harness.setDraft).toHaveBeenCalledWith({ title: '' })
    expect(harness.setBusy).toHaveBeenLastCalledWith(null)
  })
})

describe('desktop authorization cancellation', () => {
  it.each(['cancelled', 'already ended', 'failed'])('handles a gateway result of %s', async outcome => {
    const connectorRequest = vi.fn(async () => {
      if (outcome === 'failed') throw new Error('Gateway unavailable')
      return { cancelled: outcome === 'cancelled' }
    })
    const deps = {
      oauthFlow: { flowId: 'fixture-flow' },
      cancellingOAuthRef: { current: false },
      mountedRef: { current: true },
      setConnectorBusy: vi.fn(), setOauthFlow: vi.fn(), setMessage: vi.fn(),
      fetchConnections: vi.fn(async () => {}),
      readableError: error => error.message,
      connectorRequest,
    }
    const cancelOAuth = new Function(...Object.keys(deps), `
      ${functionBody('cancelOAuth', 'changeActive')}
      return cancelOAuth
    `)(...Object.values(deps))

    expect(source).toMatch(/onClick=\{cancelOAuth\}>Cancel authorization/)
    await cancelOAuth()
    expect(connectorRequest).toHaveBeenCalledExactlyOnceWith({ op: 'flow-cancel', flowId: 'fixture-flow' })
    if (outcome === 'failed') {
      expect(deps.setOauthFlow).not.toHaveBeenCalled()
      expect(deps.setMessage).toHaveBeenCalledWith('⚠ Gateway unavailable')
    } else {
      expect(deps.setOauthFlow).toHaveBeenCalledExactlyOnceWith(null)
    }
    expect(deps.fetchConnections).toHaveBeenCalledTimes(outcome === 'already ended' ? 1 : 0)
    expect(deps.cancellingOAuthRef.current).toBe(false)
    expect(deps.setConnectorBusy).toHaveBeenLastCalledWith(false)
  })
})
