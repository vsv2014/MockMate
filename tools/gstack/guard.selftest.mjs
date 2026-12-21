import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, appendFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { checkCommand, doctor, interpretHook, readPayload, verifyVendor } from './check-command.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
const hook = (command, tool_name = 'Bash', cwd = root) => ({ tool_name, cwd, tool_input: { command } });
const cli = (arg, input, env = process.env) => spawnSync(process.execPath,
  [join(here, 'check-command.mjs'), arg], { cwd: root, input, env, encoding: 'utf8', timeout: 10000 });

test('eight upstream files match the pinned Git blobs', () => assert.equal(Object.keys(verifyVendor().gitBlobSha1).length, 8));
test('doctor sees real upstream clear and deny results', () => {
  const result = doctor();
  assert.equal(result.decision, 'clear');
  assert.deepEqual(result.probes, { harmless: 'clear', forcePushMain: 'deny' });
});
for (const [command, expected] of [
  ['git status', 'clear'],
  ['git status && git diff', 'clear'],
  ['git push --force origin main', 'deny'],
  ['git status; git push --force origin main', 'deny'],
  ['rm -rf /', 'deny'],
  ['git reset --hard HEAD~1', 'review'],
  ['git push --force origin feature', 'review'],
  ['docker system prune -a', 'review'],
]) test('inert command classification: ' + command, () => {
  assert.equal(checkCommand(hook(command)).decision, expected);
});
test('checker does not execute inspected commands', () => {
  const directory = mkdtempSync(join(tmpdir(), 'gstack-sentinel-'));
  try {
    const sentinel = join(directory, 'should-not-exist');
    const command = 'printf test > ' + JSON.stringify(sentinel);
    assert.equal(checkCommand(hook(command)).decision, 'clear');
    assert.equal(existsSync(sentinel), false);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
test('PowerShell hook shape works for a harmless command', () => {
  assert.equal(checkCommand(hook('git status', 'PowerShell')).decision, 'clear');
});
test('malformed, unsupported and oversized hook payloads never return clear', () => {
  for (const payload of [null, [], {}, hook(''), hook('a'.repeat(32769)), hook('a\0b'), hook('git status', 'Unknown'), hook('git status', 'Bash', 123)]) {
    assert.equal(checkCommand(payload).decision, 'unavailable');
  }
});
test('working directory outside the project is refused', () => {
  assert.equal(checkCommand(hook('git status', 'Bash', dirname(root))).decision, 'unavailable');
});
test('upstream response parser fails closed for unknown schemas', () => {
  for (const value of [null, [], { other: true }, { hookSpecificOutput: { permissionDecision: 'allow' } }]) {
    assert.equal(interpretHook(value).decision, 'unavailable');
  }
});
test('changed vendor bytes fail the integrity check', () => {
  const directory = mkdtempSync(join(tmpdir(), 'gstack-integrity-'));
  try {
    cpSync(join(here, 'vendor'), join(directory, 'vendor'), { recursive: true });
    cpSync(join(here, 'vendor-manifest.json'), join(directory, 'vendor-manifest.json'));
    appendFileSync(join(directory, 'vendor', 'review', 'checklist.md'), '\nchanged\n');
    assert.throws(() => verifyVendor(directory), /integrity mismatch/);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
test('stdin parser bounds the byte length', async () => {
  assert.deepEqual(await readPayload(Readable.from(['{"a":1}'])), { a: 1 });
  await assert.rejects(readPayload(Readable.from([Buffer.alloc(65537)])), /64 KiB/);
});
test('CLI returns documented exit codes for real upstream results', () => {
  for (const [command, expected] of [['git status', 0], ['git reset --hard HEAD~1', 3], ['git push --force origin main', 4]]) {
    assert.equal(cli('check', JSON.stringify(hook(command))).status, expected);
  }
  assert.equal(cli('check', '{malformed').status, 2);
});
test('missing Bash is unavailable, not clear', { skip: process.platform === 'win32' }, () => {
  const directory = mkdtempSync(join(tmpdir(), 'gstack-empty-path-'));
  try {
    const result = cli('check', JSON.stringify(hook('git status')), { ...process.env, PATH: directory });
    assert.equal(result.status, 2);
    assert.equal(JSON.parse(result.stdout).decision, 'unavailable');
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
