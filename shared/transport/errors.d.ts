export class ApiError extends Error {
  constructor(message: string, status?: number, options?: string | {
    code?: string
    retryAfterMs?: number
    field?: string
    errors?: Record<string, unknown>
    cause?: unknown
  })
  status: number
  code?: string
  retryAfterMs?: number
  field?: string
  errors?: Record<string, unknown>
  cause?: unknown
}
export function isOfflineApiError(error: unknown): error is ApiError
export function httpError(status: number, data: any, headers: Headers): ApiError
export function responseError(response: Response, options?: { releaseResponse?: (response: Response) => void }): Promise<ApiError>
export function formatLiveError(error: unknown): string
