const http = require('node:http')
const net = require('net')

function checkLoopbackBind(port) {
  return new Promise(resolve => {
    const s = net.createServer()
    s.once('error', resolve)
    s.once('listening', () => s.close(resolve))
    try { s.listen(port, '127.0.0.1') } catch (error) { resolve(error) }
  })
}

// Never terminate a process merely because it owns one of MockMate's preferred ports.
// The single-instance lock prevents duplicate MockMate desktop processes, but ports can
// legitimately belong to unrelated developer tools or services. Fail safely and tell the
// user which port is occupied instead of guessing ownership and killing another process.
async function ensurePortFree(port, label) {
  const bindError = await checkLoopbackBind(port)
  if (!bindError) return
  const code = bindError.code || 'LOOPBACK_BIND_FAILED'
  const message = code === 'EADDRINUSE'
    ? `${label} port ${port} is already in use. Close the application using that port or configure MockMate to use a different port, then reopen MockMate.`
    : ['EACCES', 'EPERM'].includes(code)
      ? `${label} service was denied permission to listen on local port ${port}. Check system policy or security software, then reopen MockMate.`
      : `${label} service could not listen on 127.0.0.1:${port} (${code}).`
  throw Object.assign(new Error(message), { code, port })
}

// Verify an expected MockMate service via its OWN process ID on loopback.
// A 200 response from an arbitrary process using our port must never count as ready.
function probeOwnedLoopbackService({ port, pid, service, timeoutMs = 900 } = {}) {
  if (!Number.isInteger(port) || port < 1 || port > 65535 ||
      !Number.isInteger(pid) || pid < 1 || !service) return Promise.resolve(false)
  return new Promise(resolve => {
    let finished = false
    const done = result => { if (finished) return; finished = true; resolve(result) }
    let req
    try {
      req = http.get({
        host: '127.0.0.1', port, path: '/health', agent: false,
        headers: { accept: 'application/json', 'cache-control': 'no-store' },
      }, res => {
        let body = ''
        res.on('data', chunk => {
          body += chunk.toString('utf8')
          if (body.length > 2048) req.destroy()
        })
        res.on('end', () => {
          try {
            const actual = JSON.parse(body)
            done(res.statusCode === 200 &&
              actual?.ok === true &&
              actual?.service === service &&
              actual?.pid === pid)
          } catch { done(false) }
        })
        res.on('error', () => done(false))
      })
      req.setTimeout(Math.max(250, timeoutMs), () => req.destroy())
      req.on('error', () => done(false))
    } catch { done(false) }
  })
}

function makeOwnedLoopbackProbe(child, { port, service }) {
  // UtilityProcess.pid can initially be undefined until spawn; re-read each poll.
  return () => probeOwnedLoopbackService({
    port, service, pid: Number(child?.pid),
  })
}

module.exports = { ensurePortFree, probeOwnedLoopbackService, makeOwnedLoopbackProbe }
