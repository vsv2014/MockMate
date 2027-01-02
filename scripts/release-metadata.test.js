import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  ReleaseError, applyJsBlock, checkRelease, compareVersions, derivedUrls, distributionBlock,
  hardcodedCopyAudit, stripGeneratedRegions,
  downloadScriptBlock, productReleaseJson, readmeBlock, readmeStatusBlock, validateRelease,
  workflowLiteralProblems, writeRelease,
} from './release-metadata.mjs'

const baseRelease = () => ({
  schemaVersion: 1,
  repository: 'vsv2014/MockMate',
  sourceVersion: '1.8.0',
  channel: 'unsigned Windows x64 preview',
  platforms: { windows: 'preview', macos: 'source-only', linux: 'source-only' },
  published: {
    tag: 'v1.7.0', date: '2026-12-03', commit: 'e411dcff790cf2c86e76e934598b4b61b571c14b',
    installerAsset: 'MockMate-Personal-Preview-1.7.0-UNSIGNED.exe',
    sha256: 'f49c50d8ce84dc23e74bfd14593691b912a22b9cdb38a629d2042dd3ef97c5aa',
    manualUpdate: true, byokOnly: true,
  },
})

// A miniature repo: only the files the generator touches.
const README = `# MockMate

## Get MockMate

<!-- BEGIN GENERATED: product-release -->
stale download copy
<!-- END GENERATED: product-release -->

<!-- BEGIN GENERATED: release-status -->
stale status copy
<!-- END GENERATED: release-status -->

<!-- BEGIN GENERATED: repo-facts -->
hands off: owned by docs-facts
<!-- END GENERATED: repo-facts -->
`

const DOWNLOAD = `<html><body>
<script>
(function () {
  /* BEGIN GENERATED: release-urls */
  var RELEASE = 'stale';
  /* END GENERATED: release-urls */
})();
</script>
</body></html>
`

const PRODUCT_RELEASE = JSON.stringify({
  schemaVersion: 1,
  sourceVersion: '0.0.1',
  published: { tag: 'v0.0.1' },
  platforms: { windows: 'none' },
  sourceFeatures: { localRecording: { availability: 'source-only' } },
}, null, 2)

const DISTRIBUTION = `# Distribution\n\n<!-- BEGIN GENERATED: release-facts -->\nstale\n<!-- END GENERATED: release-facts -->\n`

function makeRepo() {
  const root = mkdtempSync(path.join(tmpdir(), 'mockmate-release-'))
  mkdirSync(path.join(root, 'release'), { recursive: true })
  mkdirSync(path.join(root, 'public'), { recursive: true })
  mkdirSync(path.join(root, 'docs'), { recursive: true })
  mkdirSync(path.join(root, 'mobile'), { recursive: true })
  mkdirSync(path.join(root, '.github', 'workflows'), { recursive: true })
  writeFileSync(path.join(root, 'release-metadata.json'), `${JSON.stringify(baseRelease(), null, 2)}\n`)
  writeFileSync(path.join(root, 'README.md'), README)
  writeFileSync(path.join(root, 'public', 'download.html'), DOWNLOAD)
  writeFileSync(path.join(root, 'public', 'product-release.json'), PRODUCT_RELEASE)
  writeFileSync(path.join(root, 'docs', 'DISTRIBUTION_REGISTRY.md'), DISTRIBUTION)
  writeFileSync(path.join(root, 'package.json'), `${JSON.stringify({ name: 'mockmate', version: '0.0.1', dependencies: {} }, null, 2)}\n`)
  writeFileSync(path.join(root, 'package-lock.json'), `${JSON.stringify({ name: 'mockmate', version: '0.0.1', lockfileVersion: 3, packages: { '': { name: 'mockmate', version: '0.0.1' } } }, null, 2)}\n`)
  writeFileSync(path.join(root, 'mobile', 'package.json'), `${JSON.stringify({ name: 'mobile', version: '0.0.1' }, null, 2)}\n`)
  writeFileSync(path.join(root, 'mobile', 'app.json'), `${JSON.stringify({ expo: { name: 'MockMate', version: '0.0.1' } }, null, 2)}\n`)
  return root
}

let root
beforeEach(() => { root = makeRepo() })
afterEach(() => { rmSync(root, { recursive: true, force: true }) })

