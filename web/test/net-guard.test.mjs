// npm run test:web — issue #125: admin dự án không được khiến server gọi tới địa chỉ nội bộ (SSRF)
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { assertPublicUrl } from '../lib/net-guard.mjs';

const SRC = resolve(import.meta.dirname, '..', '..');
const PORT = 27000 + (process.pid % 1000);
const BASE = `http://127.0.0.1:${PORT}`;
const ADMIN_PW = 'ADMIN_PASSWORD_125';
const USER_PW = 'USER_PASSWORD_125';
const ODOO_PW = 'ODOO_PASSWORD_125';

let root, server, mockOdoo, mockUrl;
let mockReqs = [];

const post = (p, body, { cookie, project } = {}) =>
  fetch(`${BASE}${p}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...(project ? { 'x-project': project } : {}) },
    body: JSON.stringify(body),
  }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));

const login = async (user, password) => {
  const r = await fetch(`${BASE}/api/login`, { method: 'POST', body: JSON.stringify({ user, password }) });
  assert.equal(r.status, 200, `đăng nhập ${user}`);
  return r.headers.get('set-cookie').split(';')[0];
};

const view = async (cookie, project) =>
  (await fetch(`${BASE}/api/admin/project`, { headers: { cookie, ...(project ? { 'x-project': project } : {}) } })).json();

before(async () => {
  mockOdoo = http.createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    mockReqs.push({ method: req.method, url: req.url, params: body ? JSON.parse(body)?.params : null });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ jsonrpc: '2.0', result: { uid: 1, name: 'Admin', server_version_info: [19] } }));
  });
  await new Promise((ok) => mockOdoo.listen(0, '127.0.0.1', ok));
  mockUrl = `http://127.0.0.1:${mockOdoo.address().port}`;

  root = mkdtempSync(join(tmpdir(), 'qc-net-guard-'));
  for (const d of ['web', 'scripts', 'src/bdd', 'templates', 'docs/qc']) cpSync(join(SRC, d), join(root, d), { recursive: true });
  cpSync(join(SRC, 'package.json'), join(root, 'package.json'));
  symlinkSync(join(SRC, 'node_modules'), join(root, 'node_modules'));
  mkdirSync(join(root, 'features/default'), { recursive: true });
  writeFileSync(join(root, 'features/default/a.feature'), '# language: vi\nTính năng: Bán hàng\n\n  Kịch bản: Test\n    Biết mở menu "Sales"\n');

  server = spawn(process.execPath, ['web/server.mjs'], {
    cwd: root,
    env: {
      ...process.env,
      ODOO_URL: '', ODOO19E_URL: '',
      PORT: String(PORT), QC_RUN_CMD: 'sleep 1',
      WEB_PASSWORD: 'WEB_PASSWORD_125', ADMIN_PASSWORD: ADMIN_PW, SECRET_KEY: 'SECRET_KEY_125_0123456789012345678',
      QC_ALLOW_PRIVATE_HOSTS: '', // test này kiểm tra đúng lúc danh sách cho phép trống
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  await new Promise((ok, fail) => {
    server.stdout.on('data', (d) => /Web QC/.test(d) && ok());
    server.on('exit', () => fail(new Error('server thoát sớm')));
  });
});

after(async () => {
  server?.kill();
  mockOdoo?.close();
  if (root) rmSync(root, { recursive: true, force: true });
});

test('assertPublicUrl: từ chối địa chỉ nội bộ và scheme lạ', async () => {
  const blocked = [
    'http://127.0.0.1:9',
    'http://169.254.169.254',
    'http://[::1]',
    'http://10.0.0.1',
    'http://172.16.0.1',
    'http://192.168.1.1',
    'http://100.64.0.1',
    'http://0.0.0.0',
    'http://224.0.0.1',
    'http://[::]',
    'http://[fc00::1]',
    'http://[fe80::1]',
    'http://[::ffff:127.0.0.1]',
  ];
  for (const u of blocked) await assert.rejects(() => assertPublicUrl(u), /nội bộ/, u);

  await assert.rejects(() => assertPublicUrl('ftp://example.com'), /http hoặc https/);
  await assert.rejects(() => assertPublicUrl('không phải url'), /không hợp lệ/i);
});

test('assertPublicUrl: cho IP công khai (không cần mạng)', async () => {
  assert.equal((await assertPublicUrl('https://8.8.8.8')).hostname, '8.8.8.8');
});

test('assertPublicUrl: DNS trả IPv4-mapped IPv6 dạng chấm vẫn bị chặn', async () => {
  // DNS thật có thể trả đuôi IPv4 dạng chấm; URL literal thì new URL đã chuẩn hoá thành ::ffff:7f00:1
  for (const address of ['::ffff:127.0.0.1', '::ffff:169.254.169.254', '::ffff:10.0.0.1']) {
    const resolve = async () => [{ address, family: 6 }];
    await assert.rejects(() => assertPublicUrl('http://mapped-private.invalid', resolve), /nội bộ/, address);
  }
  const publicResolve = async () => [{ address: '::ffff:8.8.8.8', family: 6 }];
  assert.equal((await assertPublicUrl('http://mapped-public.invalid', publicResolve)).hostname, 'mapped-public.invalid');
});

test('assertPublicUrl: QC_ALLOW_PRIVATE_HOSTS bỏ qua kiểm tra, không phân biệt hoa thường', async () => {
  const old = process.env.QC_ALLOW_PRIVATE_HOSTS;
  process.env.QC_ALLOW_PRIVATE_HOSTS = '127.0.0.1, LocalHost';
  try {
    assert.equal((await assertPublicUrl('http://127.0.0.1:9')).hostname, '127.0.0.1');
    assert.equal((await assertPublicUrl('http://localhost:9')).hostname, 'localhost');
    await assert.rejects(() => assertPublicUrl('http://10.0.0.1'), /nội bộ/); // vẫn chặn tên không có trong danh sách
  } finally {
    if (old === undefined) delete process.env.QC_ALLOW_PRIVATE_HOSTS;
    else process.env.QC_ALLOW_PRIVATE_HOSTS = old;
  }
});

test('issue #125: admin dự án bị chặn SSRF, admin hệ thống vẫn dùng được', async (t) => {
  const adminCookie = await login('admin', ADMIN_PW);
  const created = await post('/api/admin/users', { user: 'proj-admin-125', password: USER_PW, own: true }, { cookie: adminCookie });
  assert.equal(created.status, 200);
  const projCookie = await login('proj-admin-125', USER_PW);
  const projId = (await view(projCookie)).id;
  assert.ok(projId);

  await t.test('env/test: admin dự án -> từ chối, mock không nhận request nào', async () => {
    mockReqs = [];
    const res = await post('/api/admin/env/test', { url: mockUrl, user: 'admin', password: ODOO_PW, db: 'db' }, { cookie: projCookie, project: projId });
    assert.equal(res.status, 200);
    assert.equal(res.body.ok, false);
    assert.match(res.body.message, /nội bộ/);
    assert.equal(mockReqs.length, 0);
  });

  await t.test('lưu env: admin dự án -> 400, mock không nhận request nào, env không được lưu', async () => {
    mockReqs = [];
    const res = await post('/api/admin/env', { name: 'Nội bộ', url: mockUrl, user: 'admin', password: ODOO_PW }, { cookie: projCookie, project: projId });
    assert.equal(res.status, 400);
    assert.match(res.body.errors?.[0] || '', /nội bộ/);
    assert.equal(mockReqs.length, 0);
    assert.ok(!(await view(projCookie)).envs.some((e) => e.name === 'Nội bộ'));
  });

  await t.test('lưu env cùng origin với môi trường có sẵn: admin dự án vẫn bị kiểm tra', async () => {
    const seed = await post('/api/admin/env', { name: 'Nội bộ seed', url: mockUrl, user: 'admin', password: ODOO_PW }, { cookie: adminCookie, project: projId });
    assert.equal(seed.status, 200);
    const envId = seed.body.envs.find((e) => e.name === 'Nội bộ seed')?.id;
    assert.ok(envId);

    mockReqs = [];
    const res = await post('/api/admin/env', { id: envId, name: 'Nội bộ seed', url: `${mockUrl}/duong-dan-khac`, user: 'admin', password: '' }, { cookie: projCookie, project: projId });
    assert.equal(res.status, 400);
    assert.match(res.body.errors?.[0] || '', /nội bộ/);
    assert.equal(mockReqs.length, 0);
    assert.equal((await view(projCookie, projId)).envs.find((e) => e.id === envId)?.url, mockUrl); // URL cũ còn nguyên
  });

  await t.test('admin hệ thống: vẫn thử kết nối và lưu được địa chỉ nội bộ', async () => {
    mockReqs = [];
    const test = await post('/api/admin/env/test', { url: mockUrl, user: 'admin', password: ODOO_PW, db: 'db' }, { cookie: adminCookie, project: 'default' });
    assert.equal(test.status, 200);
    assert.equal(test.body.ok, true);
    assert.ok(mockReqs.some((r) => r.url?.includes('/web/session/authenticate')));

    const saved = await post('/api/admin/env', { name: 'Nội bộ', url: mockUrl, user: 'admin', password: ODOO_PW }, { cookie: adminCookie, project: 'default' });
    assert.equal(saved.status, 200);
    assert.ok(saved.body.envs.some((e) => e.name === 'Nội bộ'));
  });
});
