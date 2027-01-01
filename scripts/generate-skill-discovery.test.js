// Tests for machine-readable skill discovery / publisher registry metadata.
import { describe, it, expect } from 'vitest'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildArtifacts, collectSkills, readyCommand } from './generate-skill-discovery.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const DISCOVERY_DIR = join(ROOT, 'public', '.well-known', 'agent-skills')
const DISCOVERY = join(DISCOVERY_DIR, 'index.json')
const REGISTRY = join(ROOT, 'skills', 'registry.json')
const SITE_URL = 'https://mock-mate-theta-nine.vercel.app'

function skillDirs() {
  return readdirSync(join(ROOT, 'skills'), { withFileTypes: true })
    .filter(entry => entry.isDirectory() && entry.name !== 'dist')
    .map(entry => entry.name)
    .sort()
}

function sha256(bytes) {
  return `sha256:${createHash('sha256').update(bytes).digest('hex')}`
}

describe('skill discovery artifacts', () => {
  it('are committed and match the canonical generator output', () => {
    const artifacts = buildArtifacts()
    const expectedFiles = [DISCOVERY, REGISTRY, ...skillDirs().map(name => join(DISCOVERY_DIR, `${name}.zip`))]
    expect(Object.keys(artifacts).sort()).toEqual(expectedFiles.sort())
    for (const [file, expected] of Object.entries(artifacts)) {
      expect(existsSync(file), `missing ${file}`).toBe(true)
      const actual = readFileSync(file)
      if (Buffer.isBuffer(expected)) expect(actual.equals(expected)).toBe(true)
      else expect(actual.toString('utf8')).toBe(expected)
    }
  })

  it('covers every skill with a complete archive and a matching SHA-256 digest', () => {
    const index = JSON.parse(readFileSync(DISCOVERY, 'utf8'))
    expect(index.$schema).toBe('https://schemas.agentskills.io/discovery/0.2.0/schema.json')
    expect(index.skills.map(skill => skill.name)).toEqual(skillDirs())
    for (const entry of index.skills) {
      expect(entry.type).toBe('archive')
      expect(entry.description.length).toBeGreaterThan(0)
      expect(entry.description.length).toBeLessThanOrEqual(1024)
      expect(entry.url).toBe(`${SITE_URL}/.well-known/agent-skills/${entry.name}.zip`)
      const archive = readFileSync(join(DISCOVERY_DIR, `${entry.name}.zip`))
      expect(entry.digest).toBe(sha256(archive))
      const source = readFileSync(join(ROOT, 'skills', entry.name, 'SKILL.md'))
      const registryEntry = JSON.parse(readFileSync(REGISTRY, 'utf8')).skills.find(skill => skill.name === entry.name)
      expect(registryEntry.sourceDigest).toBe(sha256(source))
      expect(registryEntry.artifactSha256).toBe(entry.digest)
    }
  })

  it('publishes exact ready install commands for every skill and documented agent', () => {
    const registry = JSON.parse(readFileSync(REGISTRY, 'utf8'))
    expect(registry.license).toBe('MIT')
    expect(registry.repository).toBe('https://github.com/vsv2014/MockMate')
    expect(registry.skills.map(skill => skill.name)).toEqual(skillDirs())
    expect(registry.agents.map(agent => agent.id)).toContain('claude-code')
    for (const skill of registry.skills) {
      expect(skill.version).toBe('1.0.0')
      expect(skill.license).toBe('MIT')
      expect(skill.type).toBe('archive')
      expect(skill.skillsShCommand).toBe(`npx skills add vsv2014/MockMate --skill ${skill.name}`)
      for (const agent of registry.agents) {
        expect(skill.readyCommands[agent.id]).toBe(readyCommand(skill.name, agent.id))
      }
      expect(skill.readyCommands['claude-code']).toBe(
        `npx skills add https://github.com/vsv2014/MockMate --skill ${skill.name} -a claude-code`,
      )
    }
  })

  it('stays consistent with skills.sh.json groupings', () => {
    const groupings = JSON.parse(readFileSync(join(ROOT, 'skills.sh.json'), 'utf8')).groupings
    const grouped = groupings.flatMap(group => group.skills).sort()
    expect(grouped).toEqual(skillDirs())
    expect(collectSkills().map(skill => skill.name)).toEqual(grouped)
  })
})