describe('the source file is actually committable', () => {
  it('is not covered by .gitignore', () => {
    // This file once lived under release/, which .gitignore excludes as
    // electron-builder output. It existed on the developer's disk, passed every
    // local check, and was invisible to git — CI failed with ENOENT.
    const repo = fileURLToPath(new URL('..', import.meta.url))
    let ignored = false
    try {
      execFileSync('git', ['check-ignore', '-q', 'release-metadata.json'], { cwd: repo, stdio: 'ignore' })
      ignored = true
    } catch { ignored = false }
    expect(ignored, 'release-metadata.json must not match .gitignore').toBe(false)
  })
})

describe('release metadata validation', () => {
  it('accepts the shipped release file', () => {
    expect(validateRelease(baseRelease())).toBeTruthy()
  })

  it('rejects a tag newer than the source version', () => {
    const release = baseRelease()
    release.published.tag = 'v1.9.0'
    release.published.installerAsset = 'MockMate-1.9.0.exe'
    expect(() => validateRelease(release)).toThrow(/cannot be newer than sourceVersion/)
  })

  it('rejects an installer asset that embeds a different version', () => {
    const release = baseRelease()
    release.published.installerAsset = 'MockMate-Personal-Preview-1.6.0-UNSIGNED.exe'
    expect(() => validateRelease(release)).toThrow(/must contain the tag version/)
  })

  it('rejects a malformed checksum, commit, date or tag', () => {
    const cases = [
      ['sha256', 'abc', /sha256/],
      ['commit', 'zzz', /commit/],
      ['date', '03-12-2026', /date/],
      ['tag', '1.7.0', /tag/],
    ]
    for (const [field, value, pattern] of cases) {
      const release = baseRelease()
      release.published[field] = value
      expect(() => validateRelease(release), field).toThrow(pattern)
    }
  })

  it('rejects an unknown platform or platform state', () => {
    const release = baseRelease()
    release.platforms.windows = 'maybe'
    expect(() => validateRelease(release)).toThrow(/platforms.windows/)
    const extra = baseRelease()
    extra.platforms.android = 'published'
    expect(() => validateRelease(extra)).toThrow(/not a supported platform/)
  })

  it('compares versions numerically, not lexically', () => {
    expect(compareVersions('1.10.0', '1.9.0')).toBe(1)
    expect(compareVersions('1.8.0', '1.8.0')).toBe(0)
    expect(compareVersions('1.8.0', '1.8.1')).toBe(-1)
  })
})

describe('derived copy', () => {
  it('derives every URL from repository + tag + asset instead of storing it', () => {
    const urls = derivedUrls(baseRelease())
    expect(urls.tagUrl).toBe('https://github.com/vsv2014/MockMate/releases/tag/v1.7.0')
    expect(urls.installerUrl).toContain('/download/v1.7.0/MockMate-Personal-Preview-1.7.0-UNSIGNED.exe')
    expect(urls.checksumUrl).toContain('/download/v1.7.0/SHA256SUMS.txt')
  })

  it('states the published tag, date and short commit in the README block', () => {
    const block = readmeBlock(baseRelease())
    expect(block).toContain('[Download the v1.7.0 Windows preview]')
    expect(block).toContain('Published 2026-12-03 from `e411dcf`')
    expect(block).toContain('The source manifest version is 1.8.0')
  })

  it('names exactly the platforms without a published build', () => {
    // windows is 'preview' in the base fixture, which is a real download.
    expect(readmeStatusBlock(baseRelease())).toContain('v1.8.0 source — not publicly released')
    const windowsOnly = baseRelease()
    windowsOnly.sourceVersion = '1.7.0'
    windowsOnly.platforms = { windows: 'published', macos: 'source-only', linux: 'source-only' }
    const block = readmeStatusBlock(windowsOnly)
    expect(block).toContain('for macOS, Linux')
    expect(block).not.toContain('for Windows,')
  })

  it('emits download.html constants the page can actually read', () => {
    const block = downloadScriptBlock(baseRelease())
    expect(block).toContain("var RELEASE_TAG = 'v1.7.0';")
    expect(block).toContain("var SOURCE_VERSION = '1.8.0';")
    expect(block).toContain("var SHA256 = 'f49c50d8")
    expect(block).not.toMatch(/undefined|null/)
  })

  it('escapes a channel containing a quote so the script stays valid', () => {
    const release = baseRelease()
    release.channel = "teacher's preview"
    expect(downloadScriptBlock(release)).toContain("var CHANNEL = 'teacher\\'s preview';")
  })

  it('keeps the distribution table in platform order', () => {
    const block = distributionBlock(baseRelease())
    expect(block.indexOf('| windows |')).toBeLessThan(block.indexOf('| macos |'))
    expect(block).toContain('| Published tag | v1.7.0 (2026-12-03) |')
  })
})

