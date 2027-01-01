export const RELEASE_RESPONSE: unique symbol

export type FetchWithDeadlineOptions = RequestInit & {
  timeoutMs?: number
  headerTimeoutMs?: number
  fetchImpl?: (url: string, options?: RequestInit) => Promise<Response>
  setTimeoutFn?: (callback: () => void, timeoutMs: number) => any
  clearTimeoutFn?: (timer: any) => void
}

export function fetchWithDeadline(url: string, options?: FetchWithDeadlineOptions): Promise<Response>
export function releaseResponse(response: Response | null | undefined): void
export function cancelResponse(response: Response | null | undefined, reason?: unknown): Promise<void>
export function readBoundedJSON(response: Response, maxBytes: number): Promise<unknown>
export function readLimitedResponseBytes(response: Response, maxBytes: number, options?: { signal?: AbortSignal }): Promise<Uint8Array>
