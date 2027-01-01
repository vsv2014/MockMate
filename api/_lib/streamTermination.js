const DONE_FIELD = 'data: [DONE]'
const MAX_LINE_PREFIX = DONE_FIELD.length + 1

// The SDK consumes [DONE] internally. Observe its bytes on the same response body
// so a clean HTTP EOF alone cannot make a partial answer look complete.
export function observeStreamTermination({ onResponse } = {}) {
  let done = false
  let line = ''
  let skipLF = false
  let dataLines = 0
  let doneLine = false

  function endLine() {
    if (!line) {
      if (dataLines === 1 && doneLine) done = true
      dataLines = 0
    } else if (line === 'data' || line.startsWith('data:')) {
      dataLines = Math.min(2, dataLines + 1)
      doneLine = line === DONE_FIELD || line === 'data:[DONE]'
    }
    line = ''
  }

  return {
    get done() { return done },
    async fetch(...args) {
      const response = await globalThis.fetch(...args)
      // Optional observer (e.g. quota-header capture): must never break the stream.
      try { onResponse?.(response) } catch {}
      if (!response.ok || !response.body) return response
      const body = response.body.pipeThrough(new TransformStream({
        transform(chunk, controller) {
          for (let index = 0; index < chunk.length && !done; index++) {
            const byte = chunk[index]
            const ignore = skipLF && byte === 10
            skipLF = byte === 13
            if (ignore) continue
            if (skipLF || byte === 10) endLine()
            // Keep an extra byte to distinguish a marker from a longer value.
            else if (line.length < MAX_LINE_PREFIX) line += String.fromCharCode(byte)
          }
          controller.enqueue(chunk)
        },
      }))
      const observed = new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers })
      Object.defineProperties(observed, {
        url: { value: response.url },
        redirected: { value: response.redirected },
        type: { value: response.type },
      })
      return observed
    },
  }
}