describe('product-release.json projection', () => {
  it('regenerates the release fields and preserves hand-maintained sections', () => {
    const existing = JSON.parse(PRODUCT_RELEASE)
    const next = productReleaseJson(baseRelease(), existing)
    expect(next.sourceVersion).toBe('1.8.0')
    expect(next.published.tag).toBe('v1.7.0')
    expect(next.published.url).toContain('/tag/v1.7.0')
    expect(next.platforms).toMatchObject({ windows: 'preview', macos: 'source-only', linux: 'source-only' })
    expect(next.sourceFeatures).toEqual(existing.sourceFeatures)
  })

  it('puts generated keys first and hand-maintained keys after them', () => {
    const next = productReleaseJson(baseRelease(), JSON.parse(PRODUCT_RELEASE))
    const keys = Object.keys(next)
    expect(keys.slice(0, 4)).toEqual(['schemaVersion', 'sourceVersion', 'channel', 'published'])
    expect(keys).toContain('sourceFeatures')
  })
})

describe('generator targets', () => {
  it('reports every stale file, then writes them, then reports in sync', () => {
    const first = checkRelease(root)
    expect(first.stale.sort()).toEqual([
      'README.md', 'docs/DISTRIBUTION_REGISTRY.md', 'mobile/app.json', 'mobile/package.json',
      'package-lock.json', 'package.json', 'public/download.html', 'public/product-release.json',
    ].sort())

    const write = writeRelease(root)
    expect(write.written.length).toBe(8)
    expect(checkRelease(root).stale).toEqual([])
  })

  it('syncs the desktop and mobile version manifests to the source version', () => {
    writeRelease(root)
    expect(JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).version).toBe('1.8.0')
    const lock = JSON.parse(readFileSync(path.join(root, 'package-lock.json'), 'utf8'))
    expect(lock.version).toBe('1.8.0')
    expect(lock.packages[''].version).toBe('1.8.0')
    expect(JSON.parse(readFileSync(path.join(root, 'mobile', 'package.json'), 'utf8')).version).toBe('1.8.0')
    expect(JSON.parse(readFileSync(path.join(root, 'mobile', 'app.json'), 'utf8')).expo.version).toBe('1.8.0')
  })

  it('is idempotent: a second write changes nothing', () => {
    writeRelease(root)
    const snapshot = ['README.md', 'public/download.html', 'public/product-release.json', 'package.json']
      .map(file => readFileSync(path.join(root, file), 'utf8'))
    expect(writeRelease(root).written).toEqual([])
    expect(snapshot).toEqual(['README.md', 'public/download.html', 'public/product-release.json', 'package.json']
      .map(file => readFileSync(path.join(root, file), 'utf8')))
  })

  it('never touches the docs-facts block it does not own', () => {
    writeRelease(root)
    expect(readFileSync(path.join(root, 'README.md'), 'utf8')).toContain('hands off: owned by docs-facts')
  })

  it('keeps unrelated package.json fields and JSON formatting intact', () => {
    writeRelease(root)
    const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'))
    expect(pkg).toMatchObject({ name: 'mockmate', dependencies: {} })
    expect(readFileSync(path.join(root, 'package.json'), 'utf8').endsWith('\n')).toBe(true)
  })

  it('skips a missing optional manifest instead of creating it', () => {
    rmSync(path.join(root, 'mobile'), { recursive: true, force: true })
    expect(() => checkRelease(root)).not.toThrow()
    expect(writeRelease(root).written).not.toContain('mobile/package.json')
  })

  it('fails loudly when a generated block is missing rather than silently skipping', () => {
    writeFileSync(path.join(root, 'README.md'), '# no markers here\n')
    expect(() => checkRelease(root)).toThrow(ReleaseError)
    expect(() => checkRelease(root)).toThrow(/README\.md: expected exactly one GENERATED block/)
  })

  it('detects a hand-edited download page', () => {
    writeRelease(root)
    const file = path.join(root, 'public', 'download.html')
    writeFileSync(file, readFileSync(file, 'utf8').replace("var RELEASE_TAG = 'v1.7.0';", "var RELEASE_TAG = 'v1.6.0';"))
    expect(checkRelease(root).stale).toEqual(['public/download.html'])
  })
})

