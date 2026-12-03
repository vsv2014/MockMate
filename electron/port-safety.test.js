import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const main = fs.readFileSync(path.join(here, 'main.cjs'), 'utf8')
const probe = fs.readFileSync(path.join(here, 'local-service-probe.cjs'), 'utf8')

describe('Electron local port safety', () => {
  it('never force-kills an unknown process that owns a preferred port', () => {
    for (const source of [main, probe]) {
      expect(source).not.toMatch(/taskkill\s+\/PID/i)
      expect(source).not.toMatch(/fuser\s+-k/i)
      expect(source).not.toMatch(/process\.kill\s*\(/)
      expect(source).not.toMatch(/execSync\s*\(/)
    }
  })
})
