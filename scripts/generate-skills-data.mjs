// Generate public/skills-data.js from the canonical skill sources
// (skills/<name>/SKILL.md frontmatter). This is the single trusted source
// for the website skills hub — never hand-edit the generated file.
//
// Usage: node scripts/generate-skills-data.mjs [--check]
//   --check: exit 1 if the committed file is stale (used in CI)
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseFrontmatter } from './skill-package.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SKILLS_DIR = join(ROOT, 'skills')
const OUT = join(ROOT, 'public', 'skills-data.js')

const AGENTS = [
  { id: 'claude-code', label: 'Claude Code', flag: 'verified' },
  { id: 'codex', label: 'Codex', flag: 'verified' },
  { id: 'cursor', label: 'Cursor', flag: 'verified' },
  { id: '', label: 'Other Agent Skills agent', flag: 'standard' },
]

function collect() {
  const skills = []
  for (const entry of readdirSync(SKILLS_DIR, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory() || entry.name === 'dist') continue
    const skillMd = join(SKILLS_DIR, entry.name, 'SKILL.md')
    if (!existsSync(skillMd)) throw new Error(`Missing SKILL.md: ${entry.name}`)
    const { data } = parseFrontmatter(readFileSync(skillMd, 'utf8'))
    if (data.name !== entry.name) throw new Error(`name/dir mismatch: ${data.name} vs ${entry.name}`)
    skills.push({
      name: data.name,
      version: data.metadata?.version ?? '',
      license: data.license ?? '',
      description: data.description ?? '',
      // One-line summary for cards: first sentence of the description.
      summary: (data.description ?? '').split(/(?<=\.)\s+/)[0],
      source: `https://github.com/vsv2014/MockMate/tree/main/skills/${data.name}`,
      readme: `https://github.com/vsv2014/MockMate/blob/main/skills/${data.name}/README.md`,
    })
  }
  if (skills.length < 9) throw new Error(`expected >=9 skills, found ${skills.length}`)
  return skills
}

const bundle = {
  generatedFrom: 'skills/*/SKILL.md frontmatter (scripts/generate-skills-data.mjs)',
  bundleVersion: JSON.parse(readFileSync(join(ROOT, 'plugin.json'), 'utf8')).version,
  skills: collect(),
  agents: AGENTS,
}

const banner = `// GENERATED FILE — do not edit. Regenerate: node scripts/generate-skills-data.mjs\n`
const body = banner + `window.MOCKMATE_SKILLS = ${JSON.stringify(bundle, null, 2)}\n`

if (process.argv.includes('--check')) {
  const current = existsSync(OUT) ? readFileSync(OUT, 'utf8') : ''
  if (current !== body) {
    console.error('public/skills-data.js is stale — run: node scripts/generate-skills-data.mjs')
    process.exit(1)
  }
  console.log(`✓ skills-data.js fresh (${bundle.skills.length} skills, bundle v${bundle.bundleVersion})`)
} else {
  writeFileSync(OUT, body)
  console.log(`wrote public/skills-data.js (${bundle.skills.length} skills, bundle v${bundle.bundleVersion})`)
}
