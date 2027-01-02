import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8')
function verify(ok, message) { if (!ok) throw new Error('Public release consistency: ' + message) }
const p = JSON.parse(read('public/product-release.json'))
const pkg = JSON.parse(read('package.json'))
const mobile = JSON.parse(read('mobile/package.json'))
const mobileLock = JSON.parse(read('mobile/package-lock.json'))
const expo = JSON.parse(read('mobile/app.json')).expo
const candidate = p.testCandidate
const r = p.published
const prefix = 'https://github.com/vsv2014/MockMate/releases/'
verify(p.schemaVersion === 1 && p.sourceVersion === pkg.version, 'source version drift')
verify(mobile.version === pkg.version && mobile.version === mobileLock.version && mobile.version === mobileLock.packages?.['']?.version && mobile.version === expo.version, 'mobile package/lock/Expo version drift')
if (candidate) {
  verify(candidate.version === pkg.version && candidate.version === mobile.version, 'coordinated candidate version drift')
  verify(candidate.status === 'pending-validation' && candidate.published === false && candidate.ios === 'unsigned-simulator-only' && ['preview-only', 'production-available'].includes(candidate.web), 'candidate must not claim published or signed device availability')
}
verify(/^v\d+\.\d+\.\d+(?:[-.][\w.-]+)?$/.test(r.tag), 'invalid release tag')
verify(/^\d{4}-\d{2}-\d{2}$/.test(r.date), 'invalid release date')
verify(/^[a-f0-9]{40}$/.test(r.commit) && /^[a-f0-9]{64}$/.test(r.sha256), 'missing release provenance')
verify(r.url === prefix + 'tag/' + r.tag, 'release URL drift')
verify(r.installer === prefix + 'download/' + r.tag + '/' + r.asset && r.checksum === prefix + 'download/' + r.tag + '/SHA256SUMS.txt', 'asset URL drift')
const landing = read('public/landing.html')
const dashboard = read('public/dashboard.html')
const readme = read('README.md')
for (const [name, content] of [['landing', landing], ['dashboard', dashboard], ['README', readme]]) {
  verify(content.includes(r.tag) && content.includes(r.url), name + ' missing current release')
  verify(!content.includes(prefix + 'latest'), name + ' uses generic Latest download')
  verify(/unsigned/i.test(content) && /BYOK/i.test(content) && /manual/i.test(content), name + ' missing preview limitations')
}
for (const id of ['nav-download', 'hero-download', 'cta-download', 'mobile-download']) {
  const link = [...landing.matchAll(/<a\b[^>]*>/g)].map(m => m[0]).find(a => a.includes('id="' + id + '"'))
  verify(link?.includes('href="/download.html"'), id + ' must use the centralized download page')
}
if (candidate) {
  const marker = 'v' + candidate.version + ' native test candidate — not publicly released'
  for (const file of [landing, dashboard, readme, read('public/download.html'), read('public/changelog.html')]) verify(file.includes(marker), 'missing coordinated candidate disclosure')
} else {
  const staleCandidate = /v1\.7\.1(?: native)?(?: is a | )?test candidate|Web v1\.7\.1 deployed|Earlier v1\.7\.1 test builds|v1\.7\.1 tester guide/
  for (const [name, content] of [['landing', landing], ['download', read('public/download.html')], ['changelog', read('public/changelog.html')], ['README', readme]]) {
    verify(!staleCandidate.test(content), name + ' has a stale test-candidate claim without testCandidate metadata')
  }
}
verify(dashboard.includes(r.checksum) && readme.includes(r.installer) && readme.includes(r.checksum), 'checksum or installer link missing')
verify(landing.includes('SOURCE FEATURE · VALIDATION TRACKED SEPARATELY') && p.sourceFeatures.designRehearsal.availability === 'source-only' && readme.includes('not included in the December 3 installer'), 'source-only feature disclosure missing')
const localRecording = p.sourceFeatures.localRecording
verify(localRecording?.availability === 'source-only' && localRecording?.platform === 'Windows-first'
  && localRecording?.participantNoticeRequired === true && localRecording?.sendsParticipantNotification === false
  && localRecording?.recordingMediaUpload === false && localRecording?.recordingMediaEncryptedAtRest === true
  && localRecording?.recordingManifestEncryptedAtRest === true && localRecording?.recordingRetentionEncryptedAtRest === true
  && localRecording?.recordingScopeKeyWrappedByOS === true
  && JSON.stringify(localRecording?.recordingRetentionChoicesDays) === JSON.stringify([7, 30, 90])
  && localRecording?.recordingKeepUntilDeleted === true && localRecording?.legacyRetentionRequiresExplicitAdoption === true
  && localRecording?.releaseValidation === 'pending', 'local recording release metadata must describe encrypted source-only behavior with pending gates')
verify(landing.includes('Local session recording') && landing.includes('does not send a recording notification to participants')
  && dashboard.includes('does not send a recording notification to participants')
  && readme.includes('does not send a recording notification to participants') && readme.includes('not included in the December 3 preview'),
'local recording availability or participant notice disclosure missing')
for (const [name, content] of [['landing', landing], ['dashboard', dashboard], ['README', readme]]) {
  const disclosure = content.toLowerCase()
  verify(disclosure.includes('no media-upload path')
    && disclosure.includes('app-managed media, manifests, and retention preferences are encrypted at rest')
    && disclosure.includes('per-account keys wrapped by os secure storage')
    && disclosure.includes('not verified participant-consent proof'),
  name + ' local recording storage and consent disclosures must match the source policy')
}
verify(landing.includes('No current public macOS or Linux installer') && dashboard.includes('no current public installer'), 'platform availability missing')
verify(landing.includes('src="/media/mockmate-video-captions.vtt"') && read('public/media/mockmate-video-captions.vtt').startsWith('WEBVTT'), 'native caption format missing')
for (const id of ['nav-signin','nav-user','au-overlay','li-submit','su-submit','menu-account','theme-toggle']) verify(landing.includes('id="' + id + '"'), 'landing auth or theme control missing: ' + id)
console.log('Public release consistency verified against ' + r.tag + ' (offline metadata; not live asset verification).')
