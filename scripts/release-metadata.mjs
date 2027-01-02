#!/usr/bin/env node
// Release facts generator — one source (`release-metadata.json`) for every place
// MockMate states its version, installer URL, checksum and platform availability.
//
// Why: a release used to mean hand-editing README, docs/DISTRIBUTION_REGISTRY,
// public/product-release.json, public/download.html, package.json and the mobile
// manifests. Copies drifted, and stale download links survived release notes.
// README even carried `product-release:start/end` markers with no writer at all.
//
// Usage:
//   node scripts/release-metadata.mjs                # write every derived file
//   node scripts/release-metadata.mjs --check        # exit 1 on drift (CI)
//   node scripts/release-metadata.mjs --set-version 1.9.0
//   node scripts/release-metadata.mjs --set-published v1.8.0 --date 2027-01-10 \
//        --commit <sha> --sha256 <hash> --asset <installer.exe>
//
// URLs are derived from repository + tag + asset, never stored, so a link can
// only be wrong if the tag or asset is wrong.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { applyGeneratedBlock, updateMarkdown } from './generated-blocks.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const RELEASE_FILE = 'release-metadata.json'
export const PLATFORM_KEYS = ['windows', 'macos', 'linux']
export const PLATFORM_STATES = ['preview', 'source-only', 'published', 'none']
const SEMVER = /^\d+\.\d+\.\d+$/
const TAG = /^v\d+\.\d+\.\d+$/
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
const HEX = /^[a-f0-9]+$/i

export class ReleaseError extends Error {
  constructor(message, { problems = [] } = {}) {
    super(message)
    this.name = 'ReleaseError'
    this.problems = problems
  }
}

export function readRelease(root = ROOT) {
  return JSON.parse(fs.readFileSync(path.join(root, RELEASE_FILE), 'utf8'))
}

/** Structural validation. Every message names the offending field. */
export function validateRelease(release) {
  const problems = []
  const need = (condition, message) => { if (!condition) problems.push(message) }
  need(release && typeof release === 'object', 'release metadata must be an object')
  if (!release || typeof release !== 'object') throw new ReleaseError('Invalid release metadata', { problems })
  need(release.schemaVersion === 1, 'schemaVersion must be 1')
  need(/^[\w.-]+\/[\w.-]+$/.test(String(release.repository || '')), 'repository must be owner/name')

  const source = String(release.sourceVersion || '')
  need(SEMVER.test(source), `sourceVersion must be x.y.z, got "${source}"`)

  const published = release.published || {}
  const tag = String(published.tag || '')
  need(TAG.test(tag), `published.tag must be vX.Y.Z, got "${tag}"`)
  if (TAG.test(tag) && SEMVER.test(source)) {
    need(compareVersions(tag.slice(1), source) <= 0, `published.tag ${tag} cannot be newer than sourceVersion ${source}`)
  }
  need(ISO_DATE.test(String(published.date || '')), `published.date must be YYYY-MM-DD, got "${published.date}"`)
  need(/^[a-f0-9]{7,40}$/i.test(String(published.commit || '')), 'published.commit must be a 7–40 character hex SHA')
  need(/^[a-f0-9]{64}$/i.test(String(published.sha256 || '')), 'published.sha256 must be 64 hex characters')
  const asset = String(published.installerAsset || '')
  need(asset.length > 0 && !/[/\\]/.test(asset), 'published.installerAsset must be a bare file name')
  if (TAG.test(tag) && asset) {
    // The asset name embeds its own version; a mismatch is how a release page
    // ends up pointing at the previous installer.
    need(asset.includes(tag.slice(1)), `published.installerAsset must contain the tag version ${tag.slice(1)}`)
  }
  need(typeof published.manualUpdate === 'boolean', 'published.manualUpdate must be a boolean')
  need(typeof published.byokOnly === 'boolean', 'published.byokOnly must be a boolean')
  need(typeof release.channel === 'string' && release.channel.trim().length > 0, 'channel must be a non-empty string')

  const platforms = release.platforms || {}
  for (const key of PLATFORM_KEYS) {
    need(PLATFORM_STATES.includes(platforms[key]), `platforms.${key} must be one of ${PLATFORM_STATES.join(', ')}`)
  }
  for (const key of Object.keys(platforms)) {
    need(PLATFORM_KEYS.includes(key), `platforms.${key} is not a supported platform`)
  }
  if (problems.length) throw new ReleaseError(`Invalid ${RELEASE_FILE}: ${problems.join('; ')}`, { problems })
  return release
}

