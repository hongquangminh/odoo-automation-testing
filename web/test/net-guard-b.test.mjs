// npm run test:web — issue #125 phần B + #140 mục 6: baseUrl AI và webhook cũng bị chặn SSRF và không đi theo redirect
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

process.env.WEB_PASSWORD ??= 'x'; // nạp web/lib/config.mjs được khi chạy riêng file này
const { listModels } = await import('../lib/ai-review.mjs');
const { streamChat } = await import('../lib/ai-chat.mjs');
const { sendNotify } = await import('../lib/schedule.mjs');

const SRC = resolve(import.meta.dirname, '..', '..');
const PORT = 29000 + (process.pid % 1000);
const BASE = `http://127.0.0.1:${PORT}`;
const ADMIN_PW = 'ADMIN_PASSWORD_125B';
const USER_PW = 'USER_PASSWORD_125B';
const BODY_SECRET = 'NOI_DUNG_PHAN_HOI_BI_MAT_125B';

let root, server, mockAi, mockHook;
let mockAiUrl, mockHookUrl;
let aiReqs = [], hookReqs = [], hookConns = 0;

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

/** Mock trả 302 sang một mock khác (URL công khai "bị" chuyển hướng) */
const redirector = (requests) => http.createServer((req, res) => {
  requests.push({ url: req.url });
  res.writeHead(302, { location: `${redirectTargetUrl}${req.url}` });
  res.end();
});
let redirectTargetUrl, redirectTarget, redirectTargetReqs = [];
let hookSource, hookSourceUrl, hookSourceReqs = [];

before(async () => {
  mockAi = http.createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    aiReqs.push({ method: req.method, url: req.url, body });
    if (req.url?.includes('/models')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ data: [{ id: 'mock-model-b' }] }));
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.end('data: [DONE]\n\n');
  });
  await new Promise((ok) => mockAi.listen(0, '127.0.0.1', ok));
  mockAiUrl = `http://127.0.0.1:${mockAi.address().port}`;

  // Webhook thật sẽ chỉ tới đây nếu guard/redirect bị hở: đếm cả kết nối TCP (https gửi TLS vào server http)
  mockHook = http.createServer(async (req, res) => {
    for await (const c of req) { /* đọc hết body */ }
    hookReqs.push({ method: req.method, url: req.url });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{"ok":true}');
  });
  mockHook.on('connection', () => hookConns++);
  await new Promise((ok) => mockHook.listen(0, '127.0.0.1', ok));
  mockHookUrl = `https://127.0.0.1:${mockHook.address().port}`;

  redirectTarget = http.createServer((req, res) => {
    redirectTargetReqs.push({ url: req.url });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{"ok":true}');
  });
  await new Promise((ok) => redirectTarget.listen(0, '127.0.0.1', ok));
  redirectTargetUrl = `http://127.0.0.1:${redirectTarget.address().port}`;

  hookSource = redirector(hookSourceReqs);
  await new Promise((ok) => hookSource.listen(0, '127.0.0.1', ok));
  hookSourceUrl = `http://127.0.0.1:${hookSource.address().port}`;

  root = mkdtempSync(join(tmpdir(), 'qc-net-guard-b-'));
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
      WEB_PASSWORD: 'WEB_PASSWORD_125B', ADMIN_PASSWORD: ADMIN_PW, SECRET_KEY: 'SECRET_KEY_125B_01234567890123456',
      QC_ALLOW_PRIVATE_HOSTS: '', // danh sách cho phép trống: admin dự án không được gọi vào loopback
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
  for (const s of [mockAi, mockHook, redirectTarget, hookSource]) s?.close();
  if (root) rmSync(root, { recursive: true, force: true });
});

test('#140 mục 6: fetch AI gặp 302 không đi theo redirect, lỗi chỉ nêu origin đích', async () => {
  const ai = { provider: 'custom', baseUrl: `${hookSourceUrl}/v1`, model: 'm', apiKey: 'k' };

  redirectTargetReqs = [];
  await assert.rejects(() => listModels(ai), (e) => {
    assert.match(e.message, /chuyển hướng sang nơi khác/);
    assert.match(e.message, /HTTP 302/);
    assert.ok(e.message.includes(redirectTargetUrl), `Lỗi phải nêu origin đích: ${e.message}`);
    return true;
  });
  assert.deepEqual(redirectTargetReqs, [], 'mock đích không được nhận request nào (AI kiểm tra)');

  redirectTargetReqs = [];
  await assert.rejects(() => streamChat(ai, 'SYS', [{ role: 'user', content: 'q' }], () => {}), (e) => {
    assert.match(e.message, /chuyển hướng sang nơi khác/);
    assert.ok(e.message.includes(redirectTargetUrl));
    return true;
  });
  assert.deepEqual(redirectTargetReqs, [], 'mock đích không được nhận request nào (chat AI)');
});

