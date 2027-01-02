import { describe, expect, it } from 'vitest'
import { selectPreview, previewMetadata } from './sync-published-preview.mjs'

const sha = 'a'.repeat(64)
const commit = 'b'.repeat(40)
const current = { schemaVersion: 1, repository: 'vsv2014/MockMate', sourceVersion: '1.8.10',
  channel: 'unsigned Windows x64 preview', platforms: { windows: 'preview', macos: 'source-only', linux: 'source-only' },
  published: { tag: 'v1.7.0', date: '2026-12-03', commit, installerAsset: 'MockMate-Personal-Preview-1.7.0-UNSIGNED.exe', sha256: sha, manualUpdate: true, byokOnly: true } }
const release = (version = '1.8.0', extras = {}) => ({
  tag_name: 'v' + version, prerelease: true, draft: false, published_at: '2027-01-02T04:00:00Z',
  assets: [
    { name: `MockMate-Personal-Preview-${version}-UNSIGNED.exe`, state: 'uploaded', size: 1024, digest: 'sha256:' + sha },
    { name: 'SHA256SUMS.txt', state: 'uploaded', size: 100 },
    { name: 'PERSONAL-PREVIEW-NOTICE.txt', state: 'uploaded', size: 100 },
  ], ...extras,
})
const evidence = { checksumText: '\uFEFF' + sha + ' *MockMate-Personal-Preview-1.8.0-UNSIGNED.exe\r\n', commit, sourceVersion: '1.8.0' }
describe('public preview reconciliation', () => {
  it('finds highest numeric published version, excluding drafts, stable, dev/personal tags, future and old versions', () => {
    expect(selectPreview([release('1.8.2'), release('1.8.10'), release('1.9.0'), release('1.8.0', { draft: true }), release('1.8.3', { prerelease: false }), release('1.8.4-personal.1'), release('1.6.0')], current).tag_name).toBe('v1.8.10')
    expect(selectPreview([release('1.7.0'), release('1.6.0')], current)).toBeNull()
  })
  it('reconciles verified assets without changing source version or original metadata', () => {
    const next = previewMetadata(current, release(), evidence)
    expect(next.published).toEqual({ tag: 'v1.8.0', date: '2027-01-02', commit, installerAsset: 'MockMate-Personal-Preview-1.8.0-UNSIGNED.exe', sha256: sha, manualUpdate: true, byokOnly: true })
    expect(next.sourceVersion).toBe(current.sourceVersion)
    expect(current.published.tag).toBe('v1.7.0')
  })
  it.each([
    [r => r.assets.pop(), /exactly/],
    [r => r.assets.push({ name: 'latest.yml', state: 'uploaded', size: 1 }), /exactly/],
    [r => { r.assets[0].digest = null }, /digest/],
    [r => { r.assets[0].state = 'new' }, /exactly/],
    [r => { r.published_at = null }, /publication date/],
  ])('rejects incomplete or unsafe public asset sets', (modify, message) => {
    const r = release(); modify(r)
    expect(() => previewMetadata(current, r, evidence)).toThrow(message)
  })
  it.each([
    [{ checksumText: evidence.checksumText.replace(sha, 'c'.repeat(64)) }, /checksum/],
    [{ checksumText: evidence.checksumText.replace('1.8.0', '1.7.0') }, /checksum/],
    [{ checksumText: evidence.checksumText + sha + ' *other.exe' }, /checksum/],
    [{ sourceVersion: '1.7.0' }, /version mismatch/],
    [{ commit: 'main' }, /version mismatch/],
  ])('rejects mismatched checksum or provenance', (extra, message) => {
    expect(() => previewMetadata(current, release(), { ...evidence, ...extra })).toThrow(message)
  })
})