describe('workflow literals', () => {
  it('passes when workflows derive versions at runtime', () => {
    writeFileSync(path.join(root, '.github', 'workflows', 'release.yml'), [
      'name: release',
      'jobs:',
      '  meta:',
      '    steps:',
      "      - run: node -p \"require('./package.json').version\"",
      '',
    ].join('\n'))
    expect(workflowLiteralProblems(root, baseRelease())).toEqual([])
  })

  it('flags a workflow that hardcodes the source version or published tag', () => {
    writeFileSync(path.join(root, '.github', 'workflows', 'release.yml'), [
      'jobs:',
      '  build:',
      '    env:',
      '      VERSION: 1.8.0',
      '      TAG: v1.7.0',
    ].join('\n'))
    const problems = workflowLiteralProblems(root, baseRelease())
    expect(problems).toHaveLength(2)
    expect(problems[0]).toMatch(/release\.yml:4 hardcodes "1\.8\.0"/)
  })

  it('ignores commented-out versions, which are documentation rather than behaviour', () => {
    writeFileSync(path.join(root, '.github', 'workflows', 'release.yml'), [
      'jobs:',
      '  build:',
      '    steps:',
      '      # example: v1.7.0 or 1.8.0',
      '      - run: echo ok',
    ].join('\n'))
    expect(workflowLiteralProblems(root, baseRelease())).toEqual([])
  })
})

describe('Windows checkout safety (CRLF)', () => {
  const toCrlf = text => text.replace(/\r\n/g, '\n').replace(/\n/g, '\r\n')

  it('stays in sync when the working tree uses CRLF line endings', () => {
    writeRelease(root)
    for (const file of ['README.md', 'docs/DISTRIBUTION_REGISTRY.md', 'public/download.html']) {
      const target = path.join(root, file)
      writeFileSync(target, toCrlf(readFileSync(target, 'utf8')))
    }
    // A generator that only understood LF would report "found 0 blocks" here.
    expect(checkRelease(root).stale).toEqual([])
  })

  it('writes new content in the existing line endings of each file', () => {
    for (const file of ['README.md', 'docs/DISTRIBUTION_REGISTRY.md', 'public/download.html']) {
      const target = path.join(root, file)
      writeFileSync(target, toCrlf(readFileSync(target, 'utf8')))
    }
    writeRelease(root)
    const readme = readFileSync(path.join(root, 'README.md'), 'utf8')
    expect(readme).toContain('\r\n')
    expect(readme.replace(/\r\n/g, '')).not.toContain('\n')
  })
})

describe('a preview build counts as published', () => {
  it('does not claim Windows has no build while linking a Windows preview', () => {
    const release = baseRelease() // windows: 'preview'
    release.sourceVersion = '1.7.0'
    expect(release.platforms.windows).toBe('preview')
    const block = readmeStatusBlock(release)
    expect(block).not.toContain('for Windows')
    expect(block).toContain('for macOS, Linux')
  })

  it('says every platform has a build only when all are available', () => {
    const release = baseRelease()
    release.sourceVersion = '1.7.0'
    release.platforms = { windows: 'published', macos: 'preview', linux: 'source-only' }
    expect(readmeStatusBlock(release)).toContain('for Linux')
    release.platforms = { windows: 'published', macos: 'published', linux: 'preview' }
    expect(readmeStatusBlock(release)).toContain('Every supported platform has a 1.7.0 build')
  })
})

