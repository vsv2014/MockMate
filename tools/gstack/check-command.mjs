import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { lstatSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
const commit = '9b070988efb5f0c82266efd4deeebd94d0f35884';
const paths = [
  'careful/bin/check-careful.sh', 'careful/bin/hook-extract.sh',
  'careful/bin/mask-commit-message.awk', 'bin/gstack-state-root.sh',
  'LICENSE', 'agents-digest/gstack-AGENTS.md', 'review/checklist.md',
  'review/references/blocker-gate.md',
];
const limits = { clear: 0, unavailable: 2, review: 3, deny: 4 };
const unavailable = reason => ({ decision: 'unavailable', reason, commit });
const inside = (parent, child) => {
  const rel = relative(parent, child);
  return rel === '' || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep));
};
const nonarrayObject = value => !!value && typeof value === 'object' && !Array.isArray(value);

// These hashes verify exact pinned Git blobs, not a code signature.
export function verifyVendor(directory = here) {
  const manifest = JSON.parse(readFileSync(join(directory, 'vendor-manifest.json'), 'utf8'));
  if (manifest.commit !== commit || manifest.upstream !== 'https://github.com/garrytan/gstack' ||
      !nonarrayObject(manifest.gitBlobSha1) ||
      Object.keys(manifest.gitBlobSha1).length !== paths.length) {
    throw new Error('Unexpected vendor manifest.');
  }
  const vendor = join(directory, 'vendor');
  for (const path of paths) {
    const file = join(vendor, path);
    // Check all path segments so an accidental symlink cannot redirect a read.
    let current = vendor;
    if (lstatSync(current).isSymbolicLink()) throw new Error('Symlinked vendor root.');
    for (const part of path.split('/')) {
      current = join(current, part);
      if (lstatSync(current).isSymbolicLink()) throw new Error('Symlinked vendor path.');
    }
    if (!lstatSync(file).isFile()) throw new Error('Non-regular vendor file.');
    const bytes = readFileSync(file);
    const hash = createHash('sha1').update('blob ' + bytes.length + '\0').update(bytes).digest('hex');
    if (hash !== manifest.gitBlobSha1[path]) throw new Error('Vendor integrity mismatch: ' + path);
  }
  return manifest;
}

export function interpretHook(value) {
  if (!nonarrayObject(value)) return unavailable('Unexpected upstream response.');
  if (Object.keys(value).length === 0) return { decision: 'clear', commit };
  const hook = value.hookSpecificOutput;
  if (!nonarrayObject(hook) || hook.hookEventName !== 'PreToolUse' ||
      !['ask', 'deny'].includes(hook.permissionDecision) ||
      typeof hook.permissionDecisionReason !== 'string' || !hook.permissionDecisionReason.trim()) {
    return unavailable('Unexpected upstream response.');
  }
  return { decision: hook.permissionDecision === 'ask' ? 'review' : 'deny',
    reason: hook.permissionDecisionReason, commit };
}

export function checkCommand(payload) {
  if (!nonarrayObject(payload) || !['Bash', 'PowerShell'].includes(payload.tool_name) ||
      !nonarrayObject(payload.tool_input) || typeof payload.tool_input.command !== 'string' ||
      !payload.tool_input.command.trim() || payload.tool_input.command.length > 32768 ||
      payload.tool_input.command.includes('\0') ||
      (payload.cwd !== undefined && typeof payload.cwd !== 'string')) {
    return unavailable('Expected Bash or PowerShell hook JSON with a nonempty command (max 32768 characters).');
  }
  let cwd;
  try {
    cwd = realpathSync(payload.cwd ?? process.cwd());
    if (!inside(realpathSync(root), cwd) || !lstatSync(cwd).isDirectory()) {
      return unavailable('Run inside the MockMate checkout.');
    }
    verifyVendor();
  } catch {
    return unavailable('Working directory or vendor integrity check failed. Run doctor.');
  }
  let state;
  try {
    state = mkdtempSync(join(tmpdir(), 'mockmate-gstack-'));
    const env = {
      PATH: process.env.PATH ?? '',
      HOME: state, USERPROFILE: state, GSTACK_STATE_ROOT: join(state, 'state'),
      GSTACK_OFFLINE: '1', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(state, 'gitconfig'),
      GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', LC_ALL: 'C',
      // MSYS/Git Bash needs these Windows process variables.
      ...Object.fromEntries(['SystemRoot', 'WINDIR', 'ComSpec', 'PATHEXT']
        .filter(key => process.env[key]).map(key => [key, process.env[key]])),
    };
    const result = spawnSync('bash', ['--noprofile', '--norc', join(here, 'vendor/careful/bin/check-careful.sh')], {
      cwd, env, shell: false, timeout: 5000, maxBuffer: 65536, encoding: 'utf8',
      input: JSON.stringify({ tool_name: payload.tool_name, cwd, tool_input: { command: payload.tool_input.command } }),
    });
    if (result.error || result.status !== 0 || result.signal || result.stderr.trim()) {
      return unavailable('Upstream checker failed or prerequisites are unavailable.');
    }
    return interpretHook(JSON.parse(result.stdout));
  } catch {
    return unavailable('Could not obtain a valid upstream check.');
  } finally {
    if (state) {
      try { rmSync(state, { recursive: true, force: true }); } catch { /* best-effort cleanup of isolated state */ }
    }
  }
}

export async function readPayload(stream) {
  let length = 0;
  const chunks = [];
  for await (const chunk of stream) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    length += bytes.length;
    if (length > 65536) throw new Error('Hook JSON exceeds 64 KiB.');
    chunks.push(bytes);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

export function doctor() {
  try { verifyVendor(); } catch (error) { return unavailable(error.message); }
  const probe = command => checkCommand({ tool_name: 'Bash', cwd: root, tool_input: { command } });
  const harmless = probe('git status');
  const dangerous = probe('git push --force origin main'); // inspected string only
  if (harmless.decision !== 'clear' || dangerous.decision !== 'deny') {
    return unavailable('Self-probe failed; requires working Bash and upstream utilities (including Python 3 or Node).');
  }
  return { decision: 'clear', commit, verifiedFiles: paths.length,
    probes: { harmless: harmless.decision, forcePushMain: dangerous.decision },
    mode: 'opt-in advisory preflight; inspected commands are never executed' };
}

async function main() {
  let result;
  try {
    if (process.argv.length !== 3) result = unavailable('Usage: check-command.mjs doctor|check');
    else if (process.argv[2] === 'doctor') result = doctor();
    else if (process.argv[2] === 'check') result = checkCommand(await readPayload(process.stdin));
    else result = unavailable('Usage: check-command.mjs doctor|check');
  } catch { result = unavailable('Invalid or oversized hook JSON.'); }
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
  process.exitCode = limits[result.decision];
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main();
