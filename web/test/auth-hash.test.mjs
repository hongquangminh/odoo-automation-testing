// npm run test:web — băm đăng nhập .env dùng scrypt, không sha256 (#CodeQL js/insufficient-password-hash)
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes, scryptSync } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const SRC = resolve(import.meta.dirname, '..', '..');
const AUTH_SRC = join(SRC, 'web/lib/auth.mjs');
const [ENV_QC_PW, ENV_ADMIN_PW, STORE_USER_PW] = Array.from({ length: 3 }, () => randomBytes(18).toString('hex'));
const STORE_QC = 'storeqc-' + randomBytes(4).toString('hex');
const hashPw = (pw) => { const salt = randomBytes(16); return `scrypt$${salt.toString('base64url')}$${scryptSync(pw, salt, 32).toString('base64url')}`; };

let root, server, base;

const login = async (user, password) => {
  const r = await fetch(base + '/api/login', { method: 'POST', body: JSON.stringify({ user, password }) });
  return { status: r.status, body: await r.json() };
};

before(async () => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'qc-auth-hash-')));
  for (const d of ['web', 'scripts', 'src/bdd']) cpSync(join(SRC, d), join(root, d), { recursive: true });
  cpSync(join(SRC, 'package.json'), join(root, 'package.json'));
  symlinkSync(join(SRC, 'node_modules'), join(root, 'node_modules'));
  mkdirSync(join(root, 'runs'), { recursive: true });
  writeFileSync(join(root, 'runs/projects.json'), JSON.stringify({
    projects: [{ id: 'default', name: 'Default', envs: [] }],
    users: { [STORE_QC]: { projects: [], hash: hashPw(STORE_USER_PW) } },
  }));

  const port = 25100 + Math.floor(Math.random() * 5000);
  base = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, ['web/server.mjs'], {
    cwd: root,
    env: { ...process.env, PORT: String(port), WEB_USER: 'qc', WEB_PASSWORD: ENV_QC_PW, ADMIN_USER: 'admin', ADMIN_PASSWORD: ENV_ADMIN_PW, SECRET_KEY: randomBytes(32).toString('hex') },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let err = '';
  server.stderr.on('data', (d) => { err += d; });
  await new Promise((ok, fail) => {
    server.stdout.on('data', (d) => { if (String(d).includes('Web QC:')) ok(); });
    server.once('exit', () => fail(new Error(`Server exited: ${err}`)));
  });
});

after(async () => {
  if (server && server.exitCode === null) { server.kill(); await new Promise((r) => server.once('exit', r)); }
  if (root) rmSync(root, { recursive: true, force: true });
});

test('auth.mjs không băm mật khẩu đăng nhập bằng sha256', () => {
  const src = readFileSync(AUTH_SRC, 'utf8');
  assert.doesNotMatch(src, /createHash\s*\(\s*['"]sha256['"]\s*\)/);
  assert.match(src, /scryptSync/);
});

test('đăng nhập tài khoản .env: đúng/sai mật khẩu và sai tên', async () => {
  const qc = await login('qc', ENV_QC_PW);
  assert.equal(qc.status, 200);
  assert.deepEqual(qc.body, { role: 'qc' });

  const admin = await login('admin', ENV_ADMIN_PW);
  assert.equal(admin.status, 200);
  assert.deepEqual(admin.body, { role: 'admin' });

  assert.equal((await login('qc', ENV_QC_PW + 'x')).status, 401);
  assert.equal((await login('admin', ENV_ADMIN_PW + 'x')).status, 401);
  assert.equal((await login('khong-ton-tai', ENV_QC_PW)).status, 401);
});

test('tài khoản QC do admin tạo (store) vẫn đăng nhập', async () => {
  const r = await login(STORE_QC, STORE_USER_PW);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { role: 'qc' });
  assert.equal((await login(STORE_QC, STORE_USER_PW + 'x')).status, 401);
});