describe('advisory audit of hand-written copies', () => {
  it('strips generated regions so generated copy is not counted as manual work', () => {
    expect(stripGeneratedRegions('a<!-- BEGIN GENERATED: x -->v1.7.0<!-- END GENERATED: x -->b')).toBe('ab')
    expect(stripGeneratedRegions('a/* BEGIN GENERATED: y */v1.7.0/* END GENERATED: y */b')).toBe('ab')
    expect(stripGeneratedRegions('a<!-- generated:x -->v1.7.0<!-- /generated:x -->b')).toBe('ab')
  })

  const landingMarkers = ['release-badge', 'release-note', 'release-summary'].map(name => `<!-- generated:${name} -->stale<!-- /generated:${name} -->`).join('\n')

  it('finds prose duplicates and ignores allowlisted history and generated files', () => {
    mkdirSync(path.join(root, 'public', 'docs'), { recursive: true })
    writeFileSync(path.join(root, 'public', 'landing.html'), landingMarkers + '<p>Download v1.7.0</p><p>Source 1.8.0</p>')
    writeFileSync(path.join(root, 'public', 'docs', 'faq.html'), '<p>v1.7.0</p>')
    writeFileSync(path.join(root, 'docs', 'RELEASE_NOTES_v1.7.0.md'), 'v1.7.0 history')
    writeRelease(root)
    const findings = hardcodedCopyAudit(root)
    const files = findings.map(finding => finding.file)
    expect(files).toContain('public/landing.html')
    expect(files).toContain('public/docs/faq.html')
    expect(files).not.toContain('docs/RELEASE_NOTES_v1.7.0.md')
    expect(files).not.toContain('public/download.html') // fully generated
    expect(findings.find(finding => finding.file === 'public/landing.html').count).toBe(2)
  })

  it('never fails a build on its own — it is insight, not a gate', () => {
    writeFileSync(path.join(root, 'public', 'landing.html'), landingMarkers + 'v1.7.0')
    expect(checkRelease(root)).toHaveProperty('stale')
    expect(hardcodedCopyAudit(root).length).toBeGreaterThan(0)
  })
})

describe('js block helper', () => {
  it('replaces exactly one block and refuses zero or duplicates', () => {
    const replaced = applyJsBlock(DOWNLOAD, 'release-urls', 'var X = 1;')
    expect(replaced).toContain('var X = 1;')
    expect(() => applyJsBlock('<html></html>', 'release-urls', 'x')).toThrow(/expected exactly one/)
    expect(() => applyJsBlock(`${DOWNLOAD}${DOWNLOAD}`, 'release-urls', 'x')).toThrow(/expected exactly one/)
  })
})

describe('customer-facing version synchronization', () => {
  it('moves all current download surfaces to a new verified tag without advertising a store release', () => {
    const real = fileURLToPath(new URL('..', import.meta.url))
    for (const file of ['public/landing.html', 'public/dashboard.html', 'public/download.html', 'public/changelog.html']) {
      writeFileSync(path.join(root, file), readFileSync(path.join(real, file), 'utf8'))
    }
    const r = baseRelease()
    r.published = { ...r.published, tag: 'v1.8.0', date: '2027-01-02', installerAsset: 'MockMate-Personal-Preview-1.8.0-UNSIGNED.exe' }
    writeFileSync(path.join(root, 'release-metadata.json'), JSON.stringify(r, null, 2) + '\n')
    writeRelease(root)
    expect(checkRelease(root).stale).toEqual([])
    for (const file of ['public/landing.html', 'public/dashboard.html', 'public/download.html', 'public/changelog.html']) {
      const html = readFileSync(path.join(root, file), 'utf8')
      expect(html).toContain('v1.8.0 Windows preview published')
      expect(html).not.toContain('v1.8.0 source — not publicly released')
      if (!file.endsWith('changelog.html')) expect(html).not.toContain('releases/tag/v1.7.0')
    }
    expect(readFileSync(path.join(root, 'public/download.html'), 'utf8')).toContain('PRIVATE BETA · NO APP STORE LISTING')
    expect(readFileSync(path.join(root, 'public/download.html'), 'utf8')).toContain('PRIVATE BETA · NO STORE LISTING')
    expect(readFileSync(path.join(root, 'public/changelog.html'), 'utf8')).toContain('Desktop Preview v1.7.0') // editorial history
    expect(writeRelease(root).written).toEqual([])
  })
})
