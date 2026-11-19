// Hardening regressions (#123 rate limit, #124 CSRF, #127 headers/500/child env) against an isolated server copy, no Odoo needed.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const SRC = resolve(import.meta.dirname, '..', '..');
const adminPassword = randomBytes(24).toString('hex'), adminUser = 'adm-' + randomBytes(4).toString('hex'); // tên và mật khẩu ngẫu nhiên mỗi lần chạy, không có giá trị cố định trong mã
const secrets = { AI_API_KEY: randomBytes(12).toString('hex'), ANTHROPIC_API_KEY: randomBytes(12).toString('hex'), SECRET_KEY: randomBytes(24).toString('hex') };
let root, server, base;

const login = (user, password, ip = '203.0.113.1') => fetch(base + '/api/login', { method: 'POST', headers: { 'cf-connecting-ip': ip }, body: JSON.stringify({ user, password }) });
const adminLogin = (ip) => login(adminUser, adminPassword, ip);
const wrong = async (n, user, ip) => { for (let i = 0; i < n; i++) assert.equal((await login(user, 'x' + i, ip)).status, 401); };

before(async () => {
  root = mkdtempSync(join(tmpdir(), 'qc-hardening-'));
  for (const d of ['web', 'scripts', 'src/bdd']) cpSync(join(SRC, d), join(root, d), { recursive: true });
  cpSync(join(SRC, 'package.json'), join(root, 'package.json'));
  symlinkSync(join(SRC, 'node_modules'), join(root, 'node_modules'));
  mkdirSync(join(root, 'runs'), { recursive: true });
  mkdirSync(join(root, 'features/default'), { recursive: true });
  writeFileSync(join(root, 'features/default/a.feature'), 'Tính năng: A\n  Kịch bản: B\n    Khi bấm nút "New"\n');
  writeFileSync(join(root, 'runs/projects.json'), JSON.stringify({ projects: [{ id: 'default', name: 'Default', envs: [], ai: {} }], users: {} }));
  const port = 24000 + process.pid % 10000;
  base = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, ['web/server.mjs'], { cwd: root, env: { ...process.env, PORT: String(port), WEB_PASSWORD: randomBytes(24).toString('hex'), ADMIN_USER: adminUser, ADMIN_PASSWORD: adminPassword, ...secrets, QC_RUN_CMD: 'env' } }); // QC_RUN_CMD=env: lần chạy chỉ in biến môi trường nó nhận được
  await new Promise((ok, fail) => {
    server.stdout.on('data', (d) => { if (String(d).includes('Web QC:')) ok(); });
    server.once('exit', () => fail(new Error('Server exited')));
  });
});
after(async () => {
  if (server && server.exitCode === null) { server.kill(); await new Promise((r) => server.once('exit', r)); }
  if (root) rmSync(root, { recursive: true, force: true });
});

test('#123 10 failed logins lock the address, even for the right password; other addresses are unaffected', async () => {
  await wrong(10, 'someone', '203.0.113.10');
  const locked = await adminLogin('203.0.113.10');
  assert.equal(locked.status, 429);
  assert.ok(Number(locked.headers.get('retry-after')) > 0);
  assert.match((await locked.json()).errors[0], /thử lại sau/);
  assert.equal((await adminLogin('203.0.113.11')).status, 200);
});

test('#123 10 failed logins lock the account even when the address changes', async () => {
  for (let i = 0; i < 10; i++) assert.equal((await login('victim', 'x' + i, `203.0.113.${20 + i}`)).status, 401);
  assert.equal((await login('victim', 'x', '203.0.113.99')).status, 429);
});

test('#123 a successful login clears that account counter', async () => {
  await wrong(9, adminUser, '203.0.113.30');
  assert.equal((await adminLogin('203.0.113.31')).status, 200);
  await wrong(9, adminUser, '203.0.113.32');
  assert.equal((await adminLogin('203.0.113.33')).status, 200);
});

