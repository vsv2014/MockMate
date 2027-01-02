export const CODE_RUNNER_DISABLED_MESSAGE = 'In-app JavaScript execution is disabled because a web worker is not a security sandbox.'

// Keep the old API as a fail-closed compatibility gate. In particular, do not
// treat a Worker, proxy, denylist, or timeout as a security boundary.
export function canRunLanguage() { return false }

export async function runJavaScriptIsolated() {
  return { ok: false, error: CODE_RUNNER_DISABLED_MESSAGE, disabled: true }
}
