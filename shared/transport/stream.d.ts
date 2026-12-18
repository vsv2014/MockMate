export const STREAM_HEADER_TIMEOUT_MS: number
export const STREAM_IDLE_TIMEOUT_MS: number
export const STREAM_TERMINAL_EVENTS: readonly ('done' | 'skip' | 'error')[]

export type SseEvent = {
  event: string | undefined
  data: unknown
  raw: string
}

export function splitSseBuffer(buffer?: string): { events: SseEvent[]; rest: string }

export function consumeSseStream(options?: {
  response: Response
  signal?: AbortSignal
  isCurrent?: () => boolean
  onEvent?: (event: SseEvent) => void | 'stop' | Promise<void | 'stop'>
  onIdleTimeout?: (event: SseEvent) => void | 'stop' | Promise<void | 'stop'>
  idleTimeoutMs?: number
  setTimeoutFn?: (callback: () => void, timeoutMs: number) => any
  clearTimeoutFn?: (timer: any) => void
  decoder?: TextDecoder
}): Promise<{
  mode: 'no-body' | 'aborted' | 'stopped' | 'stream' | 'incomplete'
  reason?: 'idle_timeout'
}>
