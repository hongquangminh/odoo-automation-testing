// npm run test:web — issue #176 (phần A): tab còn giữ dự án/môi trường đã bị xoá hoặc thu quyền thì POST phải báo 409, không ghi sang dự án/môi trường đầu tiên; GET vẫn fallback để mở trang.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';

const SRC = resolve(import.meta.dirname, '..', '..');
const PORT = 19600 + (process.pid % 300);
const BASE = `http://127.0.0.1:${PORT}`;
const FILE = 'features/default/ban-hang/a.feature';
const STALE_MSG = 'Dự án hoặc môi trường đang chọn không còn (đã xoá hoặc bị thu quyền). Tải lại trang.';
const GHERKIN = (name) => `# language: vi\nTính năng: ${name}\n\n  Kịch bản: ${name}\n    Biết mở menu "Sales > Orders"\n`;
// mật khẩu thử sinh mới mỗi lần chạy
const ADMIN_PW = randomBytes(9).toString('hex');
const WEB_PW = randomBytes(9).toString('hex');
const ENV_PW = randomBytes(9).toString('hex');

let root, server, cookie;
let defaultEnvId, projectB, projectBEnvId, projectGone;

const post = (p, body, headers = {}) => fetch(BASE + p, {
  method: 'POST',
  headers: { cookie, ...headers },
  body: typeof body === 'string' ? body : JSON.stringify(body),
});
const jsonOf = async (r) => ({ status: r.status, body: await r.json() });
const save = (path, text, headers = {}) => post(`/api/save?path=${encodeURIComponent(path)}`, text, headers);
const onDisk = (rel) => readFileSync(join(root, rel), 'utf8');

