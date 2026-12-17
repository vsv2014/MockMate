import { describe, expect, it } from 'vitest'
import { checkDependencyLock, forbiddenPath } from './verify-public-boundary.mjs'

describe('public boundary', () => {
  it.each(['src/private-commercial/prompt.md', 'public/commercial-skill.zip', 'api/.env.production', 'shared/SKILL.md', 'backend/data.sqlite', 'dist/asset.key'])('rejects private or secret input %s', path => {
    expect(forbiddenPath(path)).toBe(true)
  })
  it.each(['api/_lib/core.js', 'backend/.env.example', 'public/fonts/kanit-400-latin.woff2', 'dist/assets/app.js'])('allows public input %s', path => {
    expect(forbiddenPath(path)).toBe(false)
  })
  it('rejects linked and non-public lockfile dependency sources without rejecting registry tarballs', () => {
    expect(checkDependencyLock({ packages: {
      '': {},
      'node_modules/public': { resolved: 'https://registry.npmjs.org/public/-/public-1.0.0.tgz' },
      'node_modules/local': { link: true },
      'node_modules/internal': { resolved: 'https://packages.example.invalid/package.tgz' },
      'node_modules/private': { resolved: 'file:../private' },
    } })).toEqual(['node_modules/local', 'node_modules/internal', 'node_modules/private'])
  })
})
