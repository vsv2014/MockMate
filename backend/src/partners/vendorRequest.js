// Server/developer vendor transport. Never include request bodies, responses,
// URLs or underlying exception messages in diagnostics.
import { fetchWithDeadline, cancelResponse, readBoundedJSON } from '../../../shared/transport/httpCore.js'

const MAX_BYTES = 1_048_576

export function permit(options) {
  if (options?.authorized !== true || typeof options.apiKey !== 'string' || !options.apiKey.trim())
    throw new Error('An authorized vendor pilot and server-side API key are required.')
}

export async function requestJSON(url, opts, { fetchImpl, signal, accepted = [200] } = {}) {
  let response
  try {
    response = await fetchWithDeadline(url, { ...opts, redirect: 'error', timeoutMs: 10_000, fetchImpl, signal })
    if (!accepted.includes(response.status)) throw new Error('Vendor HTTP ' + response.status)
    if (response.status === 409) return { status: 'conflict' }
    try { return await readBoundedJSON(response, MAX_BYTES) }
    catch (err) {
      if (err?.code === 'response_too_large') throw new Error('Vendor response too large.')
      if (err?.code === 'invalid_json') throw new Error('Invalid vendor JSON response.')
      throw err
    }
  } catch (err) {
    if (/^Vendor (HTTP \d+|response too large\.)$|^Invalid vendor JSON response\.$/.test(err?.message)) throw err
    throw new Error('Vendor request failed or was cancelled. Do not automatically retry a paid operation.')
  } finally { await cancelResponse(response) }
}
