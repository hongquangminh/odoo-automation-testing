// npm run test:web — đăng nhập thật qua /api/login khi tài khoản .env trùng tên tài khoản đã lưu (#132, #140.5)
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes, scryptSync } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const SRC = resolve(import.meta.dirname, '..', '..');
const AUTH_SRC = join(SRC, 'web/lib/auth.mjs');
// mật khẩu ngẫu nhiên mỗi lần chạy, không có bí mật thật trong code
const [ENV_QC_PW, ENV_ADMIN_PW, SAVED_QC_PW, SAVED_ADMIN_PW, SAVED_USER_PW] = Array.from({ length: 5 }, () => randomBytes(18).toString('hex'));
// cùng định dạng băm scrypt với web/lib/projects.mjs hashPw()
const hashPw = (pw) => { const salt = randomBytes(16); return `scrypt$${salt.toString('base64url')}$${scryptSync(pw, salt, 32).toString('base64url')}`; };
let root, server, base;

const login = async (user, password) => {
  const r = await fetch(base + '/api/login', { method: 'POST', body: JSON.stringify({ user, password }) });
  return { status: r.status, body: await r.json(), cookie: r.headers.get('set-cookie') };
};
const get = async (path, cookie) => { const r = await fetch(base + path, { headers: { cookie } }); return { status: r.status, body: await r.json() }; };

