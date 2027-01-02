// Final JSON error handler for the hosted backend.
//
// Without this middleware, Express's default handler replies to unhandled
// errors with an HTML/text body, derives a nonsense status for errors that
// carry none (e.g. CORS rejections became silent 500s), leaks err.stack in
// the response body outside production, and logs nothing server-side. This
// handler logs unrecovered (5xx) failures once as a structured stderr error
// and answers everything in the API's JSON shape. Client errors (<500) are
// not logged here: the http access log already records them at warn level.
import { logEvent } from '../../../api/_lib/traceContext.js'

export function httpErrorStatus(error) {
  const status = Number(error?.status || error?.statusCode)
  return Number.isInteger(status) && status >= 400 && status <= 599 ? status : 500
}

export function createErrorHandler() {
  return (error, req, res, next) => {
    if (res.headersSent) return next(error)
    const status = httpErrorStatus(error)
    if (status >= 500) {
      logEvent('error', 'http', 'unhandled_error', {
        errorName: error?.name || 'Error',
        message: String(error?.message || error || 'unknown').slice(0, 500),
        method: req.method,
        path: req.path,
        status,
      })
    }
    const message = status >= 500 ? 'Internal Server Error' : String(error?.message || 'Request failed').slice(0, 240)
    res.status(status).json({ error: message })
  }
}