test('#140 mục 6: webhook gặp 302 không đi theo redirect; lỗi HTTP không lộ nội dung phản hồi', async () => {
  redirectTargetReqs = [];
  const [r] = await sendNotify({ webhookUrl: `${hookSourceUrl}/hook` }, 'xin chào');
  assert.equal(r.ok, false);
  assert.match(r.message, /chuyển hướng sang nơi khác/);
  assert.ok(r.message.includes(redirectTargetUrl), `Lỗi phải nêu origin đích: ${r.message}`);
  assert.deepEqual(redirectTargetReqs, [], 'mock đích không được nhận request nào từ webhook');

  const bad = http.createServer((req, res) => { req.resume(); res.writeHead(500).end(BODY_SECRET); });
  await new Promise((ok) => bad.listen(0, '127.0.0.1', ok));
  try {
    const [e] = await sendNotify({ webhookUrl: `http://127.0.0.1:${bad.address().port}/x` }, 'x');
    assert.equal(e.ok, false);
    assert.equal(e.message, 'HTTP 500', 'không được phản chiếu nội dung phản hồi của máy chủ đích');
    assert.ok(!e.message.includes(BODY_SECRET));
  } finally { bad.close(); }
});

test('#125 phần B: admin dự án bị chặn baseUrl AI và webhook nội bộ, mock không nhận request', async (t) => {
  const adminCookie = await login('admin', ADMIN_PW);
  const created = await post('/api/admin/users', { user: 'proj-admin-125b', password: USER_PW, own: true }, { cookie: adminCookie });
  assert.equal(created.status, 200);
  const projCookie = await login('proj-admin-125b', USER_PW);
  const projId = (await view(projCookie)).id;
  assert.ok(projId);

  await t.test('lưu AI custom baseUrl nội bộ -> 400, mock không nhận request, không lưu', async () => {
    aiReqs = [];
    const res = await post('/api/admin/project', { name: 'Dự án của proj-admin-125b', ai: { provider: 'custom', baseUrl: `${mockAiUrl}/v1`, model: 'm', apiKey: 'k' } }, { cookie: projCookie, project: projId });
    assert.equal(res.status, 400);
    assert.match(res.body.errors?.[0] || '', /nội bộ/);
    assert.deepEqual(aiReqs, []);
    assert.notEqual((await view(projCookie, projId)).ai.baseUrl, `${mockAiUrl}/v1`);
  });

  await t.test('liệt kê model với baseUrl nội bộ -> ok:false, không có request nào', async () => {
    aiReqs = [];
    const res = await post('/api/admin/ai-models', { ai: { provider: 'custom', baseUrl: `${mockAiUrl}/v1`, apiKey: 'k' } }, { cookie: projCookie, project: projId });
    assert.equal(res.status, 200);
    assert.equal(res.body.ok, false);
    assert.match(res.body.message, /nội bộ/);
    assert.deepEqual(aiReqs, []);
  });

  await t.test('lưu webhook trên 127.0.0.1 và 169.254.169.254 -> 400, mock không nhận request', async () => {
    hookReqs = [];
    hookConns = 0;
    for (const url of [`${mockHookUrl}/hook`, 'https://169.254.169.254/hook']) {
      const res = await post('/api/admin/notify', { teamsUrl: url }, { cookie: projCookie, project: projId });
      assert.equal(res.status, 400, url);
      assert.match(res.body.errors?.[0] || '', /nội bộ/, url);
    }
    assert.deepEqual(hookReqs, []);
    assert.equal(hookConns, 0);
  });

  // admin hệ thống lưu được URL nội bộ (Odoo/Teams thật có thể ở mạng trong) -> dùng để dựng webhook nội bộ đã lưu sẵn
  const seeded = await post('/api/admin/notify', { teamsUrl: `${mockHookUrl}/hook` }, { cookie: adminCookie, project: projId });
  assert.equal(seeded.status, 200);

  await t.test('gửi thử thông báo với webhook nội bộ đã lưu -> từ chối, mock không nhận kết nối nào', async () => {
    hookReqs = [];
    hookConns = 0;
    const res = await post('/api/admin/notify/test', {}, { cookie: projCookie, project: projId });
    assert.equal(res.status, 200);
    assert.equal(res.body.ok, false);
    assert.match(res.body.message, /nội bộ/);
    assert.deepEqual(res.body.channels, []);
    assert.deepEqual(hookReqs, []);
    assert.equal(hookConns, 0, 'server không được kết nối tới webhook nội bộ');
  });
});

test('#125 phần B: admin hệ thống vẫn dùng được baseUrl AI và webhook nội bộ', async () => {
  const adminCookie = await login('admin', ADMIN_PW);
  const projId = (await post('/api/admin/projects', { name: 'Dự án admin 125b' }, { cookie: adminCookie })).body.id;
  assert.ok(projId);

  aiReqs = [];
  const saved = await post('/api/admin/project', { name: 'Dự án admin 125b', ai: { provider: 'custom', baseUrl: `${mockAiUrl}/v1`, model: 'm', apiKey: 'k' } }, { cookie: adminCookie, project: projId });
  assert.equal(saved.status, 200);
  const models = await post('/api/admin/ai-models', { ai: { provider: 'custom', baseUrl: `${mockAiUrl}/v1`, apiKey: 'k' } }, { cookie: adminCookie, project: projId });
  assert.equal(models.body.ok, true);
  assert.deepEqual(models.body.models, ['mock-model-b']);
  assert.ok(aiReqs.some((r) => r.url === '/v1/models'));

  hookReqs = [];
  hookConns = 0;
  const notify = await post('/api/admin/notify', { teamsUrl: `${mockHookUrl}/hook` }, { cookie: adminCookie, project: projId });
  assert.equal(notify.status, 200);
  assert.equal(notify.body.notify.values.teamsUrl, true);
});
