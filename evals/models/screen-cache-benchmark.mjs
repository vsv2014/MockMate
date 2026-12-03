import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { percentile } from './benchmark.mjs'

// Pass one or more checkout roots. No capture, provider request or user data.
const roots = process.argv.slice(2)
const sampleCount = 1024
const warmupCount = 100
const imageBytes = 210 * 1024
const image = Buffer.alloc(imageBytes, 0x61).toString('base64')
const options = {
  language: 'JavaScript',
  style: 'balanced',
  context: JSON.stringify({ mime: 'image/jpeg', displayId: 'fixture-display', continuationMode: 'new' }),
}

for (const root of roots.length ? roots : ['.']) {
  const { screenFingerprint } = await import(pathToFileURL(resolve(root, 'shared/screenContext.js')))
  for (let i = 0; i < warmupCount; i++) await screenFingerprint(image, options)
  const durations = []
  for (let i = 0; i < sampleCount; i++) {
    const start = performance.now()
    const key = await screenFingerprint(image, options)
    if (!key) throw new Error('Screenshot fingerprint unavailable')
    durations.push(performance.now() - start)
  }
  const quantile = p => +percentile(durations, p).toFixed(4)
  console.log(JSON.stringify({
    root, samples: sampleCount, warmups: warmupCount, imageBytes,
    p50Ms: quantile(0.50), p95Ms: quantile(0.95), p99Ms: quantile(0.99),
  }))
}
