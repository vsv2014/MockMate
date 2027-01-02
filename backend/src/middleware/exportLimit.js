// Rate limit for the account data-export routes.
//
// `GET /me/export*` is the heaviest read path in the backend: each page reads a
// whole account collection slice and serialises it. The general `/api` limiter
// never sees these routes (they live under `/me`), so without a limiter of their
// own a leaked token could be replayed to drain an account page after page at any
// rate. The budget below still allows a real person to page through thousands of
// rows: 30 requests/minute at the router's 200-row page size is ~6,000 rows/minute.
import { rateLimit } from 'express-rate-limit'

export const EXPORT_LIMIT_WINDOW_MS = 60_000
export const EXPORT_LIMIT_MAX = 30
export const EXPORT_LIMIT_MESSAGE = { error: 'Too many export requests. Please wait a moment.' }

/**
 * @param {{ windowMs?: number, max?: number }} [options] overridden only by tests;
 * production must use the exported budget so the release smoke exercises the shape
 * users actually get.
 */
export function createExportLimiter({ windowMs = EXPORT_LIMIT_WINDOW_MS, max = EXPORT_LIMIT_MAX } = {}) {
  return rateLimit({
    windowMs,
    limit: max,
    standardHeaders: true,
    legacyHeaders: false,
    message: EXPORT_LIMIT_MESSAGE,
  })
}
