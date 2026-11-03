// npm run test:web — Kiểm tra credential AI và Odoo không bị rò rỉ sang endpoint/origin mới
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const SRC = resolve(import.meta.dirname, '..', '..');
const PORT = 19100 + (process.pid % 500);
const BASE = `http://127.0.0.1:${PORT}`;
const SYSTEM_AI_KEY = 'sys-fake-ai-key-107';

let root, server;
let mockSysAi, mockAi1, mockAi2, mockOdoo1, mockOdoo2;
let mockSysAiUrl, mockAi1Url, mockAi2Url, mockOdoo1Url, mockOdoo2Url;
const sysAiReqs = [], ai1Reqs = [], ai2Reqs = [], odoo1Reqs = [], odoo2Reqs = [];

function createMockAi(requests) {
  return http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    requests.push({ method: req.method, url: req.url, authorization: req.headers.authorization, body: body ? JSON.parse(body) : null });
    if (req.url?.includes('/models')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ data: [{ id: 'mock-model-1' }] }));
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write('data: {"choices":[{"delta":{"content":"{\\"summary\\":\\"ok\\",\\"issues\\":[],\\"suggestion\\":\\"\\"}"}}]}\n\n');
    res.end('data: [DONE]\n\n');
  });
}

function createMockOdoo(requests) {
  return http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    requests.push({ method: req.method, url: req.url, headers: req.headers, params: body ? JSON.parse(body)?.params : null });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ jsonrpc: '2.0', result: { uid: 1, name: 'Admin', server_version_info: [19] } }));
  });
}

