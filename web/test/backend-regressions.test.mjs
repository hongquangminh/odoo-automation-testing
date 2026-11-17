// Focused API regressions against an isolated copy, without an Odoo connection.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const SRC = resolve(import.meta.dirname, '..', '..');
const FILE = 'features/default/a.feature';
const FEATURE = (id) => `Tính năng: Bán hàng\n  @id:${id}\n  Kịch bản: Tạo đơn\n    Khi bấm nút "New"\n`;
const INTERRUPTED = '20260901-000000';
const adminPassword = randomBytes(24).toString('hex');
let root, server, base, cookie;

const request = async (path, options = {}) => {
  const r = await fetch(base + path, { ...options, headers: { cookie, ...options.headers } });
  return { status: r.status, body: await r.json() };
};
const meta = (id, over = {}) => {
  mkdirSync(join(root, 'runs', id), { recursive: true });
  writeFileSync(join(root, 'runs', id, 'meta.json'), JSON.stringify({ id, projectId: 'default', envId: 'dev', envName: 'Dev', startedAt: '2026-10-01T00:00:00.000Z', status: 'passed', files: [FILE], tests: [{ file: FILE, title: 'Tạo đơn', status: 'passed' }], stats: { passed: 1, failed: 0 }, ...over }));
};

before(async () => {
  // realpath: trên macOS /var là symlink về /private/var, so sánh đường dẫn trong hook phải cùng dạng
  root = realpathSync(mkdtempSync(join(tmpdir(), 'qc-backend-regressions-')));
  for (const d of ['web', 'scripts', 'src/bdd']) cpSync(join(SRC, d), join(root, d), { recursive: true });
  cpSync(join(SRC, 'package.json'), join(root, 'package.json'));
  symlinkSync(join(SRC, 'node_modules'), join(root, 'node_modules'));
  mkdirSync(join(root, 'features/default'), { recursive: true });
  mkdirSync(join(root, 'features/other'), { recursive: true });
  mkdirSync(join(root, 'runs'), { recursive: true });
  writeFileSync(join(root, FILE), FEATURE('SO-1'));
  writeFileSync(join(root, 'features/other/a.feature'), FEATURE('OTHER-1'));
  writeFileSync(join(root, 'runs/projects.json'), JSON.stringify({
    projects: [{ id: 'default', name: 'Default', envs: [{ id: 'dev', name: 'Dev' }, { id: 'uat', name: 'UAT' }], schedules: [
      { id: 'nightly', name: 'Nightly', envId: 'dev', enabled: false, lastKey: '2026-09-01', last: { at: '2026-09-01T00:00:00.000Z', runId: INTERRUPTED, status: 'running' } },
      { id: 'finished', name: 'Finished', envId: 'dev', enabled: false, last: { at: '2026-09-01T00:00:00.000Z', runId: '20260901-000001', status: 'passed' } },
    ] }, { id: 'other', name: 'Other', envs: [] }], users: { qc: { projects: ['default'] } },
  }));
  meta(INTERRUPTED, { status: 'running', startedAt: '2026-09-01T00:00:00.000Z' });
  meta('20260915-000000', { envId: 'uat', envName: 'UAT', startedAt: '2026-09-15T00:00:00.000Z', status: 'failed', tests: [{ file: FILE, title: 'Tạo đơn', status: 'failed' }] });
  for (let i = 0; i < 210; i++) meta(`20261001-${String(i).padStart(6, '0')}`);
  // Count real directory scans to protect /state from reading the same history twice.
  writeFileSync(join(root, 'bootstrap.mjs'), `import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const original = fs.readdirSync;
fs.readdirSync = function(path, ...args) {
  if (String(path) === ${JSON.stringify(join(root, 'runs'))}) fs.appendFileSync(${JSON.stringify(join(root, 'scans.txt'))}, 'scan\\n');
  return original.call(this, path, ...args);
};
syncBuiltinESMExports();
await import('./web/server.mjs');\n`);
  let output = '';
  const port = 22000 + process.pid % 10000;
  base = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, ['bootstrap.mjs'], { cwd: root, env: { ...process.env, PORT: String(port), WEB_PASSWORD: randomBytes(24).toString('hex'), ADMIN_PASSWORD: adminPassword, SECRET_KEY: randomBytes(32).toString('hex') }, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stderr.on('data', (d) => { output += d; });
  await new Promise((ok, fail) => {
    server.stdout.on('data', (d) => { if (String(d).includes('Web QC:')) ok(); });
    server.once('exit', () => fail(new Error(`Server exited: ${output}`)));
  });
  const login = await fetch(base + '/api/login', { method: 'POST', body: JSON.stringify({ user: 'admin', password: adminPassword }) });
  assert.equal(login.status, 200);
  cookie = login.headers.get('set-cookie').split(';')[0];
});

after(async () => {
  if (server && server.exitCode === null) { server.kill(); await new Promise((r) => server.once('exit', r)); }
  if (root) rmSync(root, { recursive: true, force: true });
});

test('#142 /check reports the same cross-file ID conflict as /save, allows replacing the current file and ignores other projects', async () => {
  const text = FEATURE('SO-1');
  const check = await request('/api/check?path=features/default/new.feature', { method: 'POST', body: text });
  const save = await request('/api/save?path=features/default/new.feature', { method: 'POST', body: text });
  assert.equal(save.status, 400);
  assert.match(check.body.errors[0] || '', /@id:SO-1.*features\/default\/a.feature/);
  assert.deepEqual(check.body.errors, save.body.errors);

  for (const id of ['SO-1', 'OTHER-1']) {
    const checked = await request('/api/check?path=' + FILE, { method: 'POST', body: FEATURE(id) });
    assert.deepEqual(checked.body.errors, []);
  }
});

test('#144 startup repairs interrupted schedules and runs older than the first page', async () => {
  const db = JSON.parse(readFileSync(join(root, 'runs/projects.json'), 'utf8'));
  const [interrupted, finished] = db.projects[0].schedules;
  assert.equal(interrupted.last.status, 'failed');
  assert.equal(interrupted.last.runId, INTERRUPTED);
  assert.equal(interrupted.lastKey, '2026-09-01');
  assert.match(interrupted.last.note, /Server.*khởi động lại/);
  assert.equal(finished.last.status, 'passed');
  const run = JSON.parse(readFileSync(join(root, 'runs', INTERRUPTED, 'meta.json'), 'utf8'));
  assert.equal(run.status, 'failed');
  assert.match(run.note, /Server.*khởi động lại/);
});

test('#145 /state retains UAT history behind more than 200 newer Dev runs and scans project run history once', async () => {
  const state = await request('/api/state', { headers: { 'x-env': 'uat' } });
  assert.equal(state.body.runs.length, 50);
  assert.deepEqual(state.body.hist[FILE]?.h.map(({ id, status }) => ({ id, status })), [{ id: '20260915-000000', status: 'failed' }]);

  const before = readFileSync(join(root, 'scans.txt'), 'utf8').split('\n').length;
  assert.equal((await request('/api/state')).status, 200);
  const after = readFileSync(join(root, 'scans.txt'), 'utf8').split('\n').length;
  assert.equal(after - before, 1);
});
