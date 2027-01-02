// Generate machine-readable skill discovery and publisher registry metadata
// from the canonical skills/<name>/SKILL.md files.
//
// Artifacts:
//   public/.well-known/agent-skills/index.json  — Agent Skills Discovery draft v0.2.0
//   public/.well-known/agent-skills/<name>.zip — complete, deterministic skill archives
//   skills/registry.json                        — publisher registry entry with exact
//                                                  ready install commands
//
// The index follows https://github.com/cloudflare/agent-skills-discovery-rfc
// (draft v0.2.0). Skills with supporting files use archive entries, as required
// by that draft. The registry is publisher-owned metadata; an external directory
// must explicitly consume or refresh it — merely committing it does not update
// ANG Skills or skills.sh.
//
// Usage: node scripts/generate-skill-discovery.mjs [--check]
//   --check: exit 1 if any committed artifact is stale (used in Skills CI)
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildSkill, parseFrontmatter } from './skill-package.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SKILLS_DIR = join(ROOT, 'skills')
const DISCOVERY_DIR = join(ROOT, 'public', '.well-known', 'agent-skills')
const DISCOVERY_INDEX = join(DISCOVERY_DIR, 'index.json')
const REGISTRY = join(ROOT, 'skills', 'registry.json')

const REPO_URL = 'https://github.com/vsv2014/MockMate'
const REPO_SLUG = 'vsv2014/MockMate'
const SITE_URL = 'https://mock-mate-theta-nine.vercel.app'
const DISCOVERY_SCHEMA = 'https://schemas.agentskills.io/discovery/0.2.0/schema.json'

// `verification` records what has actually been executed in this repository;
// `documented` means the CLI flag is supported by the skills CLI and the
// agent is listed in docs/DISTRIBUTION_REGISTRY.md, not yet live-tested here.
const AGENTS = [
  { id: 'claude-code', label: 'Claude Code', verification: 'cli-verified' },
  { id: 'codex', label: 'Codex', verification: 'cli-verified' },
  { id: 'cursor', label: 'Cursor', verification: 'cli-verified' },
  { id: 'opencode', label: 'OpenCode', verification: 'documented' },
  { id: 'gemini', label: 'Gemini CLI', verification: 'documented' },
  { id: 'github-copilot', label: 'GitHub Copilot', verification: 'documented' },
]

export function readyCommand(skillName, agentId, base = REPO_URL) {
  return `npx skills add ${base} --skill ${skillName} -a ${agentId}`
}

function sha256(bytes) {
  return `sha256:${createHash('sha256').update(bytes).digest('hex')}`
}

export function collectSkills(directory = SKILLS_DIR) {
  const skills = []
  for (const entry of readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory() || entry.name === 'dist') continue
    const skillDir = join(directory, entry.name)
    const skillMd = join(skillDir, 'SKILL.md')
    if (!existsSync(skillMd)) throw new Error(`Missing SKILL.md: ${entry.name}`)
    const bytes = readFileSync(skillMd)
    // Digest over LF-normalized text so the value is stable even on a
    // checkout whose line endings were converted (.gitattributes pins
    // eol=lf; this keeps the digest correct regardless).
    const normalizedBytes = Buffer.from(bytes.toString('utf8').replace(/\r\n/g, '\n'), 'utf8')
    const { data } = parseFrontmatter(bytes.toString('utf8'))
    if (data.name !== entry.name) throw new Error(`name/dir mismatch: ${data.name} vs ${entry.name}`)
    // buildSkill validates the complete skill and creates the same deterministic
    // ZIP representation used by the existing release packaging pipeline.
    const built = buildSkill(skillDir)
    const relativePath = `skills/${entry.name}/SKILL.md`
    const archiveName = `${data.name}.zip`
    skills.push({
      name: data.name,
      version: built.version,
      license: built.license,
      description: data.description ?? '',
      path: relativePath,
      url: `${REPO_URL}/raw/main/${relativePath}`,
      sourceDigest: sha256(normalizedBytes),
      archive: archiveName,
      artifactUrl: `${SITE_URL}/.well-known/agent-skills/${archiveName}`,
      artifactDigest: sha256(built.zip),
      zip: built.zip,
      skillsShCommand: `npx skills add ${REPO_SLUG} --skill ${data.name}`,
      readyCommands: Object.fromEntries(AGENTS.map(agent => [agent.id, readyCommand(data.name, agent.id)])),
    })
  }
  if (skills.length < 9) throw new Error(`expected >=9 skills, found ${skills.length}`)
  return skills
}

export function buildArtifacts(skills = collectSkills()) {
  const bundle = JSON.parse(readFileSync(join(ROOT, 'plugin.json'), 'utf8'))
  const discovery = {
    $schema: DISCOVERY_SCHEMA,
    skills: skills.map(skill => ({
      name: skill.name,
      type: 'archive',
      description: skill.description,
      url: skill.artifactUrl,
      digest: skill.artifactDigest,
    })),
  }
  const registrySkills = skills.map(skill => ({
    name: skill.name,
    version: skill.version,
    license: skill.license,
    description: skill.description,
    path: skill.path,
    url: skill.url,
    sourceDigest: skill.sourceDigest,
    type: 'archive',
    artifact: `.well-known/agent-skills/${skill.archive}`,
    artifactUrl: skill.artifactUrl,
    artifactSha256: skill.artifactDigest,
    skillsShCommand: skill.skillsShCommand,
    readyCommands: skill.readyCommands,
  }))
  const registry = {
    name: bundle.name,
    version: bundle.version,
    license: bundle.license,
    repository: REPO_URL,
    discoveryIndex: `${SITE_URL}/.well-known/agent-skills/index.json`,
    commandTemplate: `npx skills add ${REPO_URL} --skill {skill} -a {agent}`,
    agents: AGENTS,
    skills: registrySkills,
  }
  const artifacts = {
    [DISCOVERY_INDEX]: JSON.stringify(discovery, null, 2) + '\n',
    [REGISTRY]: JSON.stringify(registry, null, 2) + '\n',
  }
  for (const skill of skills) artifacts[join(DISCOVERY_DIR, skill.archive)] = skill.zip
  return artifacts
}

function sameContents(file, expected) {
  if (!existsSync(file)) return false
  const actual = readFileSync(file)
  return Buffer.isBuffer(expected) ? actual.equals(expected) : actual.toString('utf8') === expected
}

function run() {
  const artifacts = buildArtifacts()
  const skillCount = JSON.parse(artifacts[REGISTRY]).skills.length
  const check = process.argv.includes('--check')

  if (check) {
    for (const [file, expected] of Object.entries(artifacts)) {
      if (!sameContents(file, expected)) {
        console.error(`${file} is stale — run: node scripts/generate-skill-discovery.mjs`)
        process.exit(1)
      }
    }
    console.log(`✓ skill discovery index, archives, and registry fresh (${skillCount} skills)`)
  } else {
    for (const [file, contents] of Object.entries(artifacts)) {
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, contents)
    }
    console.log(`wrote discovery index, ${skillCount} archives, and registry (${skillCount + 2} files)`)
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) run()
