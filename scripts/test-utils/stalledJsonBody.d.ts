import type { Mock } from 'vitest'

export function verifyStalledJsonBodyTimeout(options: {
  fetchMock: Mock
  startRequest: () => Promise<unknown>
  message: string
  timeoutMs?: number
}): Promise<void>
