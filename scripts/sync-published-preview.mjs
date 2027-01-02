#!/usr/bin/env node
// Reconcile only the public unsigned preview channel. Never create a release,
// promote an Actions artifact, trust a draft, or change source versions.
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { compareVersions, readRelease, validateRelease, writeRelease, checkRelease } from './release-metadata.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const TAG = /^v\d+\.\d+\.\d+$/
const SHA = /^[a-f0-9]{40}$/
const DIGEST = /^sha256:([a-f0-9]{64})$/i

export function selectPreview(releases, current) {
  // GitHub 'latest' excludes prereleases; sort numeric versions, not dates
  // or lexical tag order, and never downgrade the recorded release.
  return releases.filter(r => r.draft === false && r.prerelease === true && TAG.test(r.tag_name) &&
    compareVersions(r.tag_name.slice(1), current.sourceVersion) <= 0 &&
    compareVersions(r.tag_name.slice(1), current.published.tag.slice(1)) > 0)
    .sort((a, b) => compareVersions(b.tag_name.slice(1), a.tag_name.slice(1)))[0] || null
}

export function previewMetadata(current, release, { checksumText, commit, sourceVersion }) {
  const tag = release.tag_name
  if (!selectPreview([release], current)) throw new Error('Not a newer public preview')
  if (!SHA.test(commit) || sourceVersion !== tag.slice(1)) throw new Error('Tag commit/version mismatch')
  if (!release.published_at || !/^\d{4}-\d{2}-\d{2}T/.test(release.published_at)) throw new Error('Release has no publication date')
  const installer = `MockMate-Personal-Preview-${tag.slice(1)}-UNSIGNED.exe`
  const expectedNames = [installer, 'SHA256SUMS.txt', 'PERSONAL-PREVIEW-NOTICE.txt']
  const assets = release.assets || []
  if (assets.length !== expectedNames.length ||
      expectedNames.some(name => assets.filter(a => a.name === name && a.state === 'uploaded' && a.size > 0).length !== 1)) {
    throw new Error('Expected exactly the preview installer, checksum and notice; no updater or other binary')
  }
  const digest = DIGEST.exec(assets.find(a => a.name === installer).digest || '')?.[1]?.toLowerCase()
  if (!digest) throw new Error('Installer asset has no GitHub SHA-256 digest')
  const lines = checksumText.replace(/^\uFEFF/, '').trim().split(/\r?\n/)
  const match = /^([a-f0-9]{64}) [ *](.+)$/i.exec(lines[0] || '')
  if (lines.length !== 1 || !match || match[2] !== installer || match[1].toLowerCase() !== digest) {
    throw new Error('Published checksum does not match the exact installer digest')
  }
  return validateRelease({
    ...current,
    channel: 'unsigned Windows x64 preview',
    platforms: { windows: 'preview', macos: 'source-only', linux: 'source-only' },
    published: { tag, date: release.published_at.slice(0, 10), commit, installerAsset: installer,
      sha256: digest, manualUpdate: true, byokOnly: true },
  })
}

function run(root = ROOT) {
  const current = readRelease(root)
  const before = checkRelease(root)
  if (before.stale.length || before.workflowProblems.length) throw new Error('Existing generated metadata is out of sync')
  const command = (program, args) => execFileSync(program, args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim()
  const releases = JSON.parse(command('gh', ['api', '--paginate', '--slurp', `repos/${current.repository}/releases?per_page=100`])).flat()
  const candidate = selectPreview(releases, current)
  if (!candidate) {
    console.log(`No newer published Windows preview; retaining ${current.published.tag} (source v${current.sourceVersion}).`)
    return
  }
  // Resolve the immutable tag (not release.target_commitish, which may be "main")
  // and require its exact commit to be in checked-out main history.
  const tag = candidate.tag_name
  command('git', ['fetch', 'origin', `refs/tags/${tag}:refs/tags/${tag}`])
  const commit = command('git', ['rev-parse', `${tag}^{commit}`])
  command('git', ['merge-base', '--is-ancestor', commit, 'HEAD'])
  const sourceVersion = JSON.parse(command('git', ['show', `${commit}:package.json`])).version
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'mockmate-preview-'))
  try {
    command('gh', ['release', 'download', tag, '--repo', current.repository, '--pattern', 'SHA256SUMS.txt', '--dir', temp])
    const next = previewMetadata(current, candidate, { checksumText: fs.readFileSync(path.join(temp, 'SHA256SUMS.txt'), 'utf8'), commit, sourceVersion })
    // All release checks happened before the first write. Never modify source
    // manifests' version, and regenerating is deterministic.
    fs.writeFileSync(path.join(root, 'release-metadata.json'), JSON.stringify(next, null, 2) + '\n')
    writeRelease(root)
    const after = checkRelease(root)
    if (after.stale.length || after.workflowProblems.length) throw new Error('Generated release checks failed')
    console.log(`Reconciled verified published preview ${tag} from ${commit}.`)
  } finally { fs.rmSync(temp, { recursive: true, force: true }) }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { run() } catch (error) { console.error(error.message); process.exitCode = 1 }
}
