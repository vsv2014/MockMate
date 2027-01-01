import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  applyGeneratedBlock, applyInlineFact, buildDocUpdates, collectDrift, computeRepoFacts,
  numberWord, renderRepoFactsBlock, renderSkillsIndexBlock, updateMarkdown,
} from './generate-docs-facts.mjs'
import { checkArchitectureBoundaries } from './verify-architecture-boundaries.mjs'

const tempRoots = []
afterEach(() => {
  for (const dir of tempRoots.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

function fixtureTree(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mockmate-docs-facts-'))
  tempRoots.push(root)
  for (const rel of files) {
    const file = path.join(root, rel)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, rel.endsWith('.md') ? '# fixture\n' : '// fixture\n')
  }
  return root
}

describe('generated-block replacement', () => {
  const doc = 'before\n<!-- BEGIN GENERATED: facts -->\nold\n<!-- END GENERATED: facts -->\nafter\n'

  it('replaces inner content and is idempotent', () => {
    const once = applyGeneratedBlock(doc, 'facts', 'new\nlines')
    expect(once).toBe('before\n<!-- BEGIN GENERATED: facts -->\nnew\nlines\n<!-- END GENERATED: facts -->\nafter\n')
    expect(applyGeneratedBlock(once, 'facts', 'new\nlines')).toBe(once)
  })

  it('throws when the block is missing or duplicated', () => {
    expect(() => applyGeneratedBlock('no markers\n', 'facts', 'x')).toThrow(/exactly one/)
    expect(() => applyGeneratedBlock(doc + doc, 'facts', 'x')).toThrow(/exactly one/)
  })

  it('replaces inline facts and throws when absent', () => {
    const md = 'There are <!-- generated:count-word -->Nine<!-- /generated:count-word --> skills.'
    expect(applyInlineFact(md, 'count-word', 'Ten'))
      .toBe('There are <!-- generated:count-word -->Ten<!-- /generated:count-word --> skills.')
    expect(() => applyInlineFact(md, 'missing', 'x')).toThrow(/exactly one/)
  })

  it('round-trips CRLF docs (Windows autocrlf checkout) without phantom drift', () => {
    const crlf = 'before\r\n<!-- BEGIN GENERATED: facts -->\r\nold\r\n<!-- END GENERATED: facts -->\r\nafter\r\n'
    const updated = updateMarkdown(crlf, { blocks: { facts: 'new\nlines' } })
    expect(updated).toBe(
      'before\r\n<!-- BEGIN GENERATED: facts -->\r\nnew\r\nlines\r\n<!-- END GENERATED: facts -->\r\nafter\r\n',
    )
    expect(updateMarkdown(updated, { blocks: { facts: 'new\nlines' } })).toBe(updated)
  })
})

describe('fact rendering', () => {
  it('spells small numbers and falls back to digits', () => {
    expect(numberWord(0)).toBe('Zero')
    expect(numberWord(9)).toBe('Nine')
    expect(numberWord(20)).toBe('Twenty')
    expect(numberWord(21)).toBe('21')
    expect(numberWord(-1)).toBe('-1')
  })

  it('renders the architecture table deterministically', () => {
    const facts = {
      areas: [{ root: 'src', modules: 117 }, { root: 'backend', modules: 50 }],
      entries: ['server.js', 'vite.config.js'],
      testFiles: 260,
      skills: ['skill-one'],
    }
    const arch = { modules: 170, contracts: 9, exceptions: 8 }
    const block = renderRepoFactsBlock({ arch, facts })
    expect(block).toContain('| Architecture-scanned modules | 170 |')
    expect(block).toContain('| Canonical contracts adopted | 9 |')
    expect(block).toContain('| Owned privileged exceptions in use | 8 |')
    expect(block).toContain('| Modules in `src/` | 117 |')
    expect(block).toContain('| Modules in `backend/` | 50 |')
    expect(block).toContain('| Root entry modules | 2 (`server.js`, `vite.config.js`) |')
    expect(block).toContain('| Test/spec files in scan roots | 260 |')
    expect(block).toContain('| Public skills | 1 |')
    expect(renderRepoFactsBlock({ arch, facts })).toBe(block)
  })

  it('renders the skills index with count and names', () => {
    expect(renderSkillsIndexBlock(['b-skill', 'a-skill']))
      .toContain('**2 public skills:** `b-skill`, `a-skill`')
  })

  it('collects only drifted paths', () => {
    expect(collectDrift([
      { path: 'a.md', before: 'x', after: 'x' },
      { path: 'b.md', before: 'x', after: 'y' },
    ])).toEqual(['b.md'])
  })
})

describe('computeRepoFacts', () => {
  it('counts modules, tests, entries and skills over a fixture tree', () => {
    const root = fixtureTree([
      'src/a.js',
      'src/b.ts',
      'src/a.test.js',
      'src/.hidden.js',
      'src/node_modules/pkg/index.js',
      'backend/src/x.js',
      'server.js',
      'skills/skill-one/SKILL.md',
      'skills/skill-two/SKILL.md',
      'skills/dist/stale.js',
    ])
    const config = { privileged: { scanRoots: ['src', 'backend'], entries: ['server.js', 'missing.js'] } }
    const facts = computeRepoFacts(root, config)
    expect(facts.areas).toEqual([
      { root: 'src', modules: 2 },
      { root: 'backend', modules: 1 },
    ])
    expect(facts.testFiles).toBe(1)
    expect(facts.entries).toEqual(['server.js'])
    expect(facts.skills).toEqual(['skill-one', 'skill-two'])
  })
})

describe('repository docs stay in sync', () => {
  it('README, ARCHITECTURE and skills index match the generated facts', () => {
    const root = fileURLToPath(new URL('..', import.meta.url))
    const config = JSON.parse(fs.readFileSync(
      path.join(root, 'scripts/architecture-boundaries.config.json'), 'utf8',
    ))
    const result = checkArchitectureBoundaries(root, config)
    expect(result.errors).toEqual([])
    const arch = { modules: result.files, contracts: result.adoptions, exceptions: result.exceptionsUsed }
    const facts = computeRepoFacts(root, config)
    const drift = collectDrift(buildDocUpdates(root, { arch, facts }))
    expect(drift).toEqual([])
  }, 30_000)
})