export function compareVersions(a, b) {
  const left = String(a).split('.').map(Number)
  const right = String(b).split('.').map(Number)
  for (let i = 0; i < 3; i += 1) {
    if (left[i] !== right[i]) return left[i] < right[i] ? -1 : 1
  }
  return 0
}

export function derivedUrls(release) {
  const tag = release.published.tag
  const base = `https://github.com/${release.repository}/releases`
  return {
    releasesPage: base,
    tagUrl: `${base}/tag/${tag}`,
    installerUrl: `${base}/download/${tag}/${release.published.installerAsset}`,
    checksumUrl: `${base}/download/${tag}/SHA256SUMS.txt`,
  }
}

const shortSha = sha => String(sha).slice(0, 7)
const note = generator => `_Generated from \`${RELEASE_FILE}\` by \`${generator}\` — do not edit between markers. Run \`npm run release:write\`; CI (\`npm run release:check\`) fails on drift._`

/** README "Get MockMate" download block. */
export function readmeBlock(release) {
  const urls = derivedUrls(release)
  const published = release.published
  return [
    `**[Download the ${published.tag} Windows preview](${urls.tagUrl})** · [Installer](${urls.installerUrl}) · [SHA-256 checksums](${urls.checksumUrl})`,
    '',
    `Published ${published.date} from \`${shortSha(published.commit)}\` · channel: ${release.channel}${published.byokOnly ? ' · BYOK-only' : ''}${published.manualUpdate ? ' · manual updates' : ''}. Windows SmartScreen may warn or block it. Verify the checksum before installing. There is no current public macOS or Linux installer. The source manifest version is ${release.sourceVersion}; changes merged after this preview are not included in its installer.`,
  ].join('\n')
}

/** README "source status" block: what exists vs. what is only in source. */
const PLATFORM_LABELS = { windows: 'Windows', macos: 'macOS', linux: 'Linux' }

// `preview` is a real downloadable artifact (unsigned/prerelease), so it counts as
// published here. Treating only `published` as live made the README announce
// "no builds for Windows" directly above a Windows download link.
const AVAILABLE_STATES = ['published', 'preview']

export function readmeStatusBlock(release) {
  // Platform availability belongs to the published tag, not the newer source
  // manifest. Do not present an older preview as a build of the source version.
  const current = release.published.tag === `v${release.sourceVersion}`
  const unpublished = PLATFORM_KEYS.filter(key => !AVAILABLE_STATES.includes(release.platforms[key]))
  const availability = !current
    ? `**v${release.sourceVersion} source — not publicly released.** The public desktop release remains ${release.published.tag}.`
    : unpublished.length
      ? `**${release.sourceVersion} source.** No ${release.sourceVersion} builds have been published for ${unpublished.map(key => PLATFORM_LABELS[key] || key).join(', ')}.`
      : `**${release.sourceVersion} source.** Every supported platform has a ${release.sourceVersion} build.`
  return [
    `${availability} A physical iPhone requires Apple signing/provisioning. [Builds](https://github.com/${release.repository}/actions)`,
    '',
    note('scripts/release-metadata.mjs'),
  ].join('\n')
}

/** Customer-facing status distinguishes artifacts from source and CI candidates. */
export function websiteStatus(release) {
  const tag = release.published.tag
  const source = `v${release.sourceVersion}`
  return source === tag
    ? `${source} Windows preview published. Newer commits may not be included; mobile store and macOS/Linux releases are separate.`
    : `${source} source — not publicly released. The downloadable Windows preview remains ${tag}. CI candidates are not public releases.`
}

function landingReleaseInlines(release) {
  const urls = derivedUrls(release)
  return {
    'release-badge': `Source: v${release.sourceVersion} · Windows preview: ${release.published.tag}`,
    'release-note': `${release.published.tag} · unsigned Windows x64 preview · BYOK · manual updates`,
    'release-summary': `${websiteStatus(release)} <a href="${urls.tagUrl}">Release notes</a> · <a href="/download.html">Platform availability</a>.`,
  }
}