test('#124 writes from another origin are refused; same origin and no Origin still work', async () => {
  const cookie = (await adminLogin('203.0.113.40')).headers.get('set-cookie').split(';')[0];
  const create = (origin) => fetch(base + '/api/admin/users', { method: 'POST', headers: { cookie, 'content-type': 'text/plain', ...(origin && { origin }) }, body: JSON.stringify({ user: 'csrf-' + (origin ? 'x' : 'n'), password: randomBytes(12).toString('hex') }) });
  assert.equal((await create('https://evil.example')).status, 403);
  assert.equal((await create(`http://127.0.0.2:${new URL(base).port}`)).status, 403);
  const users = async () => (await (await fetch(base + '/api/admin/users', { headers: { cookie } })).json()).users.map((u) => u.user);
  assert.ok(!(await users()).includes('csrf-x'));
  assert.equal((await create(base)).status, 200);
  assert.equal((await create(null)).status, 200);
  assert.ok((await users()).includes('csrf-n'));
});

test('#127 responses carry nosniff and frame protection; a server error hides internal details', async () => {
  const cookie = (await adminLogin('203.0.113.50')).headers.get('set-cookie').split(';')[0];
  const page = await fetch(base + '/login');
  assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(page.headers.get('x-frame-options'), 'SAMEORIGIN'); // chỉ chính web này nhúng được (Chat AI nổi), web khác thì không
  assert.equal(page.headers.get('content-security-policy'), "frame-ancestors 'self'");
  assert.equal(page.headers.get('referrer-policy'), 'same-origin');
  const bad = await fetch(base + '/api/admin/users', { method: 'POST', headers: { cookie }, body: '{not json' });
  assert.equal(bad.status, 400); // JSON hỏng là lỗi của người gọi; vẫn không lộ chi tiết parser
  const msg = (await bad.json()).errors[0];
  assert.ok(!/JSON|token|position/i.test(msg), msg);
});

test('#127 the test process only receives the variables it needs', async () => {
  process.env.WEB_PASSWORD = 'x';
  const { childEnv } = await import('../lib/runner.mjs');
  const env = childEnv({ PATH: '/bin', HOME: '/h', NODE_ENV: 'a', PLAYWRIGHT_BROWSERS_PATH: '/b', ODOO_URL: 'u', QC_PROGRESS_FILE: 'f', CI: '1', WEB_PASSWORD: 's', ADMIN_PASSWORD: 's', SECRET_KEY: 's', AI_API_KEY: 's', ANTHROPIC_API_KEY: 's' });
  assert.deepEqual(Object.keys(env).sort(), ['CI', 'HOME', 'NODE_ENV', 'ODOO_URL', 'PATH', 'PLAYWRIGHT_BROWSERS_PATH', 'QC_PROGRESS_FILE']);
});

test('#127 a real run started from the web does not leak server secrets into the test process', async () => {
  const cookie = (await adminLogin('203.0.113.60')).headers.get('set-cookie').split(';')[0];
  const post = (path, body) => fetch(base + path, { method: 'POST', headers: { cookie }, body: JSON.stringify(body) });
  assert.equal((await post('/api/admin/env', { name: 'Dev', url: 'https://odoo.example', user: 'qc', password: randomBytes(8).toString('hex') })).status, 200);
  const started = await (await post('/api/run?file=features/default/a.feature', {})).json();
  assert.ok(started.id, JSON.stringify(started));
  for (let i = 0; i < 50; i++) { // chờ lần chạy xong
    if (!(await (await fetch(base + '/api/state', { headers: { cookie } })).json()).running) break;
    await new Promise((r) => setTimeout(r, 200));
  }
  const log = readFileSync(join(root, 'runs', started.id, 'log.txt'), 'utf8');
  assert.match(log, /ODOO_URL=https:\/\/odoo\.example/);
  for (const [name, value] of [['WEB_PASSWORD', null], ['ADMIN_PASSWORD', adminPassword], ...Object.entries(secrets)]) {
    assert.ok(!log.includes(name + '='), `${name} reached the test process`);
    if (value) assert.ok(!log.includes(value), `${name} value reached the test process`);
  }
});
