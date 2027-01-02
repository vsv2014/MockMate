export const CODE_RUNNER_WORKER_CSP = [
  "default-src 'none'",
  // A worker is not a security sandbox; never permit dynamic evaluation.
  "script-src 'self'",
  "connect-src 'none'",
  "worker-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
].join('; ')

