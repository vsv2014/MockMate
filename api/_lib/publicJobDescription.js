import { fetchPublicJobDescription } from '../../shared/companyBoards.js'
import { fetchWithTimeout } from './http.js'

/**
 * Server-side, read-only public posting fetch. The renderer supplies only a URL;
 * the ATS transport and timeout stay out of the browser/CSP boundary.
 */
export async function publicJobDescription({ url, signal } = {}) {
  if (typeof url !== 'string' || !url.trim()) {
    const error = new Error('Enter a public Greenhouse or Lever posting URL.')
    error.status = 400
    error.code = 'unsupported_job_url'
    throw error
  }
  return fetchPublicJobDescription(url.trim(), (fetchUrl, options) =>
    fetchWithTimeout(fetchUrl, { ...options, signal }, 10000))
}
