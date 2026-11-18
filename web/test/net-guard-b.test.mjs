// npm run test:web — issue #125 phần B + #140 mục 6: baseUrl AI và webhook cũng bị chặn SSRF và không đi theo redirect
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

process.env.WEB_PASSWORD ??= 'x'; // nạp web/lib/config.mjs được khi chạy riêng file này
const { assertPublicUrl } = await import('../lib/net-guard.mjs');
const { listModels } = await import('../lib/ai-review.mjs');
const { streamChat } = await import('../lib/ai-chat.mjs');
const { sendNotify } = await import('../lib/schedule.mjs');

const SRC = resolve(import.meta.dirname, '..', '..');
const PORT = 29000 + (process.pid % 1000);
const BASE = `http://127.0.0.1:${PORT}`;
const ADMIN_PW = 'ADMIN_PASSWORD_125B';
const USER_PW = 'USER_PASSWORD_125B';
const BODY_SECRET = 'NOI_DUNG_PHAN_HOI_BI_MAT_125B';
const QUERY_SECRET = 'QUERY_SECRET_125B';
const PROMPT_SECRET = 'PROMPT_SECRET_125B';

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

/** Mock trả 302 sang một mock khác (URL công khai "bị" chuyển hướng); đích chứa path/query/body mồi để kiểm lỗi không lộ */
const redirectTo = (req) => `${redirectTargetUrl}/bi-mat/duong-dan?bi-mat=${QUERY_SECRET}#frag`;
const redirector = (requests) => http.createServer((req, res) => {
  requests.push({ url: req.url });
  // body phản hồi cũng chứa dữ liệu mồi: lỗi không được phản chiếu nó
  res.writeHead(302, { location: redirectTo(req) });
  res.end(BODY_SECRET);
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
      // ngoại lệ host chỉ dành cho Odoo: AI/webhook vẫn phải bị chặn dù host nằm trong danh sách
      QC_ALLOW_PRIVATE_HOSTS: '127.0.0.1',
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

test('assertPublicUrl: allowHostExceptions:false bỏ qua QC_ALLOW_PRIVATE_HOSTS (chỉ Odoo được dùng ngoại lệ)', async () => {
  const old = process.env.QC_ALLOW_PRIVATE_HOSTS;
  process.env.QC_ALLOW_PRIVATE_HOSTS = '127.0.0.1';
  try {
    assert.equal((await assertPublicUrl('http://127.0.0.1:9')).hostname, '127.0.0.1', 'Odoo vẫn dùng ngoại lệ');
    await assert.rejects(() => assertPublicUrl('http://127.0.0.1:9', { allowHostExceptions: false }), /nội bộ/);
  } finally {
    if (old === undefined) delete process.env.QC_ALLOW_PRIVATE_HOSTS;
    else process.env.QC_ALLOW_PRIVATE_HOSTS = old;
  }
});

test('#140 mục 6: fetch AI gặp 302 không đi theo redirect, lỗi chỉ nêu origin (không path/query/body)', async () => {
  const ai = { provider: 'custom', baseUrl: `${hookSourceUrl}/v1`, model: 'm', apiKey: 'k' };

  redirectTargetReqs = [];
  await assert.rejects(() => listModels(ai), (e) => {
    assert.match(e.message, /chuyển hướng sang nơi khác/);
    assert.match(e.message, /HTTP 302/);
    assert.ok(e.message.includes(redirectTargetUrl), `Lỗi phải nêu origin đích: ${e.message}`);
    for (const leak of ['/bi-mat', QUERY_SECRET, '/v1', '/models', '#frag', BODY_SECRET]) assert.ok(!e.message.includes(leak), `Lỗi không được lộ "${leak}": ${e.message}`);
    return true;
  });
  assert.deepEqual(redirectTargetReqs, [], 'mock đích không được nhận request nào (AI kiểm tra)');

  redirectTargetReqs = [];
  await assert.rejects(() => streamChat(ai, 'SYS', [{ role: 'user', content: PROMPT_SECRET }], () => {}), (e) => {
    assert.match(e.message, /chuyển hướng sang nơi khác/);
    assert.ok(e.message.includes(redirectTargetUrl));
    for (const leak of ['/bi-mat', QUERY_SECRET, PROMPT_SECRET, '/v1', '/chat/completions', BODY_SECRET]) assert.ok(!e.message.includes(leak), `Lỗi không được lộ "${leak}": ${e.message}`);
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
  for (const leak of ['/bi-mat', QUERY_SECRET, '/hook', BODY_SECRET]) assert.ok(!r.message.includes(leak), `Lỗi không được lộ "${leak}": ${r.message}`);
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

test('#140 mục 6: webhook lỗi HTTP báo ngay, không đợi đọc body dài/chậm', async () => {
  // 500 + header rồi viết dở body và không bao giờ kết thúc: bản cũ đợi đọc body tới khi timeout
  const slow = http.createServer((req, res) => { req.resume(); res.writeHead(500, { 'content-type': 'text/plain' }); res.write('dang gui'); });
  await new Promise((ok) => slow.listen(0, '127.0.0.1', ok));
  try {
    const t0 = Date.now();
    const [e] = await sendNotify({ webhookUrl: `http://127.0.0.1:${slow.address().port}/x` }, 'x');
    assert.equal(e.ok, false);
    assert.equal(e.message, 'HTTP 500');
    assert.ok(Date.now() - t0 < 3000, `phải báo lỗi ngay, không chờ body (${Date.now() - t0}ms)`);
  } finally { slow.closeAllConnections?.(); slow.close(); }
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

  await t.test('provider có khoảng trắng được chuẩn hoá thành custom -> vẫn bị chặn như lúc chạy', async () => {
    aiReqs = [];
    const res = await post('/api/admin/project', { name: 'Dự án của proj-admin-125b', ai: { provider: '  custom  ', baseUrl: `${mockAiUrl}/v1`, model: 'm', apiKey: 'k' } }, { cookie: projCookie, project: projId });
    assert.equal(res.status, 400);
    assert.match(res.body.errors?.[0] || '', /nội bộ/);
    assert.deepEqual(aiReqs, []);
  });

  await t.test('provider ngoài danh sách -> 400 khi lưu, {ok:false} khi liệt kê model, không gọi mạng', async () => {
    aiReqs = [];
    const save = await post('/api/admin/project', { name: 'Dự án của proj-admin-125b', ai: { provider: 'openai-compatible', baseUrl: `${mockAiUrl}/v1`, model: 'm', apiKey: 'k' } }, { cookie: projCookie, project: projId });
    assert.equal(save.status, 400);
    assert.match(save.body.errors?.[0] || '', /không hợp lệ/);
    const models = await post('/api/admin/ai-models', { ai: { provider: 'openai-compatible', baseUrl: `${mockAiUrl}/v1`, apiKey: 'k' } }, { cookie: projCookie, project: projId });
    assert.equal(models.status, 200);
    assert.equal(models.body.ok, false);
    assert.match(models.body.message, /không hợp lệ/);
    assert.deepEqual(aiReqs, []);
  });

  await t.test('liệt kê model với baseUrl nội bộ -> ok:false, không có request nào', async () => {
    aiReqs = [];
    const res = await post('/api/admin/ai-models', { ai: { provider: 'custom', baseUrl: `${mockAiUrl}/v1`, apiKey: 'k' } }, { cookie: projCookie, project: projId });
    assert.equal(res.status, 200);
    assert.equal(res.body.ok, false);
    assert.match(res.body.message, /nội bộ/);
    assert.deepEqual(aiReqs, []);
  });

  await t.test('baseUrl sai kiểu (số, mảng, object) -> 400, không phải lỗi máy chủ', async () => {
    for (const baseUrl of [123, [mockAiUrl], { url: mockAiUrl }]) {
      const res = await post('/api/admin/project', { name: 'Dự án của proj-admin-125b', ai: { provider: 'custom', baseUrl, model: 'm', apiKey: 'k' } }, { cookie: projCookie, project: projId });
      assert.equal(res.status, 400, JSON.stringify(baseUrl));
      assert.match(res.body.errors?.[0] || '', /không hợp lệ/i);
    }
    // body.ai = null: store truy cập thuộc tính trực tiếp nên route phải chặn, không để 500
    const nullAi = await post('/api/admin/project', { name: 'Dự án của proj-admin-125b', ai: null }, { cookie: projCookie, project: projId });
    assert.equal(nullAi.status, 400);
    assert.match(nullAi.body.errors?.[0] || '', /không hợp lệ/i);
    for (const ai of [{ provider: 'custom', baseUrl: 123, apiKey: 'k' }, { provider: 'custom', baseUrl: `${mockAiUrl}/v1`, apiKey: 123 }, { provider: ['custom'], baseUrl: `${mockAiUrl}/v1` }]) {
      const models = await post('/api/admin/ai-models', { ai }, { cookie: projCookie, project: projId });
      assert.equal(models.status, 200, JSON.stringify(ai));
      assert.equal(models.body.ok, false);
      assert.match(models.body.message, /không hợp lệ/i);
    }
    assert.deepEqual(aiReqs, [], 'không có request nào tới mock');
  });

  await t.test('lưu webhook (teams + webhook khác) trên 127.0.0.1 và 169.254.169.254 -> 400, mock không nhận request', async () => {
    hookReqs = [];
    hookConns = 0;
    for (const [key, url] of [['teamsUrl', `${mockHookUrl}/hook`], ['webhookUrl', `${mockHookUrl}/hook`], ['webhookUrl', 'https://169.254.169.254/hook']]) {
      const res = await post('/api/admin/notify', { [key]: url }, { cookie: projCookie, project: projId });
      assert.equal(res.status, 400, `${key} ${url}`);
      assert.match(res.body.errors?.[0] || '', /nội bộ/, `${key} ${url}`);
    }
    assert.deepEqual(hookReqs, []);
    assert.equal(hookConns, 0);
  });

  await t.test('webhook sai kiểu -> 400, không phải lỗi máy chủ', async () => {
    for (const value of [123, [mockHookUrl], { url: mockHookUrl }]) {
      const res = await post('/api/admin/notify', { teamsUrl: value }, { cookie: projCookie, project: projId });
      assert.equal(res.status, 400, JSON.stringify(value));
      assert.match(res.body.errors?.[0] || '', /không hợp lệ/i);
    }
  });

  await t.test('Odoo vẫn dùng ngoại lệ QC_ALLOW_PRIVATE_HOSTS, AI/webhook thì không', async () => {
    // cùng host 127.0.0.1: lưu môi trường Odoo được phép, còn AI/webhook thì không
    aiReqs = [];
    const env = await post('/api/admin/env', { name: 'Odoo nội bộ', url: mockAiUrl, user: 'qc', password: 'x' }, { cookie: projCookie, project: projId });
    assert.equal(env.status, 200, 'Odoo là đường duy nhất được dùng ngoại lệ host');
    const ai = await post('/api/admin/project', { name: 'Dự án của proj-admin-125b', ai: { provider: 'custom', baseUrl: `${mockAiUrl}/v1`, model: 'm', apiKey: 'k' } }, { cookie: projCookie, project: projId });
    assert.equal(ai.status, 400);
    assert.match(ai.body.errors?.[0] || '', /nội bộ/);
    assert.deepEqual(aiReqs, []);
  });

  // admin hệ thống lưu được URL nội bộ (Teams thật có thể ở mạng trong) -> dựng webhook nội bộ đã lưu sẵn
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

  await t.test('gửi thử với webhookUrl nội bộ đã lưu (dự án riêng chỉ có webhookUrl) -> từ chối, không kết nối', async () => {
    // dự án riêng của admin dự án, chỉ có webhookUrl: không có teamsUrl đứng trước che mất lỗi,
    // nên test đỏ nếu đường gửi thử bỏ kiểm riêng webhookUrl
    const onlyProject = (await post('/api/admin/projects', { name: 'Chỉ webhook' }, { cookie: projCookie })).body.id;
    const seededHook = await post('/api/admin/notify', { webhookUrl: `${mockHookUrl}/hook` }, { cookie: adminCookie, project: onlyProject });
    assert.equal(seededHook.status, 200);
    assert.equal(seededHook.body.notify.values.teamsUrl, false, 'dự án này không có teamsUrl');
    hookReqs = [];
    hookConns = 0;
    const res = await post('/api/admin/notify/test', {}, { cookie: projCookie, project: onlyProject });
    assert.equal(res.body.ok, false);
    assert.match(res.body.message, /nội bộ/);
    assert.deepEqual(res.body.channels, []);
    assert.deepEqual(hookReqs, []);
    assert.equal(hookConns, 0);
  });
});

test('#125 phần B: admin hệ thống vẫn dùng được baseUrl AI và webhook nội bộ', async () => {
  const adminCookie = await login('admin', ADMIN_PW);
  const projId = (await post('/api/admin/projects', { name: 'Dự án admin 125b' }, { cookie: adminCookie })).body.id;
  assert.ok(projId);

  aiReqs = [];
  const saved = await post('/api/admin/project', { name: 'Dự án admin 125b', ai: { provider: ' custom ', baseUrl: `${mockAiUrl}/v1`, model: 'm', apiKey: 'k' } }, { cookie: adminCookie, project: projId });
  assert.equal(saved.status, 200, 'admin hệ thống vẫn dùng được, provider được chuẩn hoá');
  assert.equal(saved.body.ai.provider, 'custom');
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
