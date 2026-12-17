// One operation-wide deadline, independent of provider retries and response headers.
// The caller owns durable storage writes: race only cancellable external work,
// never a write whose result must be reconciled before another attempt can start.
export const REHEARSAL_CLIENT_TIMEOUT_MS = 180_000
export const REHEARSAL_STAGE_TIMEOUT_MS = 55_000
export const REHEARSAL_FULL_TIMEOUT_MS = 165_000
// The serverless function has a 30-second platform duration.
export const REHEARSAL_SERVERLESS_TIMEOUT_MS = 25_000

export function createEvaluationDeadline({ signal: parentSignal, timeoutMs }) {
  const controller = new AbortController()
  const { signal } = controller
  const relay = () => controller.abort(parentSignal.reason)
  if (parentSignal?.aborted) relay()
  else parentSignal?.addEventListener('abort', relay, { once: true })
  const timer = setTimeout(() => controller.abort(Object.assign(
    new Error('Evaluation timed out. Retry to resume from the last saved grading step.'),
    { code: 'evaluation_timeout', status: 504 }
  )), timeoutMs)
  timer.unref?.()

  async function run(task) {
    signal.throwIfAborted()
    let onAbort
    const interrupted = new Promise((_, reject) => {
      onAbort = () => reject(signal.reason)
      signal.addEventListener('abort', onAbort, { once: true })
    })
    try {
      // The race guarantees a bounded response even if upstream work is
      // uncooperative. It also attaches a handler to late failures.
      const result = await Promise.race([interrupted, Promise.resolve().then(() => {
        signal.throwIfAborted()
        return task(signal)
      })])
      signal.throwIfAborted()
      return result
    } finally {
      signal.removeEventListener('abort', onAbort)
    }
  }
  return {
    signal, run,
    dispose() {
      clearTimeout(timer)
      parentSignal?.removeEventListener('abort', relay)
    },
  }
}

export async function withEvaluationDeadline(task, options) {
  const deadline = createEvaluationDeadline(options)
  try { return await deadline.run(task) }
  finally { deadline.dispose() }
}