const post = (p, body, { cookie, project } = {}) =>
  fetch(`${BASE}${p}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...(project ? { 'x-project': project } : {}) },
    body: JSON.stringify(body),
  }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));

const callAi = (cookie, project) =>
  fetch(`${BASE}/api/ai`, {
    method: 'POST',
    headers: { cookie, 'x-project': project, 'content-type': 'text/plain' },
    body: '# language: vi\nTính năng: T\n\n  Kịch bản: K\n    Biết mở menu "Sales"\n',
  });

before(async () => {
  mockSysAi = createMockAi(sysAiReqs);
  mockAi1 = createMockAi(ai1Reqs);
  mockAi2 = createMockAi(ai2Reqs);
  mockOdoo1 = createMockOdoo(odoo1Reqs);
  mockOdoo2 = createMockOdoo(odoo2Reqs);

  for (const [srv, setter] of [
    [mockSysAi, (u) => (mockSysAiUrl = u)],
    [mockAi1, (u) => (mockAi1Url = u)],
    [mockAi2, (u) => (mockAi2Url = u)],
    [mockOdoo1, (u) => (mockOdoo1Url = u)],
    [mockOdoo2, (u) => (mockOdoo2Url = u)],
  ]) {
    await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
    setter(`http://127.0.0.1:${srv.address().port}`);
  }

  root = mkdtempSync(join(tmpdir(), 'qc-cred-'));
  for (const d of ['web', 'scripts', 'src/bdd', 'templates', 'docs/qc']) cpSync(join(SRC, d), join(root, d), { recursive: true });
  cpSync(join(SRC, 'package.json'), join(root, 'package.json'));
  symlinkSync(join(SRC, 'node_modules'), join(root, 'node_modules'));

  mkdirSync(join(root, 'features/default/ban-hang'), { recursive: true });
  writeFileSync(join(root, 'features/default/ban-hang/a.feature'), '# language: vi\nTính năng: Bán hàng\n\n  Kịch bản: Test\n    Biết mở menu "Sales"\n');

  server = spawn('node', ['web/server.mjs'], {
    cwd: root,
    env: {
      ...process.env,
      ODOO_URL: '', ODOO19E_URL: '',
      AI_PROVIDER: 'custom', AI_BASE_URL: mockSysAiUrl, AI_API_KEY: SYSTEM_AI_KEY, AI_MODEL: 'mock-sys-model',
      PORT, QC_RUN_CMD: 'sleep 1', WEB_PASSWORD: 'webpassword123', ADMIN_PASSWORD: 'adminpassword123',
      SECRET_KEY: 'secretkey1234567890123456789012345',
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
  for (const s of [mockSysAi, mockAi1, mockAi2, mockOdoo1, mockOdoo2]) s?.close();
  if (root) rmSync(root, { recursive: true, force: true });
});

test('issue #107: bảo vệ credential AI và Odoo khi đổi cấu hình/origin', async (t) => {
  const loginRes = await fetch(`${BASE}/api/login`, { method: 'POST', body: JSON.stringify({ user: 'admin', password: 'adminpassword123' }) });
  const adminCookie = loginRes.headers.get('set-cookie').split(';')[0];

  const createUser = await post('/api/admin/users', { user: 'proj-admin-1', password: 'password123', own: true }, { cookie: adminCookie });
  assert.equal(createUser.status, 200);

  const projLogin = await fetch(`${BASE}/api/login`, { method: 'POST', body: JSON.stringify({ user: 'proj-admin-1', password: 'password123' }) });
  const projCookie = projLogin.headers.get('set-cookie').split(';')[0];
  const viewRes = await fetch(`${BASE}/api/admin/project`, { headers: { cookie: projCookie } });
  const projId = (await viewRes.json()).id;
  assert.ok(projId, 'Phải có project riêng');

  await t.test('(a) admin dự án own:true -> ai-models provider custom, key trống -> mock KHÔNG nhận khoá hệ thống', async () => {
    ai1Reqs.length = 0;
    const res = await post('/api/admin/ai-models', { ai: { provider: 'custom', baseUrl: mockAi1Url, apiKey: '' } }, { cookie: projCookie, project: projId });
    assert.equal(res.status, 200);
    assert.equal(res.body.ok, true);
    assert.equal(ai1Reqs.length, 1);
    assert.ok(!ai1Reqs[0].authorization || !ai1Reqs[0].authorization.includes(SYSTEM_AI_KEY));
  });

  await t.test('(b) lưu custom + baseUrl + key trống rồi gọi AI -> mock không nhận khoá hệ thống', async () => {
    const saveRes = await post('/api/admin/project', { name: 'Dự án của proj-admin-1', ai: { provider: 'custom', baseUrl: mockAi1Url, model: 'm1', apiKey: '' } }, { cookie: projCookie, project: projId });
    assert.equal(saveRes.status, 200);

    ai1Reqs.length = 0;
    const aiRes = await callAi(projCookie, projId);
    await aiRes.text();
    assert.equal(aiRes.status, 200);
    assert.ok(ai1Reqs.length >= 1);
    assert.ok(ai1Reqs.every((r) => !r.authorization || !r.authorization.includes(SYSTEM_AI_KEY)));
  });

  await t.test('(c) đổi baseUrl, key trống -> khoá đã lưu không tới mock mới (thử và lưu)', async () => {
    const SAVED_KEY = 'project-saved-secret-key-107';
    await post('/api/admin/project', { name: 'Dự án của proj-admin-1', ai: { provider: 'custom', baseUrl: mockAi1Url, model: 'm1', apiKey: SAVED_KEY } }, { cookie: projCookie, project: projId });

    ai2Reqs.length = 0;
    const testAi2 = await post('/api/admin/ai-models', { ai: { provider: 'custom', baseUrl: mockAi2Url, apiKey: '' } }, { cookie: projCookie, project: projId });
    assert.equal(testAi2.status, 200);
    assert.equal(ai2Reqs.length, 1);
    assert.ok(!ai2Reqs[0].authorization || !ai2Reqs[0].authorization.includes(SAVED_KEY));

    const saveAi2 = await post('/api/admin/project', { name: 'Dự án của proj-admin-1', ai: { provider: 'custom', baseUrl: mockAi2Url, model: 'm1', apiKey: '' } }, { cookie: projCookie, project: projId });
    assert.equal(saveAi2.status, 200);

    ai2Reqs.length = 0;
    await (await callAi(projCookie, projId)).text();
    assert.ok(ai2Reqs.length >= 1);
    assert.ok(ai2Reqs.every((r) => !r.authorization || !r.authorization.includes(SAVED_KEY)));
  });

  await t.test('(d) endpoint riêng + khoá riêng vẫn nhận đúng khoá riêng', async () => {
    const MY_KEY = 'my-custom-key-999';
    ai2Reqs.length = 0;
    const res = await post('/api/admin/ai-models', { ai: { provider: 'custom', baseUrl: mockAi2Url, apiKey: MY_KEY } }, { cookie: projCookie, project: projId });
    assert.equal(res.status, 200);
    assert.equal(ai2Reqs.length, 1);
    assert.equal(ai2Reqs[0].authorization, `Bearer ${MY_KEY}`);
  });

  await t.test('(e) env/test và lưu env: khác origin + trống -> 400; cùng origin -> dùng mật khẩu đã lưu', async () => {
    const ODOO_PW = 'odoo-password-secret-107', ROLE_PW = 'role-password-secret-107';
    const createEnv = await post('/api/admin/env', { name: 'Môi trường 1', url: mockOdoo1Url, user: 'admin', password: ODOO_PW, roles: [{ name: 'Kế toán', user: 'ketoan', password: ROLE_PW }] }, { cookie: projCookie, project: projId });
    assert.equal(createEnv.status, 200);
    const envId = createEnv.body.envs.find((e) => e.name === 'Môi trường 1')?.id;
    assert.ok(envId);

    // Bảng ca kiểm tra khác origin khi mật khẩu trống
    const invalidCases = [
      ['test env khác origin', '/api/admin/env/test', { id: envId, url: mockOdoo2Url, user: 'admin', password: '' }],
      ['lưu env khác origin', '/api/admin/env', { id: envId, name: 'Môi trường 1', url: mockOdoo2Url, user: 'admin', password: '' }],
      ['lưu env khác origin với role trống', '/api/admin/env', { id: envId, name: 'Môi trường 1', url: mockOdoo2Url, user: 'admin', password: 'new', roles: [{ name: 'Kế toán', user: 'ketoan', password: '' }] }],
    ];
    for (const [, endpoint, body] of invalidCases) {
      odoo2Reqs.length = 0;
      const res = await post(endpoint, body, { cookie: projCookie, project: projId });
      assert.equal(res.status, 400);
      assert.equal(odoo2Reqs.length, 0);
    }

    // Cùng origin để trống mật khẩu -> giữ mật khẩu đã lưu
    odoo1Reqs.length = 0;
    const testSame = await post('/api/admin/env/test', { id: envId, url: `${mockOdoo1Url}/sub`, user: 'admin', password: '' }, { cookie: projCookie, project: projId });
    assert.equal(testSame.status, 200);
    assert.ok(odoo1Reqs.some((r) => r.params?.password === ODOO_PW));

    const saveSame = await post('/api/admin/env', { id: envId, name: 'Môi trường 1', url: `${mockOdoo1Url}/sub`, user: 'admin', password: '' }, { cookie: projCookie, project: projId });
    assert.equal(saveSame.status, 200);
    assert.equal(saveSame.body.envs.find((e) => e.id === envId)?.hasPassword, true);
  });

  await t.test('(f) dự án không cấu hình AI -> dùng AI hệ thống', async () => {
    sysAiReqs.length = 0;
    const aiRes = await callAi(adminCookie, 'default');
    await aiRes.text();
    assert.equal(aiRes.status, 200);
    assert.ok(sysAiReqs.length >= 1);
    assert.equal(sysAiReqs[0].authorization, `Bearer ${SYSTEM_AI_KEY}`);

    sysAiReqs.length = 0;
    const mRes = await post('/api/admin/ai-models', { ai: {} }, { cookie: adminCookie, project: 'default' });
    assert.equal(mRes.status, 200);
    assert.equal(mRes.body.ok, true);
    assert.equal(sysAiReqs.length, 1);
    assert.equal(sysAiReqs[0].authorization, `Bearer ${SYSTEM_AI_KEY}`);
  });

  await t.test('(g) regression (i): dự án openai + baseUrl + key, lưu bỏ provider -> key bị xoá', async () => {
    const KEY_REG1 = 'secret-key-reg1';
    const s1 = await post('/api/admin/project', { name: 'P1', ai: { provider: 'openai', baseUrl: mockAi2Url, model: 'm1', apiKey: KEY_REG1 } }, { cookie: projCookie, project: projId });
    assert.equal(s1.status, 200);
    assert.equal(s1.body.ai?.hasKey, true);

    const s2 = await post('/api/admin/project', { name: 'P1', ai: { baseUrl: mockAi2Url, apiKey: '' } }, { cookie: projCookie, project: projId });
    assert.equal(s2.status, 200);
    assert.equal(s2.body.ai?.hasKey, false, 'Key phải bị xoá khi lưu bỏ provider');

    ai2Reqs.length = 0;
    await post('/api/admin/ai-models', { ai: { baseUrl: mockAi2Url, apiKey: '' } }, { cookie: projCookie, project: projId });
    assert.ok(!ai2Reqs[0]?.authorization?.includes(KEY_REG1));
  });

  await t.test('(h) regression (ii): custom + baseUrl + key, lưu bỏ baseUrl -> key bị xoá, không gửi tới URL mặc định', async () => {
    const KEY_REG2 = 'secret-key-reg2';
    const s1 = await post('/api/admin/project', { name: 'P2', ai: { provider: 'custom', baseUrl: mockAi1Url, model: 'm1', apiKey: KEY_REG2 } }, { cookie: projCookie, project: projId });
    assert.equal(s1.status, 200);
    assert.equal(s1.body.ai?.hasKey, true);

    // Lưu bỏ trường baseUrl (không gửi baseUrl trong ai)
    const s2 = await post('/api/admin/project', { name: 'P2', ai: { provider: 'custom', apiKey: '' } }, { cookie: projCookie, project: projId });
    assert.equal(s2.status, 200);
    assert.equal(s2.body.ai?.hasKey, false, 'Key phải bị xoá khi lưu bỏ baseUrl');

    sysAiReqs.length = 0;
    ai1Reqs.length = 0;
    await (await callAi(projCookie, projId)).text();
    assert.ok(sysAiReqs.every((r) => !r.authorization || !r.authorization.includes(KEY_REG2)));
    assert.ok(ai1Reqs.every((r) => !r.authorization || !r.authorization.includes(KEY_REG2)));
  });
});
