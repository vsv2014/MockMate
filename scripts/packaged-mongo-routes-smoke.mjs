import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const passed = 'Packaged Mongo-mode routes and PDF extraction passed.'

// Every GET route the packaged app must expose for the GDPR/DPDP access request.
// Keep in sync with backend/src/routes/me.export.js — an automated check does that.
const EXPORT_ROUTES = [
  'GET /export',
  'GET /export/commercial',
  'GET /export/companion',
  'GET /export/documents',
  'GET /export/sessions',
  'GET /export/usage',
]

function assertPackagedPath(archive, path, name) {
  const inside = [archive, `${archive}.unpacked`].some(root => {
    const location = relative(root, path)
    return location && location !== '..' && !location.startsWith(`..${sep}`) && !isAbsolute(location)
  })
  assert.ok(inside, `${name} resolved outside the packaged archive: ${path}`)
}

async function probe(archive) {
  assert.ok(process.versions.electron, 'Run the import probe inside the packaged Electron runtime')

  const routesDir = join(archive, 'backend', 'src', 'routes')
  const requireRoutes = createRequire(join(routesDir, 'uploads.js'))
  for (const name of ['multer', 'mammoth', 'pdf-parse']) {
    assertPackagedPath(archive, requireRoutes.resolve(name), name)
  }

  const routes = new Map()
  for (const name of ['sessions', 'documents', 'uploads', 'transcribe', 'me.export']) {
    const path = join(routesDir, `${name}.js`)
    const route = await import(pathToFileURL(path).href)
    assert.equal(typeof route.default, 'function', `Expected packaged Express router for ${name}`)
    routes.set(name, route)
  }

  // Privacy surface: the packaged build must actually register the account-export
  // routes, not just contain the file. Both sides are sorted because Express keeps
  // its stack in registration order while the expectation is written for reading;
  // comparing them unsorted failed the CI job for no real reason.
  // backend/src/routes/me.export.test.js keeps EXPORT_ROUTES honest against the router.
  const exportPaths = routes.get('me.export').default.stack
    .filter(layer => layer.route)
    .map(layer => Object.keys(layer.route.methods)[0].toUpperCase() + ' ' + layer.route.path)
    .sort()
  assert.deepEqual(exportPaths, [...EXPORT_ROUTES].sort(),
    'Packaged account export routes are incomplete: ' + exportPaths.join(', '))

  const requireParser = createRequire(requireRoutes.resolve('pdf-parse'))
  const canvasPath = requireParser.resolve('@napi-rs/canvas')
  assertPackagedPath(archive, canvasPath, '@napi-rs/canvas')
  assert.equal(typeof requireParser(canvasPath).DOMMatrix, 'function', 'Packaged PDF parser requires its native Canvas binding')
  const nativeBindings = Object.keys(requireParser.cache).filter(path => /[/\\]skia\.[^/\\]+\.node$/.test(path))
  assert.ok(nativeBindings.length > 0, 'Packaged Canvas native binding did not load')
  for (const path of nativeBindings) assertPackagedPath(archive, path, 'Canvas native binding')

  const requirePackaged = createRequire(join(archive, 'package.json'))
  assertPackagedPath(archive, requirePackaged.resolve('jspdf'), 'jspdf')
  const { jsPDF } = requirePackaged('jspdf')
  const fixture = new jsPDF()
  fixture.text('MockMate packaged PDF probe', 20, 20)
  const text = await routes.get('uploads').extractText({
    mimetype: 'application/pdf',
    originalname: 'fixture.pdf',
    buffer: Buffer.from(fixture.output('arraybuffer')),
  })
  assert.match(text, /MockMate packaged PDF probe/)
  console.log(passed)
}

const [modeOrExecutable, archive] = process.argv.slice(2)
assert.ok(modeOrExecutable && archive, 'Usage: node scripts/packaged-mongo-routes-smoke.mjs <packaged-executable> <app.asar>')

if (modeOrExecutable === '--probe') {
  await probe(resolve(archive))
} else {
  const child = spawnSync(resolve(modeOrExecutable), [fileURLToPath(import.meta.url), '--probe', resolve(archive)], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    encoding: 'utf8',
    timeout: 30_000,
  })
  if (child.stdout) process.stdout.write(child.stdout)
  if (child.stderr) process.stderr.write(child.stderr)
  if (child.error) throw child.error
  assert.equal(child.status, 0, 'Packaged Mongo-mode route probe failed')
  assert.ok(child.stdout.includes(passed), 'Packaged executable did not complete the import and extraction probe')
}
