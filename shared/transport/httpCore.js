// Runtime-neutral fetch deadline handling. timeoutMs covers headers AND the
// response body; headerTimeoutMs independently bounds only the wait for headers.
// Deadlines are released by body consumption, cancellation, or clone completion
// rather than when fetch() resolves at headers.

export const RELEASE_RESPONSE = Symbol.for('mockmate.transport.release-response')
const BODY_METHODS = new Set(['arrayBuffer', 'blob', 'bytes', 'formData', 'json', 'text'])
const once = fn => {
  let called = false
  return (...args) => {
    if (called) return undefined
    called = true
    return fn(...args)
  }
}

function createDeadline({ outerSignal, timeoutMs, headerTimeoutMs, setTimeoutFn, clearTimeoutFn }) {
  const controller = new AbortController()
  let timer = null
  let headerTimer = null
  let leases = 1
  let cleaned = false
  let timedOut = false

  const clearHeaderTimer = () => {
    if (headerTimer !== null) clearTimeoutFn(headerTimer)
    headerTimer = null
  }
  const cleanup = () => {
    if (cleaned) return
    cleaned = true
    if (timer !== null) clearTimeoutFn(timer)
    timer = null
    clearHeaderTimer()
    outerSignal?.removeEventListener?.('abort', relayAbort)
  }
  const relayAbort = () => {
    if (cleaned) return
    try { controller.abort(outerSignal?.reason) } catch { controller.abort() }
    cleanup()
  }

  if (outerSignal?.aborted) relayAbort()
  else outerSignal?.addEventListener?.('abort', relayAbort, { once: true })
  if (!cleaned && timeoutMs > 0) {
    timer = setTimeoutFn(() => {
      if (cleaned) return
      timedOut = true
      try { controller.abort() } catch {}
      cleanup()
    }, timeoutMs)
    // Node timers must not keep a CLI/test process alive solely for a response
    // whose caller abandoned it. Browser timer IDs simply have no unref method.
    timer?.unref?.()
  }
  if (!cleaned && headerTimeoutMs > 0) {
    headerTimer = setTimeoutFn(() => {
      if (cleaned) return
      timedOut = true
      try { controller.abort() } catch {}
      cleanup()
    }, headerTimeoutMs)
    headerTimer?.unref?.()
  }

  return {
    signal: controller.signal,
    get timedOut() { return timedOut },
    headersReceived: clearHeaderTimer,
    retain() {
      if (cleaned) return false
      leases += 1
      return true
    },
    release() {
      if (cleaned) return
      leases = Math.max(0, leases - 1)
      if (leases === 0) cleanup()
    },
    abort: relayAbort,
  }
}

function wrapReader(reader, release) {
  return new Proxy(reader, {
    get(target, property) {
      if (property === 'read') {
        return async (...args) => {
          try {
            const result = await target.read(...args)
            if (result?.done) release()
            return result
          } catch (error) {
            release()
            throw error
          }
        }
      }
      if (property === 'cancel') {
        return (...args) => {
          // Release on the cancellation request, not on a potentially stuck
          // underlying source's cancel promise.
          release()
          return target.cancel(...args)
        }
      }
      const value = Reflect.get(target, property, target)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
}

function wrapBody(body, release) {
  if (!body) {
    release()
    return body
  }
  return new Proxy(body, {
    get(target, property) {
      if (property === 'getReader') {
        return (...args) => wrapReader(target.getReader(...args), release)
      }
      if (property === 'cancel') {
        return (...args) => {
          release()
          return target.cancel(...args)
        }
      }
      const value = Reflect.get(target, property, target)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
}

function proxyResponse(response, deadline) {
  const release = once(() => deadline.release())
  let wrappedBody
  let bodyWrapped = false
  return new Proxy(response, {
    get(target, property) {
      if (property === RELEASE_RESPONSE) return release
      if (property === 'body') {
        if (!bodyWrapped) {
          wrappedBody = wrapBody(target.body, release)
          bodyWrapped = true
        }
        return wrappedBody
      }
      if (property === 'clone') {
        return (...args) => {
          const clone = target.clone(...args)
          return deadline.retain() ? proxyResponse(clone, deadline) : clone
        }
      }
      const value = Reflect.get(target, property, target)
      if (BODY_METHODS.has(property) && typeof value === 'function') {
        return async (...args) => {
          try { return await value.apply(target, args) }
          finally { release() }
        }
      }
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
}

export function releaseResponse(response) {
  try { response?.[RELEASE_RESPONSE]?.() } catch {}
}

export async function cancelResponse(response, reason) {
  // Cancellation is best-effort and non-blocking: an underlying source is allowed
  // to return a never-settling cancel promise without stranding auth cleanup.
  releaseResponse(response)
  try {
    const cancellation = response?.body?.cancel?.(reason)
    void Promise.resolve(cancellation).catch(() => {})
  } catch {}
}

/**
 * Fetch with the same RequestInit surface plus timeoutMs and injectable timing
 * functions. Custom transport options are never forwarded to fetch().
 */
export async function fetchWithDeadline(url, options = {}) {
  const {
    timeoutMs = 0,
    headerTimeoutMs = 0,
    signal: outerSignal,
    fetchImpl = (...args) => globalThis.fetch(...args),
    setTimeoutFn = (fn, ms) => setTimeout(fn, ms),
    clearTimeoutFn = id => clearTimeout(id),
    ...fetchOptions
  } = options

  // Avoid wrapping the common no-deadline path; callers receive the original
  // Response and the original caller signal, preserving existing behavior.
  if (!(timeoutMs > 0) && !(headerTimeoutMs > 0) || typeof AbortController === 'undefined') {
    return fetchImpl(url, { ...fetchOptions, ...(outerSignal ? { signal: outerSignal } : {}) })
  }

  const deadline = createDeadline({ outerSignal, timeoutMs, headerTimeoutMs, setTimeoutFn, clearTimeoutFn })
  const release = once(() => deadline.release())
  try {
    const response = await fetchImpl(url, { ...fetchOptions, signal: deadline.signal })
    deadline.headersReceived()
    return proxyResponse(response, deadline)
  } catch (error) {
    release()
    throw error
  }
}