function dashboardDownloadBlock(release) {
  const urls = derivedUrls(release)
  return [
    `<p style="font-size:12.5px;color:var(--t2);margin-bottom:10px">${websiteStatus(release)} <a href="/download.html">Check platform availability</a>.</p>`,
    `<div class="dl"><a href="${urls.tagUrl}" target="_blank" rel="noopener">↓ Windows preview ${release.published.tag} <span class="os">Unsigned .exe</span></a><a href="${urls.checksumUrl}" target="_blank" rel="noopener">Verify installer checksum <span class="os">SHA-256</span></a><a href="https://github.com/${release.repository}#run-from-source" target="_blank" rel="noopener">macOS / Linux <span class="os">Source; no current public installer</span></a></div>`,
  ].join('\n')
}

/** public/download.html script constants, generated between JS markers. */
export function downloadScriptBlock(release) {
  const urls = derivedUrls(release)
  const published = release.published
  return [
    `  // Generated from ${RELEASE_FILE} — do not edit by hand.`,
    `  var SOURCE_VERSION = '${release.sourceVersion}';`,
    `  var RELEASE_TAG = '${published.tag}';`,
    `  var RELEASE_DATE = '${published.date}';`,
    `  var CHANNEL = '${release.channel.replace(/'/g, "\\'")}';`,
    `  var ASSET = '${published.installerAsset}';`,
    `  var SHA256 = '${published.sha256}';`,
    `  var RELEASE = '${urls.tagUrl}';`,
    `  var EXE = '${urls.installerUrl}';`,
    `  var SUMS = '${urls.checksumUrl}';`,
  ].join('\n')
}

/** docs/DISTRIBUTION_REGISTRY.md generated table. */
export function distributionBlock(release) {
  const urls = derivedUrls(release)
  const published = release.published
  const rows = PLATFORM_KEYS.map(key => `| ${key} | ${release.platforms[key]} |`)
  return [
    note('scripts/release-metadata.mjs'),
    '',
    `| Fact | Value |`,
    `| --- | --- |`,
    `| Source version | ${release.sourceVersion} |`,
    `| Published tag | ${published.tag} (${published.date}) |`,
    `| Channel | ${release.channel} |`,
    `| Installer asset | \`${published.installerAsset}\` |`,
    `| Installer URL | ${urls.installerUrl} |`,
    `| Checksum URL | ${urls.checksumUrl} |`,
    `| SHA-256 | \`${published.sha256}\` |`,
    `| Source commit | \`${published.commit}\` |`,
    `| Manual update | ${published.manualUpdate ? 'yes' : 'no'} |`,
    `| BYOK only | ${published.byokOnly ? 'yes' : 'no'} |`,
    '',
    `| Platform | Availability |`,
    `| --- | --- |`,
    ...rows,
  ].join('\n')
}

/** public/product-release.json, preserving hand-maintained sections. */
export function productReleaseJson(release, existing = {}) {
  const urls = derivedUrls(release)
  const published = release.published
  // Explicit key order so the published manifest reads top-down; hand-maintained
  // sections (sourceFeatures, disclosures) are preserved after the generated ones.
  const { schemaVersion, sourceVersion, channel, published: _p, platforms: _pl, ...handMaintained } = existing
  return {
    schemaVersion: 1,
    sourceVersion: release.sourceVersion,
    channel: release.channel,
    published: {
      tag: published.tag,
      date: published.date,
      channel: release.channel,
      url: urls.tagUrl,
      installer: urls.installerUrl,
      asset: published.installerAsset,
      checksum: urls.checksumUrl,
      sha256: published.sha256,
      commit: published.commit,
      manualUpdate: published.manualUpdate,
      byokOnly: published.byokOnly,
    },
    platforms: { ...existing.platforms, ...release.platforms },
    ...handMaintained,
  }
}

const stripEol = text => String(text).replace(/\r\n/g, '\n')

/**
 * EOL-preserving wrapper. A Windows checkout (`core.autocrlf=true`) carries CRLF,
 * and a generator that only understands LF reports "found 0 blocks" on its own
 * file. Normalize for matching, restore the file's own endings afterwards, so an
 * in-sync CRLF file compares byte-identical instead of producing phantom drift.
 */
