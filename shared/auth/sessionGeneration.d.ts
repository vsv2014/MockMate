export function createGeneration(label?: string): {
  label: string
  current(): number
  bump(): number
  isCurrent(generation: number): boolean
  start(): { signal: AbortSignal; isCurrent(): boolean; finish(): void }
}
export function createAuthenticationGeneration(): {
  current(): number
  start(canCommit?: () => boolean): () => boolean
  invalidate(): void
}
export function createCredentialGeneration(): {
  current(): number
  snapshot(): number
  advance(): number
  isCurrent(expected: number): boolean
  exclusive<T>(operation: () => Promise<T>): Promise<T>
}
