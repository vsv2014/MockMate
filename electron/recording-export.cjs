const fs = require('node:fs')
const fsp = fs.promises
const path = require('node:path')
const crypto = require('node:crypto')
const { spawn, spawnSync } = require('node:child_process')
const { pipeline } = require('node:stream/promises')

const MiB = 1024 * 1024
const EXPORT_RESERVE_BYTES = 256 * MiB
const STDERR_TAIL_BYTES = 16 * 1024
const EXPORT_TIMEOUT_MS = 4 * 60 * 60 * 1000
const fail = code => Object.assign(new Error(code), { code })
const checkAbort = signal => { if (signal?.aborted) throw fail('recording_operation_cancelled') }

function buildMp4Args({ sourcePath, sourceInput, temporaryPath } = {}) {
  return [
    '-hide_banner',
    '-nostdin',
    '-loglevel', 'error',
    '-fflags', '+discardcorrupt',
    '-i', sourceInput || sourcePath,
    '-map', '0:v:0',
    '-map', '0:a:0',
    '-c:v', 'libx264',
    '-preset', 'veryfast',
    '-crf', '23',
    '-pix_fmt', 'yuv420p',
    '-c:a', 'aac',
    '-b:a', '160k',
    '-movflags', '+faststart',
    '-progress', 'pipe:1',
    '-f', 'mp4',
    '-y', temporaryPath,
  ]
}

function appendTail(current, next) {
  const combined = Buffer.concat([current, Buffer.from(next)])
  return combined.length > STDERR_TAIL_BYTES ? combined.subarray(combined.length - STDERR_TAIL_BYTES) : combined
}

function probeFfmpegEncoders(ffmpegPath, spawnSyncProcess = spawnSync) {
  if (typeof ffmpegPath !== 'string' || !path.isAbsolute(ffmpegPath) || typeof spawnSyncProcess !== 'function') return false
  let result
  try {
    result = spawnSyncProcess(ffmpegPath, ['-hide_banner', '-encoders'], {
      encoding: 'utf8', timeout: 15_000, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    })
  } catch { return false }
  if (result?.error || result?.status !== 0) return false
  const output = `${result.stdout || ''}\n${result.stderr || ''}`
  const hasEncoder = (type, name) => output.split(/\r?\n/).some(line => {
    const [flags, encoder] = line.trim().split(/\s+/)
    return flags?.[0] === type && encoder === name
  })
  return hasEncoder('V', 'libx264') && hasEncoder('A', 'aac')
}

function parseFfmpegProgress(line, durationMs) {
  const match = /^out_time_ms=(\d+)$/.exec(line)
  if (!match || !Number.isFinite(durationMs) || durationMs <= 0) return null
  // FFmpeg's out_time_ms progress key is reported in microseconds.
  return Math.max(0, Math.min(0.99, Number(match[1]) / (durationMs * 1000)))
}

