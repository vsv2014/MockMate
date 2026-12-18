import { releaseResponse } from './httpCore.js'

// The API flushes SSE headers before provider work starts. Bound only the
// connection/header wait; provider failover and answer duration belong to the
// stream's own deadlines, not this transport timer.
export const STREAM_HEADER_TIMEOUT_MS = 15_000
export const STREAM_IDLE_TIMEOUT_MS = 45_000
export const STREAM_TERMINAL_EVENTS = Object.freeze(['done', 'skip', 'error'])

/** Parse complete SSE frames while preserving a split CR/LF boundary. */
export function splitSseBuffer(buf = '') {
  const events = []
  const source = String(buf)
  let rest = source.replace(/\r\n|\r|\n/g, '\n')
  if (source.endsWith('\r') && !rest.endsWith('\n\n')) {
    rest = rest.slice(0, -1) + '\r'
  }
  let delimiter
  while ((delimiter = rest.indexOf('\n\n')) !== -1) {
    const raw = rest.slice(0, delimiter)
    rest = rest.slice(delimiter + 2)
    const event = raw.match(/^event: (.*)$/m)?.[1]
    let data = null
    try { data = JSON.parse(raw.match(/^data: ([\s\S]*)$/m)?.[1] ?? 'null') } catch { data = null }
    events.push({ event, data, raw })
  }
  return { events, rest }
}

function abortReason(signal) {
  try { return signal?.reason || new DOMException('The request was aborted.', 'AbortError') }
  catch { return new Error('The request was aborted.') }
}

/** Race one reader.read() with cancellation and a resettable idle deadline. */
function readChunk(reader, { signal, idleTimeoutMs, setTimeoutFn, clearTimeoutFn }) {
  return new Promise((resolve, reject) => {
    let timer = null
    let settled = false
    const cleanup = () => {
      if (timer !== null) clearTimeoutFn(timer)
      timer = null
      signal?.removeEventListener?.('abort', onAbort)
    }
    const finish = (callback, value) => {
      if (settled) return
      settled = true
      cleanup()
      callback(value)
    }
    const onAbort = () => finish(resolve, { aborted: true })
    if (signal?.aborted) {
      onAbort()
      return
    }
    signal?.addEventListener?.('abort', onAbort, { once: true })
    if (idleTimeoutMs > 0) {
      timer = setTimeoutFn(() => finish(resolve, { idleTimeout: true }), idleTimeoutMs)
      timer?.unref?.()
    }
    // Attach both handlers immediately so a late reader failure is never an
    // unhandled rejection after the idle timer or caller abort wins the race.
    Promise.resolve(reader.read()).then(
      result => finish(resolve, result),
      error => finish(reject, error),
    )
  })
}

/**
 * Consume an SSE response with generation fencing and a 45-second PER-READ idle
 * deadline. Terminal protocol events complete the stream without waiting for the
 * HTTP connection to close. No compatibility fallback is issued from here.
 */
export async function consumeSseStream({
  response,
  signal,
  isCurrent = () => true,
  onEvent,
  onIdleTimeout,
  idleTimeoutMs = STREAM_IDLE_TIMEOUT_MS,
  setTimeoutFn = (fn, ms) => setTimeout(fn, ms),
  clearTimeoutFn = id => clearTimeout(id),
  decoder: suppliedDecoder = null,
} = {}) {
  let body = null
  let reader = null
  let cancelRequested = false
  const active = () => {
    try { return !signal?.aborted && isCurrent() !== false }
    catch { return false }
  }
  const cancel = () => {
    if (cancelRequested) return
    cancelRequested = true
    // Initiate close without waiting for a potentially stuck source cancel()
    // promise. The read race already has rejection handlers attached. If reader
    // acquisition itself failed, make a best-effort attempt on the body instead.
    try {
      const target = reader || body
      const cancellation = target?.cancel?.()
      void Promise.resolve(cancellation).catch(() => {})
    } catch {}
    releaseResponse(response)
  }

  const dispatch = async events => {
    for (const event of events) {
      if (!active()) { cancel(); return 'aborted' }
      const result = await onEvent?.(event)
      if (!active()) { cancel(); return 'aborted' }
      if (result === 'stop') { cancel(); return 'stopped' }
      if (STREAM_TERMINAL_EVENTS.includes(event.event)) {
        // Do not await connection cancellation before returning a terminal result.
        cancel()
        return 'stream'
      }
    }
    return null
  }

  try {
    body = response?.body
    if (!body) return { mode: 'no-body' }
    reader = body.getReader()
    const decoder = suppliedDecoder || new TextDecoder()
    let sseBuf = ''
    while (true) {
      if (!active()) { cancel(); return { mode: 'aborted' } }
      let chunk
      try {
        chunk = await readChunk(reader, { signal, idleTimeoutMs, setTimeoutFn, clearTimeoutFn })
      } catch (error) {
        if (!active()) { cancel(); return { mode: 'aborted' } }
        throw error
      }
      if (chunk?.idleTimeout) {
        cancel()
        if (!active()) return { mode: 'aborted' }
        const seconds = Math.max(1, Math.round(idleTimeoutMs / 1000))
        const event = { event: 'error', data: {
          error: `The answer stream received no data for ${seconds} seconds. Please retry.`,
          code: 'stream_idle_timeout',
        } }
        const result = onIdleTimeout
          ? await onIdleTimeout(event)
          : await onEvent?.(event)
        return { mode: result === 'stop' ? 'stopped' : 'incomplete', reason: 'idle_timeout' }
      }
      if (chunk?.aborted || !active()) { cancel(); return { mode: 'aborted' } }
      if (chunk.done) break

      sseBuf += decoder.decode(chunk.value, { stream: true })
      const split = splitSseBuffer(sseBuf)
      sseBuf = split.rest
      const terminal = await dispatch(split.events)
      if (terminal) return { mode: terminal }
    }

    sseBuf += decoder.decode()
    if (sseBuf.trim()) {
      const split = splitSseBuffer(`${sseBuf}\n\n`)
      const terminal = await dispatch(split.events)
      if (terminal) return { mode: terminal }
    }
    if (!active()) { cancel(); return { mode: 'aborted' } }
    const result = await onEvent?.({ event: 'error', data: {
      error: 'The answer stream disconnected before completion. Please retry.',
    } })
    return { mode: result === 'stop' ? 'stopped' : 'incomplete' }
  } catch (error) {
    // Callback, decoder, reader-acquisition, and read failures must not leave a
    // locked body or an armed response deadline behind.
    cancel()
    throw error
  } finally {
    releaseResponse(response)
  }
}