before(async () => {
  root = mkdtempSync(join(tmpdir(), 'qc-stale-'));
  for (const d of ['web', 'scripts', 'src/bdd', 'templates', 'docs/qc']) cpSync(join(SRC, d), join(root, d), { recursive: true });
  cpSync(join(SRC, 'package.json'), join(root, 'package.json'));
  symlinkSync(join(SRC, 'node_modules'), join(root, 'node_modules'));
  mkdirSync(join(root, 'features/default/ban-hang'), { recursive: true });
  writeFileSync(join(root, FILE), GHERKIN('Ban đầu'));

  server = spawn('node', ['web/server.mjs'], {
    cwd: root,
    env: { ...process.env, ODOO_URL: '', ODOO19E_URL: '', PORT, QC_RUN_CMD: 'sleep 1', WEB_PASSWORD: WEB_PW, ADMIN_PASSWORD: ADMIN_PW, SECRET_KEY: randomBytes(32).toString('hex') },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  await new Promise((ok, fail) => {
    server.stdout.on('data', (d) => /Web QC/.test(d) && ok());
    server.on('exit', () => fail(new Error('server thoát sớm')));
  });

  const login = await fetch(`${BASE}/api/login`, { method: 'POST', body: JSON.stringify({ user: 'admin', password: ADMIN_PW }) });
  cookie = login.headers.get('set-cookie').split(';')[0];

  const env = async (projectId) => jsonOf(await post('/api/admin/env', { name: 'Dev', url: 'http://127.0.0.1:1', user: 'qc', password: ENV_PW }, { 'x-project': projectId }));
  defaultEnvId = (await env('default')).body.envs.find((e) => e.name === 'Dev').id;

  projectB = (await jsonOf(await post('/api/admin/projects', { name: 'Dự án B' }))).body.id;
  projectBEnvId = (await env(projectB)).body.envs.find((e) => e.name === 'Dev').id;
  mkdirSync(join(root, `features/${projectB}/ban-hang`), { recursive: true });
  writeFileSync(join(root, `features/${projectB}/ban-hang/b.feature`), GHERKIN('Của B'));

  // dự án tạo rồi xoá: mô phỏng tab cũ còn giữ id đã bị xoá
  projectGone = (await jsonOf(await post('/api/admin/projects', { name: 'Dự án sẽ xoá' }))).body.id;
  assert.equal((await post('/api/admin/project/delete', { id: projectGone }, { 'x-project': projectGone })).status, 200);
});

after(async () => {
  server?.kill();
  if (root) rmSync(root, { recursive: true, force: true });
});

test('issue #176A: POST với x-project/x-env cũ báo 409, không ghi sang target đầu tiên; GET vẫn fallback', async (t) => {
  await t.test('(a) header hợp lệ vẫn lưu bình thường', async () => {
    assert.equal((await save(FILE, GHERKIN('Hợp lệ'), { 'x-project': 'default', 'x-env': defaultEnvId })).status, 200);
    assert.match(onDisk(FILE), /Hợp lệ/);
  });

  await t.test('(b) x-project không tồn tại: 409 và dự án đầu tiên không đổi', async () => {
    const before = onDisk(FILE);
    const r = await jsonOf(await save(FILE, GHERKIN('Ghi nhầm'), { 'x-project': 'khong-ton-tai', 'x-env': defaultEnvId }));
    assert.equal(r.status, 409);
    assert.deepEqual(r.body.errors, [STALE_MSG]);
    assert.equal(onDisk(FILE), before);
  });

  await t.test('(c) x-project đã bị xoá: 409 và dự án đầu tiên không đổi', async () => {
    const before = onDisk(FILE);
    const r = await jsonOf(await save(FILE, GHERKIN('Ghi nhầm'), { 'x-project': projectGone }));
    assert.equal(r.status, 409);
    assert.deepEqual(r.body.errors, [STALE_MSG]);
    assert.equal(onDisk(FILE), before);
  });

  await t.test('(d) x-env không còn trong dự án: 409 và môi trường đầu tiên không bị ghi', async () => {
    const before = onDisk(FILE);
    const r = await jsonOf(await save(FILE, GHERKIN('Ghi nhầm'), { 'x-project': 'default', 'x-env': 'env-da-xoa' }));
    assert.equal(r.status, 409);
    assert.deepEqual(r.body.errors, [STALE_MSG]);
    assert.equal(onDisk(FILE), before);
  });

  await t.test('(e) GET với header cũ vẫn 200 và fallback về dự án/môi trường đầu tiên', async () => {
    const state = await jsonOf(await fetch(`${BASE}/api/state`, { headers: { cookie, 'x-project': 'khong-ton-tai', 'x-env': 'env-da-xoa' } }));
    assert.equal(state.status, 200);
    assert.equal(state.body.project.id, 'default');
    assert.equal(state.body.env, defaultEnvId);
    const file = await fetch(`${BASE}/api/file?path=${encodeURIComponent(FILE)}`, { headers: { cookie, 'x-project': projectGone, 'x-env': 'env-da-xoa' } });
    assert.equal(file.status, 200);
    assert.match(await file.text(), /Hợp lệ/);
  });

  await t.test('(f) header hợp lệ của dự án thứ hai vẫn ghi đúng dự án đó', async () => {
    const path = `features/${projectB}/ban-hang/b.feature`;
    assert.equal((await save(path, GHERKIN('Bản của B'), { 'x-project': projectB, 'x-env': projectBEnvId })).status, 200);
    assert.match(onDisk(path), /Bản của B/);
    assert.match(onDisk(FILE), /Hợp lệ/); // dự án đầu tiên không bị đụng tới
  });

  await t.test('(g) POST không phụ thuộc dự án đang chọn vẫn chạy dù header cũ: tạo dự án, quản lý tài khoản', async () => {
    const created = await jsonOf(await post('/api/admin/projects', { name: 'Dự án C' }, { 'x-project': 'khong-ton-tai' }));
    assert.equal(created.status, 200);
    assert.ok(created.body.id);

    const user = await jsonOf(await post('/api/admin/users', { user: 'tai-khoan-thu', password: ENV_PW, own: false }, { 'x-project': 'khong-ton-tai' }));
    assert.equal(user.status, 200);
    assert.ok(user.body.users.some((u) => u.user === 'tai-khoan-thu'));
  });
});