async function exportRecordingToMp4({
  sourcePath,
  sourceStream = null,
  sourceByteLength = null,
  destination,
  ffmpegPath,
  durationMs = null,
  getFreeBytes = async directory => {
    const stats = await fsp.statfs(directory)
    return Number(stats.bavail) * Number(stats.bsize)
  },
  spawnProcess = spawn,
  randomUUID = crypto.randomUUID,
  onProgress = () => {},
  timeoutMs = EXPORT_TIMEOUT_MS,
  signal = null,
  assertAuthorized = async () => {},
} = {}) {
  checkAbort(signal)
  await assertAuthorized()
  checkAbort(signal)
  const usesStream = sourceStream != null
  if (usesStream && typeof sourceStream?.pipe !== 'function') throw fail('recording_media_unavailable')
  if (!usesStream && (typeof sourcePath !== 'string' || !path.isAbsolute(sourcePath))) throw fail('recording_media_unavailable')
  if (typeof destination !== 'string' || !path.isAbsolute(destination) || path.extname(destination).toLowerCase() !== '.mp4') {
    throw fail('recording_export_path_invalid')
  }
  if (typeof ffmpegPath !== 'string' || !ffmpegPath || !path.isAbsolute(ffmpegPath)) throw fail('ffmpeg_unavailable')
  let sourceSize = 0
  if (usesStream) {
    sourceSize = Number(sourceByteLength)
    if (!Number.isSafeInteger(sourceSize) || sourceSize <= 0) throw fail('recording_media_unavailable')
  } else {
    let sourceStat
    try { sourceStat = await fsp.stat(sourcePath) } catch { throw fail('recording_media_unavailable') }
    if (!sourceStat.isFile() || sourceStat.size <= 0) throw fail('recording_media_unavailable')
    sourceSize = sourceStat.size
  }

  const directory = path.dirname(destination)
  try {
    const dirStat = await fsp.stat(directory)
    if (!dirStat.isDirectory()) throw fail('recording_export_path_invalid')
  } catch (error) {
    if (error?.code === 'recording_export_path_invalid') throw error
    throw fail('recording_export_path_invalid')
  }
  const requiredFree = Math.ceil(sourceSize * 1.5) + EXPORT_RESERVE_BYTES
  let free
  try { free = Number(await getFreeBytes(directory)) } catch { throw fail('disk_space_unavailable') }
  checkAbort(signal)
  await assertAuthorized()
  checkAbort(signal)
  if (!Number.isFinite(free) || free < requiredFree) throw fail('insufficient_disk_space')

  const temporaryPath = path.join(directory, `.${path.basename(destination, '.mp4')}.${randomUUID()}.partial.mp4`)
  const args = buildMp4Args({ sourcePath, sourceInput: usesStream ? 'pipe:0' : undefined, temporaryPath })
  let child
  let stderrTail = Buffer.alloc(0)
  try {
    child = spawnProcess(ffmpegPath, args, { windowsHide: true, stdio: [usesStream ? 'pipe' : 'ignore', 'pipe', 'pipe'] })
  } catch {
    try { sourceStream?.destroy?.() } catch {}
    throw fail('ffmpeg_unavailable')
  }

  let timeout
  let forceKillTimer
  let progressBuffer = ''
  let spawnError = null
  let sourcePump = null
  let sourcePumpError = null
  let resolveRunning
  let rejectRunning
  let childClosed = false
  let abortRequested = false
  let resolveChildClosed
  const childClosedPromise = new Promise(resolve => { resolveChildClosed = resolve })
  const requestChildTermination = () => {
    if (!child || childClosed) return
    try { child.kill('SIGTERM') } catch {}
    if (!forceKillTimer) {
      forceKillTimer = setTimeout(() => {
        if (!childClosed) { try { child.kill('SIGKILL') } catch {} }
      }, 1000)
      forceKillTimer.unref?.()
    }
  }
  const onAbort = () => {
    abortRequested = true
    try { sourceStream?.destroy?.(fail('recording_operation_cancelled')) } catch {}
    requestChildTermination()
    rejectRunning?.(fail('recording_operation_cancelled'))
  }
  child.once('close', (code, childSignal) => {
    childClosed = true
    clearTimeout(forceKillTimer)
    resolveChildClosed()
    if (abortRequested) rejectRunning?.(fail('recording_operation_cancelled'))
    else if (code === 0 && !childSignal) resolveRunning?.()
    else rejectRunning?.(fail('mp4_export_failed'))
  })
  signal?.addEventListener?.('abort', onAbort, { once: true })
  try {
    await new Promise((resolve, reject) => {
      resolveRunning = resolve
      rejectRunning = reject
      timeout = setTimeout(() => {
        requestChildTermination()
        reject(fail('mp4_export_timeout'))
      }, timeoutMs)
      timeout.unref?.()

      child.stderr?.on('data', chunk => { stderrTail = appendTail(stderrTail, chunk) })
      child.stdout?.on('data', chunk => {
        progressBuffer += String(chunk)
        let newline
        while ((newline = progressBuffer.indexOf('\n')) >= 0) {
          const line = progressBuffer.slice(0, newline).trim()
          progressBuffer = progressBuffer.slice(newline + 1)
          const ratio = parseFfmpegProgress(line, durationMs)
          if (ratio != null) {
            try { onProgress(ratio) } catch {}
          }
        }
      })
      child.once('error', error => {
        spawnError = error
        reject(fail('ffmpeg_unavailable'))
      })
      if (signal?.aborted) onAbort()
      if (usesStream) {
        if (!child.stdin || typeof child.stdin.write !== 'function') {
          reject(fail('ffmpeg_unavailable'))
          return
        }
        sourcePump = pipeline(sourceStream, child.stdin).catch(error => {
          sourcePumpError = error
          if (!abortRequested) {
            requestChildTermination()
            rejectRunning?.(fail('mp4_export_failed'))
          }
        })
      }
    })
    if (sourcePump) await sourcePump
    if (abortRequested) throw fail('recording_operation_cancelled')
    if (sourcePumpError) throw fail('mp4_export_failed')
    checkAbort(signal)
    await assertAuthorized()
    checkAbort(signal)

    let outputStat
    try { outputStat = await fsp.stat(temporaryPath) } catch { throw fail('mp4_export_invalid') }
    if (!outputStat.isFile() || outputStat.size < 12) throw fail('mp4_export_invalid')
    const file = await fsp.open(temporaryPath, 'r+')
    try {
      const header = Buffer.alloc(12)
      const { bytesRead } = await file.read(header, 0, header.length, 0)
      if (bytesRead !== header.length || header.toString('ascii', 4, 8) !== 'ftyp') throw fail('mp4_export_invalid')
      await file.sync()
    } finally { await file.close() }
    checkAbort(signal)
    await assertAuthorized()
    checkAbort(signal)
    await fsp.rename(temporaryPath, destination)
    try {
      const final = await fsp.open(destination, 'r')
      try { await final.sync() } finally { await final.close() }
    } catch {}
    try { onProgress(1) } catch {}
    return { exported: true, fileName: path.basename(destination), byteLength: outputStat.size }
  } catch (error) {
    requestChildTermination()
    try { sourceStream?.destroy?.(error) } catch {}
    try { child?.stdin?.destroy?.() } catch {}
    if (sourcePump) { try { await sourcePump } catch {} }
    if (!childClosed) {
      await Promise.race([childClosedPromise, new Promise(resolve => setTimeout(resolve, 1500))])
      if (!childClosed) {
        try { child?.kill?.('SIGKILL') } catch {}
        await Promise.race([childClosedPromise, new Promise(resolve => setTimeout(resolve, 1000))])
      }
    }
    try { await fsp.rm(temporaryPath, { force: true }) } catch {}
    if (abortRequested) throw fail('recording_operation_cancelled')
    if (error?.code) throw error
    throw fail(spawnError ? 'ffmpeg_unavailable' : 'mp4_export_failed')
  } finally {
    signal?.removeEventListener?.('abort', onAbort)
    clearTimeout(timeout)
    clearTimeout(forceKillTimer)
    // Do not expose FFmpeg stderr: it can include local paths and media metadata.
    stderrTail = Buffer.alloc(0)
  }
}

module.exports = {
  exportRecordingToMp4,
  buildMp4Args,
  parseFfmpegProgress,
  probeFfmpegEncoders,
  EXPORT_RESERVE_BYTES,
}
