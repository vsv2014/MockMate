/* Inert compatibility asset. Untrusted JavaScript is not executed in a worker. */
self.onmessage = event => {
  self.postMessage({
    id: event.data?.id,
    ok: false,
    error: 'In-app JavaScript execution is disabled for security.',
  })
}