function withPreservedEol(source, transform) {
  const eol = String(source).includes('\r\n') ? '\r\n' : '\n'
  const normalized = String(source).replace(/\r\n/g, '\n')
  const updated = transform(normalized)
  return eol === '\r\n' ? updated.replace(/\n/g, '\r\n') : updated
}

/** JS-comment marker replacement inside public/download.html. */
export function applyJsBlock(source, name, body) {
  // The `g` flag matters: without it, String.match() reports capture groups,
  // so a single block would look like three matches.
  const pattern = new RegExp(
    `(/\\* BEGIN GENERATED: ${name} \\*/\\n)[\\s\\S]*?(\\n[ \\t]*/\\* END GENERATED: ${name} \\*/)`,
    'g',
  )
  const matches = String(source).match(pattern) || []
  if (matches.length !== 1) {
    throw new ReleaseError(`expected exactly one JS generated block "${name}", found ${matches.length}`)
  }
  return String(source).replace(pattern, `$1${stripEol(body).trim()}\n$2`)
}

function jsonFile(value, original) {
  const eol = original.includes('\r\n') ? '\r\n' : '\n'
  const text = JSON.stringify(value, null, 2).split('\n').join(eol)
  return original.endsWith('\n') ? `${text}${eol}` : text
}

const readIfPresent = (root, relative) => {
  const file = path.join(root, relative)
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null
}

/**
 * Every file whose content is derived from release-metadata.json. Each entry
 * returns the desired content; the checker compares, the writer writes.
 * `kind: 'json'` entries are skipped when the file is absent (e.g. a workspace
 * without the mobile manifest).
 */
export function releaseTargets(root = ROOT, release = readRelease(root)) {
  validateRelease(release)
  const targets = []
  const push = (relative, transform, kind) => {
    const before = readIfPresent(root, relative)
    if (before === null) return
    let after
    // Name the file in the error: "expected exactly one GENERATED block" is
    // useless without knowing which document lost its markers.
    try { after = transform(before) } catch (error) {
      throw new ReleaseError(`${relative}: ${error.message}`)
    }
    targets.push({ path: relative, kind, before, after })
  }

  push('package.json', before => jsonFile({ ...JSON.parse(before), version: release.sourceVersion }, before), 'json')
  push('package-lock.json', before => {
    const lock = JSON.parse(before)
    lock.version = release.sourceVersion
    if (lock.packages?.['']) lock.packages[''].version = release.sourceVersion
    return jsonFile(lock, before)
  }, 'json')
  push('mobile/package.json', before => jsonFile({ ...JSON.parse(before), version: release.sourceVersion }, before), 'json')
  push('mobile/package-lock.json', before => {
    const lock = JSON.parse(before)
    lock.version = release.sourceVersion
    if (lock.packages?.['']) lock.packages[''].version = release.sourceVersion
    return jsonFile(lock, before)
  }, 'json')
  push('mobile/app.json', before => {
    const app = JSON.parse(before)
    app.expo = { ...(app.expo || {}), version: release.sourceVersion }
    return jsonFile(app, before)
  }, 'json')

  push('public/product-release.json', before => jsonFile(productReleaseJson(release, JSON.parse(before)), before), 'json')

  // Only the two release blocks are touched here. `repo-facts` belongs to
  // scripts/generate-docs-facts.mjs and must never be rewritten by this script.
  push('README.md', before => updateMarkdown(before, {
    blocks: { 'product-release': readmeBlock(release), 'release-status': readmeStatusBlock(release) },
  }), 'markdown')

  push('docs/DISTRIBUTION_REGISTRY.md', before => updateMarkdown(before, {
    blocks: { 'release-facts': distributionBlock(release) },
  }), 'markdown')

  push('public/download.html', before => {
    const updated = withPreservedEol(before, text => applyJsBlock(text, 'release-urls', downloadScriptBlock(release)))
    // Fixture repositories may contain only the script block.
    return updated.includes('class="honest"') ? updateMarkdown(updated, { inlines: { 'release-summary': websiteStatus(release) } }) : updated
  }, 'html')
  push('public/landing.html', before => updateMarkdown(before, { inlines: landingReleaseInlines(release) }), 'html')
  push('public/dashboard.html', before => updateMarkdown(before, { blocks: { 'desktop-download': dashboardDownloadBlock(release) } }), 'html')
  push('public/changelog.html', before => updateMarkdown(before, { inlines: { 'current-release-status': websiteStatus(release) } }), 'html')

  return targets
}

