import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const SRC = resolve(import.meta.dirname, '..', '..');
function runFixture(script, env = {}) {
  const root = mkdtempSync(join(tmpdir(), 'qc-runner-regressions-'));
  try {
    for (const d of ['web', 'scripts', 'src/bdd']) cpSync(join(SRC, d), join(root, d), { recursive: true });
    cpSync(join(SRC, 'package.json'), join(root, 'package.json'));
    symlinkSync(join(SRC, 'node_modules'), join(root, 'node_modules'));
    mkdirSync(join(root, 'runs'), { recursive: true });
    writeFileSync(join(root, 'fixture.mjs'), `import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
const RealDate = Date;
globalThis.Date = class extends RealDate {
  constructor(...args) { super(...(args.length ? args : ['2026-11-14T23:59:59.000Z'])); }
  static now() { return RealDate.parse('2026-11-14T23:59:59.000Z'); }
};
const { startRun, current } = await import('./web/lib/runner.mjs');
const project = { id: 'default', name: 'Default' }, target = { id: 'dev', name: 'Dev' };
const run = () => new Promise((resolve) => startRun([], undefined, project, target, { onDone: resolve }));
${script}\n`);
    return JSON.parse(execFileSync(process.execPath, ['fixture.mjs'], {
      cwd: root, env: { ...process.env, WEB_PASSWORD: randomBytes(24).toString('hex'), SECRET_KEY: randomBytes(32).toString('hex'), QC_RUN_CMD: 'exit 1', ...env }, encoding: 'utf8', timeout: 15_000,
    }));
  } finally { rmSync(root, { recursive: true, force: true }); }
}

test('fast sequential runs allocate distinct legacy-shaped IDs across midnight without replacing metadata', () => {
  const result = runFixture(`
mkdirSync('runs/20261115-000000');
const first = await run();
const original = readFileSync('runs/' + first.id + '/meta.json', 'utf8');
const second = await run();
const third = await run();
assert.equal(readFileSync('runs/' + first.id + '/meta.json', 'utf8'), original);
console.log(JSON.stringify([first, second, third].map((m) => ({ id: m.id, status: m.status }))));
`);
  assert.deepEqual(result, [
    { id: '20261114-235959', status: 'failed' },
    { id: '20261115-000001', status: 'failed' },
    { id: '20261115-000002', status: 'failed' },
  ]);
});

test('unavailable shell marks the run failed and clears running state without crashing', () => {
  const result = runFixture(`
const result = await run();
console.log(JSON.stringify({ status: result.status, note: result.note, running: current.id }));
`, { PATH: '' });
  assert.equal(result.status, 'failed');
  assert.equal(result.running, null);
  assert.match(result.note, /ENOENT/);
});

test('run allocation propagates filesystem failures other than an existing ID', () => {
  const result = runFixture(`
rmSync('runs', { recursive: true });
writeFileSync('runs', 'blocked');
assert.throws(() => startRun([], undefined, project, target), { code: 'ENOTDIR' });
console.log(JSON.stringify({ running: current.id }));
`);
  assert.equal(result.running, null);
});