before(async () => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'qc-login-env-')));
  for (const d of ['web', 'scripts', 'src/bdd']) cpSync(join(SRC, d), join(root, d), { recursive: true });
  cpSync(join(SRC, 'package.json'), join(root, 'package.json'));
  symlinkSync(join(SRC, 'node_modules'), join(root, 'node_modules'));
  mkdirSync(join(root, 'runs'), { recursive: true });
  // tài khoản đã lưu trùng tên tài khoản .env (qc, admin) nhưng khác mật khẩu, cộng 1 tài khoản thường
  const saved = (pw) => ({ projects: [], hash: hashPw(pw) });
  writeFileSync(join(root, 'runs/projects.json'), JSON.stringify({
    projects: [{ id: 'default', name: 'Default', envs: [] }],
    users: { qc: saved(SAVED_QC_PW), admin: saved(SAVED_ADMIN_PW), bob: saved(SAVED_USER_PW) },
  }));

  let output = '';
  const port = 25000 + Math.floor(Math.random() * 5000);
  base = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, ['web/server.mjs'], {
    cwd: root,
    env: { ...process.env, PORT: String(port), WEB_USER: 'qc', WEB_PASSWORD: ENV_QC_PW, ADMIN_USER: 'admin', ADMIN_PASSWORD: ENV_ADMIN_PW, SECRET_KEY: randomBytes(32).toString('hex') },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stderr.on('data', (d) => { output += d; });
  await new Promise((ok, fail) => {
    server.stdout.on('data', (d) => { if (String(d).includes('Web QC:')) ok(); });
    server.once('exit', () => fail(new Error(`Server exited: ${output}`)));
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
  assert.doesNotMatch(src, /promisify\s*\(\s*scrypt\s*\)/);
  assert.doesNotMatch(src, /export const checkLogin = async/);
});

test('đăng nhập .env: sai mật khẩu và sai tên trả 401', async () => {
  assert.equal((await login('qc', ENV_QC_PW + 'x')).status, 401);
  assert.equal((await login('admin', ENV_ADMIN_PW + 'x')).status, 401);
  assert.equal((await login('khong-ton-tai', ENV_QC_PW)).status, 401);
});

test('WEB_USER trùng ADMIN_USER: mỗi mật khẩu .env vào đúng vai (hồi quy; fail trên checkLogin chỉ lấy bản ghi đầu)', async () => {
  const shared = 'same-' + randomBytes(4).toString('hex');
  const [qcPw, adminPw] = Array.from({ length: 2 }, () => randomBytes(18).toString('hex'));
  let dupRoot, dup;
  try {
    dupRoot = realpathSync(mkdtempSync(join(tmpdir(), 'qc-login-same-name-')));
    for (const d of ['web', 'scripts', 'src/bdd']) cpSync(join(SRC, d), join(dupRoot, d), { recursive: true });
    cpSync(join(SRC, 'package.json'), join(dupRoot, 'package.json'));
    symlinkSync(join(SRC, 'node_modules'), join(dupRoot, 'node_modules'));
    mkdirSync(join(dupRoot, 'runs'), { recursive: true });
    writeFileSync(join(dupRoot, 'runs/projects.json'), JSON.stringify({ projects: [{ id: 'default', name: 'Default', envs: [] }], users: {} }));
    const port = 26000 + Math.floor(Math.random() * 5000);
    const dupBase = `http://127.0.0.1:${port}`;
    let err = '';
    dup = spawn(process.execPath, ['web/server.mjs'], {
      cwd: dupRoot,
      env: { ...process.env, PORT: String(port), WEB_USER: shared, WEB_PASSWORD: qcPw, ADMIN_USER: shared, ADMIN_PASSWORD: adminPw, SECRET_KEY: randomBytes(32).toString('hex') },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    dup.stderr.on('data', (d) => { err += d; });
    await new Promise((ok, fail) => {
      dup.stdout.on('data', (d) => { if (String(d).includes('Web QC:')) ok(); });
      dup.once('exit', () => fail(new Error(`Server exited: ${err}`)));
    });
    const post = async (user, password) => {
      const r = await fetch(dupBase + '/api/login', { method: 'POST', body: JSON.stringify({ user, password }) });
      return { status: r.status, body: await r.json(), cookie: r.headers.get('set-cookie') };
    };
    const qc = await post(shared, qcPw);
    assert.equal(qc.status, 200);
    assert.deepEqual(qc.body, { role: 'qc' });
    const admin = await post(shared, adminPw);
    assert.equal(admin.status, 200);
    assert.deepEqual(admin.body, { role: 'admin' });
    assert.equal((await post(shared, qcPw + 'x')).status, 401);
    const dupGet = async (path, cookie) => { const r = await fetch(dupBase + path, { headers: { cookie } }); return { status: r.status, body: await r.json() }; };
    assert.equal((await dupGet('/api/admin/users', admin.cookie)).status, 200);
    assert.equal((await dupGet('/api/admin/users', qc.cookie)).status, 403);
  } finally {
    if (dup && dup.exitCode === null) { dup.kill(); await new Promise((r) => dup.once('exit', r)); }
    if (dupRoot) rmSync(dupRoot, { recursive: true, force: true });
  }
});

test('#140 tài khoản .env trùng tên tài khoản đã lưu: đăng nhập bằng mật khẩu .env đúng vai trò, mật khẩu đã lưu không vào được', async () => {
  // đúng mật khẩu .env → đúng vai trò, kể cả khi trong runs/projects.json có bản ghi cùng tên khác mật khẩu
  const qc = await login('qc', ENV_QC_PW);
  assert.equal(qc.status, 200);
  assert.deepEqual(qc.body, { role: 'qc' });
  const admin = await login('admin', ENV_ADMIN_PW);
  assert.equal(admin.status, 200);
  assert.deepEqual(admin.body, { role: 'admin' });

  // vai trò dùng thật khi gọi API: admin xem được cấu hình, QC bị từ chối
  assert.equal((await get('/api/admin/users', admin.cookie)).status, 200);
  assert.equal((await get('/api/admin/users', qc.cookie)).status, 403);

  // mật khẩu của bản ghi trùng tên đã lưu bị bỏ qua (#132), không đổi vai trò và không mở thêm quyền
  assert.equal((await login('qc', SAVED_QC_PW)).status, 401);
  assert.equal((await login('admin', SAVED_ADMIN_PW)).status, 401);

  // tài khoản không trùng tên .env vẫn đăng nhập bằng mật khẩu đã lưu với vai trò QC
  const bob = await login('bob', SAVED_USER_PW);
  assert.equal(bob.status, 200);
  assert.deepEqual(bob.body, { role: 'qc' });
});