const WORKFLOW_DIR = '.github/workflows'

/**
 * Workflows must derive versions at runtime. A literal version in a workflow is
 * how a release job silently ships last month's tag.
 */
export function workflowLiteralProblems(root = ROOT, release = readRelease(root)) {
  const dir = path.join(root, WORKFLOW_DIR)
  if (!fs.existsSync(dir)) return []
  const needles = [release.sourceVersion, release.published.tag]
  const problems = []
  for (const entry of fs.readdirSync(dir)) {
    if (!/\.ya?ml$/.test(entry)) continue
    const text = fs.readFileSync(path.join(dir, entry), 'utf8')
    text.split('\n').forEach((line, index) => {
      const code = line.replace(/(^|\s)#.*$/, '')
      for (const needle of needles) {
        if (code.includes(needle)) {
          problems.push(`${WORKFLOW_DIR}/${entry}:${index + 1} hardcodes "${needle}"; derive it from package.json or ${RELEASE_FILE}`)
        }
      }
    })
  }
  return problems
}

/**
 * Advisory audit: pages that still spell out the published tag or the source
 * version in hand-written prose. They are not generated (marketing/guide copy
 * needs human wording), so this exists to make the manual remainder countable
 * instead of invisible. It never fails a build on its own.
 */
/** Remove every generated region, in either marker dialect. */
export function stripGeneratedRegions(text) {
  return String(text)
    .replace(/<!-- BEGIN GENERATED: [^>]+-->[\s\S]*?<!-- END GENERATED: [^>]+-->/g, '')
    .replace(/<!-- generated:[^>]+-->[\s\S]*?<!-- \/generated:[^>]+-->/g, '')
    .replace(/\/\* BEGIN GENERATED: [^*]+\*\/[\s\S]*?\/\* END GENERATED: [^*]+\*\//g, '')
}

const AUDIT_ROOTS = ['public', 'docs', 'README.md']
const AUDIT_ALLOWLIST = [
  /RELEASE_NOTES_/, /TEST_RELEASE_/, /CHANGELOG/, /EXECUTION_LEDGER/,
  /VALIDATION_STATUS/, /RELEASE_AUTOMATION/, /distribution-registry/i,
  /DISTRIBUTION_REGISTRY/, /release-metadata\.json$/, /product-release\.json$/,
  /BUSINESS_MARKETING_ARCHIVE/,
]

export function hardcodedCopyAudit(root = ROOT, release = readRelease(root)) {
  const needles = [release.published.tag, release.sourceVersion]
  const findings = []
  const walk = (directory) => {
    const absolute = path.join(root, directory)
    if (!fs.existsSync(absolute)) return
    for (const entry of fs.readdirSync(absolute, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue
      const relative = path.posix.join(directory, entry.name)
      if (entry.isDirectory()) { walk(relative); continue }
      if (!/\.(?:md|html|json)$/.test(entry.name)) continue
      if (AUDIT_ALLOWLIST.some(pattern => pattern.test(relative))) continue
      const text = stripGeneratedRegions(fs.readFileSync(path.join(root, relative), 'utf8'))
      const count = needles.reduce((sum, needle) => sum + text.split(needle).length - 1, 0)
      if (count > 0) findings.push({ file: relative, count })
    }
  }
  if (AUDIT_ROOTS.includes('README.md')) {
    const readme = readIfPresent(root, 'README.md')
    if (readme) {
      // Generated regions are excluded: only prose copies count as manual work.
      const count = needles.reduce((sum, needle) => sum + stripGeneratedRegions(readme).split(needle).length - 1, 0)
      if (count > 0) findings.push({ file: 'README.md', count })
    }
  }
  for (const dir of AUDIT_ROOTS.filter(entry => entry !== 'README.md')) walk(dir)
  return findings.sort((a, b) => b.count - a.count || a.file.localeCompare(b.file))
}

export function checkRelease(root = ROOT) {
  const release = readRelease(root)
  validateRelease(release)
  const stale = releaseTargets(root, release).filter(target => target.before !== target.after).map(target => target.path)
  const workflowProblems = workflowLiteralProblems(root, release)
  return { release, stale, workflowProblems }
}

export function writeRelease(root = ROOT) {
  const { release, stale, workflowProblems } = checkRelease(root)
  for (const relative of stale) {
    const target = releaseTargets(root, release).find(entry => entry.path === relative)
    fs.writeFileSync(path.join(root, relative), target.after)
  }
  return { release, written: stale, workflowProblems }
}

function parseArgs(argv) {
  const args = { check: false, version: null, published: null }
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i]
    if (flag === '--check') args.check = true
    else if (flag === '--write') args.check = false
    else if (flag === '--audit') args.audit = true
    else if (flag === '--set-version') args.version = String(argv[++i] || '').trim()
    else if (flag === '--set-published') args.published = { tag: String(argv[++i] || '').trim() }
    else if (['--date', '--commit', '--sha256', '--asset'].includes(flag)) {
      if (!args.published) args.published = { tag: null }
      args.published[flag.slice(2)] = String(argv[++i] || '').trim()
    } else if (flag === '--help' || flag === '-h') args.help = true
    else if (flag.startsWith('--')) throw new ReleaseError(`Unknown flag: ${flag}`)
  }
  return args
}

function applySetCommands(root, args) {
  if (!args.version && !args.published) return false
  const file = path.join(root, RELEASE_FILE)
  const release = readRelease(root)
  if (args.version) {
    if (!SEMVER.test(args.version)) throw new ReleaseError(`--set-version needs x.y.z, got "${args.version}"`)
    if (compareVersions(args.version, release.sourceVersion) < 0) {
      throw new ReleaseError(`refusing to move sourceVersion backwards (${release.sourceVersion} → ${args.version})`)
    }
    release.sourceVersion = args.version
  }
  if (args.published) {
    const published = { ...release.published }
    if (args.published.tag) published.tag = args.published.tag
    for (const key of ['date', 'commit', 'sha256', 'asset']) {
      if (args.published[key]) published[key === 'asset' ? 'installerAsset' : key] = args.published[key]
    }
    release.published = published
  }
  validateRelease(release)
  fs.writeFileSync(file, `${JSON.stringify(release, null, 2)}\n`)
  return true
}

function main() {
  const root = ROOT
  try {
    const args = parseArgs(process.argv.slice(2))
    if (args.help) {
      console.log('Usage: node scripts/release-metadata.mjs [--check | --write | --audit] [--set-version x.y.z] [--set-published vX.Y.Z --date YYYY-MM-DD --commit <sha> --sha256 <hash> --asset <file>]')
      return 0
    }
    if (args.audit) {
      const release = readRelease(root)
      validateRelease(release)
      const findings = hardcodedCopyAudit(root, release)
      const total = findings.reduce((sum, finding) => sum + finding.count, 0)
      console.log(`Hand-written release copies (advisory): ${findings.length} file(s), ${total} occurrence(s) of ${release.published.tag} / ${release.sourceVersion}.`)
      console.log('These are prose/marketing pages a generator does not own; edit them by hand when the tag changes.')
      for (const finding of findings) console.log(`  ${String(finding.count).padStart(3)}  ${finding.file}`)
      return 0
    }
    const changed = applySetCommands(root, args)
    const result = args.check ? checkRelease(root) : writeRelease(root)
    const { release, workflowProblems } = result
    const stale = args.check ? result.stale : result.written
    if (workflowProblems.length) {
      for (const problem of workflowProblems) console.error(`[release] ${problem}`)
      return 1
    }
    if (args.check) {
      if (stale.length) {
        console.error(`[release] stale generated files: ${stale.join(', ')}`)
        console.error('[release] run `npm run release:write` and commit the result.')
        return 1
      }
      console.log(`Release facts: in sync (source ${release.sourceVersion}, published ${release.published.tag}).`)
      return 0
    }
    for (const file of stale) console.log(`[release] updated ${file}`)
    if (changed && !stale.length) console.log(`[release] ${RELEASE_FILE} updated`)
    console.log(`Release facts: ${stale.length} file(s) updated (source ${release.sourceVersion}, published ${release.published.tag}).`)
    return 0
  } catch (error) {
    console.error(`[release] ${error.message}`)
    return error instanceof ReleaseError ? 2 : 1
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main()
}
