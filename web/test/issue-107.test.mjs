// npm run test:web — Kiểm tra issue #107: ngăn rò rỉ credential đã lưu tới endpoint/URL mới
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
let mockAi1, mockAi2, mockOdoo1, mockOdoo2;
let mockAi1Url, mockAi2Url, mockOdoo1Url, mockOdoo2Url;

// Helper tạo mock server HTTP
function createMockAi(requests) {
  return http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    requests.push({
      method: req.method,
      url: req.url,
      authorization: req.headers.authorization,
      body: body ? JSON.parse(body) : null,
    });
    if (req.url?.includes('/models')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ data: [{ id: 'mock-model-1' }] }));
    }
    // Chat completion
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write('data: {"choices":[{"delta":{"content":"{\\"summary\\":\\"ok\\",\\"issues\\":[],\\"suggestion\\":\\"\\"}"}}]}\n\n');
    res.end('data: [DONE]\n\n');
  });
}

function createMockOdoo(requests) {
  return http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const parsed = body ? JSON.parse(body) : null;
    requests.push({
      method: req.method,
      url: req.url,
      headers: req.headers,
      params: parsed?.params,
    });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ jsonrpc: '2.0', result: { uid: 1, name: 'Admin', server_version_info: [19] } }));
  });
}

const ai1Reqs = [];
const ai2Reqs = [];
const odoo1Reqs = [];
const odoo2Reqs = [];

before(async () => {
  mockAi1 = createMockAi(ai1Reqs);
  mockAi2 = createMockAi(ai2Reqs);
  mockOdoo1 = createMockOdoo(odoo1Reqs);
  mockOdoo2 = createMockOdoo(odoo2Reqs);

  await new Promise((ok) => mockAi1.listen(0, '127.0.0.1', ok));
  await new Promise((ok) => mockAi2.listen(0, '127.0.0.1', ok));
  await new Promise((ok) => mockOdoo1.listen(0, '127.0.0.1', ok));
  await new Promise((ok) => mockOdoo2.listen(0, '127.0.0.1', ok));

  mockAi1Url = `http://127.0.0.1:${mockAi1.address().port}`;
  mockAi2Url = `http://127.0.0.1:${mockAi2.address().port}`;
  mockOdoo1Url = `http://127.0.0.1:${mockOdoo1.address().port}`;
  mockOdoo2Url = `http://127.0.0.1:${mockOdoo2.address().port}`;

  root = mkdtempSync(join(tmpdir(), 'qc-issue107-'));
  for (const d of ['web', 'scripts', 'src/bdd', 'templates', 'docs/qc']) {
    cpSync(join(SRC, d), join(root, d), { recursive: true });
  }
  cpSync(join(SRC, 'package.json'), join(root, 'package.json'));
  symlinkSync(join(SRC, 'node_modules'), join(root, 'node_modules'));

  // Tạo file feature mẫu cho default project
  mkdirSync(join(root, 'features/default/ban-hang'), { recursive: true });
  writeFileSync(
    join(root, 'features/default/ban-hang/a.feature'),
    '# language: vi\nTính năng: Bán hàng\n\n  Kịch bản: Test\n    Biết mở menu "Sales"\n'
  );

  server = spawn('node', ['web/server.mjs'], {
    cwd: root,
    env: {
      ...process.env,
      ODOO_URL: '',
      ODOO19E_URL: '',
      AI_API_KEY: SYSTEM_AI_KEY,
      AI_PROVIDER: '',
      AI_BASE_URL: '',
      PORT,
      QC_RUN_CMD: 'sleep 1',
      WEB_PASSWORD: 'webpassword123',
      ADMIN_PASSWORD: 'adminpassword123',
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
  mockAi1?.close();
  mockAi2?.close();
  mockOdoo1?.close();
  mockOdoo2?.close();
  if (root) rmSync(root, { recursive: true, force: true });
});

async function postJson(path, body, headers = {}) {
  const r = await fetch(BASE + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}

test('issue #107: ngăn rò rỉ credential đã lưu tới endpoint/URL mới', async (t) => {
  // 1. Đăng nhập admin
  const loginRes = await fetch(`${BASE}/api/login`, {
    method: 'POST',
    body: JSON.stringify({ user: 'admin', password: 'adminpassword123' }),
  });
  const adminCookie = loginRes.headers.get('set-cookie').split(';')[0];

  // 2. Tạo tài khoản admin dự án với own: true
  const createUser = await postJson(
    '/api/admin/users',
    { user: 'proj-admin-1', password: 'password123', own: true },
    { cookie: adminCookie }
  );
  assert.equal(createUser.status, 200);

  // Đăng nhập bằng proj-admin-1
  const projLogin = await fetch(`${BASE}/api/login`, {
    method: 'POST',
    body: JSON.stringify({ user: 'proj-admin-1', password: 'password123' }),
  });
  const projCookie = projLogin.headers.get('set-cookie').split(';')[0];

  // Lấy dự án riêng của proj-admin-1
  const viewRes = await fetch(`${BASE}/api/admin/project`, { headers: { cookie: projCookie } });
  const view = await viewRes.json();
  const projId = view.id;
  assert.ok(projId, 'Phải có project riêng');

  // (a) admin dự án own:true → ai-models với provider custom, baseUrl mock loopback, key trống → mock KHÔNG nhận Authorization chứa khoá hệ thống giả
  await t.test('(a) admin dự án own:true -> ai-models provider custom, key trống -> mock KHÔNG nhận khoá hệ thống', async () => {
    ai1Reqs.length = 0;
    const res = await postJson(
      '/api/admin/ai-models',
      { ai: { provider: 'custom', baseUrl: mockAi1Url, apiKey: '' } },
      { cookie: projCookie, 'x-project': projId }
    );
    assert.equal(res.status, 200);
    assert.equal(res.body.ok, true);
    assert.equal(ai1Reqs.length, 1, 'Mock AI 1 phải nhận được 1 request');
    assert.ok(
      !ai1Reqs[0].authorization || !ai1Reqs[0].authorization.includes(SYSTEM_AI_KEY),
      `Mock không được nhận header Authorization chứa khoá hệ thống, nhưng nhận: ${ai1Reqs[0].authorization}`
    );
  });

  // (b) lưu custom + baseUrl + key trống rồi gọi một lời gọi AI của dự án → mock không nhận khoá hệ thống
  await t.test('(b) lưu custom + baseUrl + key trống rồi gọi AI -> mock không nhận khoá hệ thống', async () => {
    // Lưu cấu hình AI
    const saveRes = await postJson(
      '/api/admin/project',
      { name: 'Dự án của proj-admin-1', ai: { provider: 'custom', baseUrl: mockAi1Url, model: 'mock-model-1', apiKey: '' } },
      { cookie: projCookie, 'x-project': projId }
    );
    assert.equal(saveRes.status, 200);

    // Gọi AI (/api/ai)
    ai1Reqs.length = 0;
    const aiRes = await fetch(`${BASE}/api/ai`, {
      method: 'POST',
      headers: { cookie: projCookie, 'x-project': projId, 'content-type': 'text/plain' },
      body: '# language: vi\nTính năng: T\n\n  Kịch bản: K\n    Biết mở menu "Sales"\n',
    });
    await aiRes.text();
    assert.equal(aiRes.status, 200);
    assert.ok(ai1Reqs.length >= 1, 'Mock AI 1 phải nhận được request');
    for (const r of ai1Reqs) {
      assert.ok(
        !r.authorization || !r.authorization.includes(SYSTEM_AI_KEY),
        `Mock không được nhận khoá hệ thống khi gọi AI dự án, nhưng nhận: ${r.authorization}`
      );
    }
  });

  // (c) đổi baseUrl, key trống → khoá đã lưu không tới mock mới (cả thử và lưu)
  await t.test('(c) đổi baseUrl, key trống -> khoá đã lưu không tới mock mới (thử và lưu)', async () => {
    // Đầu tiên lưu một khoá riêng cho mockAi1
    const SAVED_KEY = 'project-saved-secret-key-107';
    const saveKeyRes = await postJson(
      '/api/admin/project',
      { name: 'Dự án của proj-admin-1', ai: { provider: 'custom', baseUrl: mockAi1Url, model: 'mock-model-1', apiKey: SAVED_KEY } },
      { cookie: projCookie, 'x-project': projId }
    );
    assert.equal(saveKeyRes.status, 200);

    // Thử kết nối tới mockAi2 với key trống
    ai2Reqs.length = 0;
    const testAi2 = await postJson(
      '/api/admin/ai-models',
      { ai: { provider: 'custom', baseUrl: mockAi2Url, apiKey: '' } },
      { cookie: projCookie, 'x-project': projId }
    );
    assert.equal(testAi2.status, 200);
    assert.equal(ai2Reqs.length, 1);
    assert.ok(
      !ai2Reqs[0].authorization || !ai2Reqs[0].authorization.includes(SAVED_KEY),
      `Mock 2 không được nhận khoá đã lưu của Mock 1 khi thử kết nối, nhưng nhận: ${ai2Reqs[0].authorization}`
    );

    // Lưu sang mockAi2 với key trống -> phải xoá khoá đã lưu
    const saveAi2 = await postJson(
      '/api/admin/project',
      { name: 'Dự án của proj-admin-1', ai: { provider: 'custom', baseUrl: mockAi2Url, model: 'mock-model-1', apiKey: '' } },
      { cookie: projCookie, 'x-project': projId }
    );
    assert.equal(saveAi2.status, 200);

    // Gọi AI tới mockAi2 sau khi lưu -> mock 2 không nhận khoá cũ
    ai2Reqs.length = 0;
    const ai2Call = await fetch(`${BASE}/api/ai`, {
      method: 'POST',
      headers: { cookie: projCookie, 'x-project': projId, 'content-type': 'text/plain' },
      body: '# language: vi\nTính năng: T\n\n  Kịch bản: K\n    Biết mở menu "Sales"\n',
    });
    await ai2Call.text();
    assert.equal(ai2Call.status, 200);
    assert.ok(ai2Reqs.length >= 1);
    for (const r of ai2Reqs) {
      assert.ok(
        !r.authorization || !r.authorization.includes(SAVED_KEY),
        `Mock 2 không được nhận khoá đã lưu của Mock 1 sau khi lưu, nhưng nhận: ${r.authorization}`
      );
    }
  });

  // (d) endpoint riêng + khoá riêng vẫn nhận đúng khoá riêng
  await t.test('(d) endpoint riêng + khoá riêng vẫn nhận đúng khoá riêng', async () => {
    const MY_KEY = 'my-custom-key-999';
    ai2Reqs.length = 0;
    const res = await postJson(
      '/api/admin/ai-models',
      { ai: { provider: 'custom', baseUrl: mockAi2Url, apiKey: MY_KEY } },
      { cookie: projCookie, 'x-project': projId }
    );
    assert.equal(res.status, 200);
    assert.equal(ai2Reqs.length, 1);
    assert.equal(ai2Reqs[0].authorization, `Bearer ${MY_KEY}`);
  });

  // (e) env/test và lưu env với URL khác origin + mật khẩu trống → 400, mock Odoo không nhận mật khẩu cũ; cùng origin + trống → vẫn dùng mật khẩu đã lưu
  await t.test('(e) env/test và lưu env: khác origin + trống -> 400, không lộ mật khẩu; cùng origin -> dùng mật khẩu đã lưu', async () => {
    const ODOO_PW = 'odoo-password-secret-107';
    const ROLE_PW = 'role-password-secret-107';

    // 1. Lưu môi trường ban đầu ở mockOdoo1
    const createEnvRes = await postJson(
      '/api/admin/env',
      {
        name: 'Môi trường 1',
        url: mockOdoo1Url,
        user: 'admin',
        password: ODOO_PW,
        roles: [{ name: 'Kế toán', user: 'ketoan', password: ROLE_PW }],
      },
      { cookie: projCookie, 'x-project': projId }
    );
    assert.equal(createEnvRes.status, 200);
    const envId = createEnvRes.body.envs.find((e) => e.name === 'Môi trường 1')?.id;
    assert.ok(envId, 'Phải có envId');

    // 2. Thử kết nối (env/test) với URL khác origin (mockOdoo2Url), mật khẩu trống -> 400
    odoo2Reqs.length = 0;
    const testDiffOrigin = await postJson(
      '/api/admin/env/test',
      { id: envId, url: mockOdoo2Url, user: 'admin', password: '' },
      { cookie: projCookie, 'x-project': projId }
    );
    assert.equal(testDiffOrigin.status, 400, 'Khác origin mà mật khẩu trống phải trả về HTTP 400');
    assert.ok(testDiffOrigin.body.errors?.length > 0, 'Phải có thông báo lỗi');
    assert.equal(odoo2Reqs.length, 0, 'Mock Odoo 2 không được nhận request nào khi bị từ chối');

    // 3. Lưu env với URL khác origin (mockOdoo2Url), mật khẩu trống -> 400
    odoo2Reqs.length = 0;
    const saveDiffOrigin = await postJson(
      '/api/admin/env',
      { id: envId, name: 'Môi trường 1', url: mockOdoo2Url, user: 'admin', password: '' },
      { cookie: projCookie, 'x-project': projId }
    );
    assert.equal(saveDiffOrigin.status, 400, 'Lưu URL khác origin mà mật khẩu trống phải trả về HTTP 400');
    assert.ok(saveDiffOrigin.body.errors?.length > 0);

    // 4. Lưu env với URL khác origin, có mật khẩu chính nhưng mật khẩu vai trò thêm trống -> 400
    const saveRoleEmpty = await postJson(
      '/api/admin/env',
      {
        id: envId,
        name: 'Môi trường 1',
        url: mockOdoo2Url,
        user: 'admin',
        password: 'new-password',
        roles: [{ name: 'Kế toán', user: 'ketoan', password: '' }],
      },
      { cookie: projCookie, 'x-project': projId }
    );
    assert.equal(saveRoleEmpty.status, 400, 'Đổi origin mà mật khẩu vai trò thêm để trống phải bị 400');
    assert.match(saveRoleEmpty.body.errors[0], /vai trò "Kế toán"/);

    // 5. Cùng origin (mockOdoo1Url + đường dẫn), mật khẩu để trống -> thành công, dùng mật khẩu đã lưu
    odoo1Reqs.length = 0;
    const testSameOrigin = await postJson(
      '/api/admin/env/test',
      { id: envId, url: `${mockOdoo1Url}/subpath`, user: 'admin', password: '' },
      { cookie: projCookie, 'x-project': projId }
    );
    assert.equal(testSameOrigin.status, 200, 'Cùng origin để trống mật khẩu phải thành công');
    assert.equal(testSameOrigin.body.ok, true);
    // Mock Odoo 1 phải nhận được request với mật khẩu đã lưu
    assert.ok(odoo1Reqs.some((r) => r.params?.password === ODOO_PW));

    // Lưu với cùng origin, mật khẩu trống -> thành công
    const saveSameOrigin = await postJson(
      '/api/admin/env',
      { id: envId, name: 'Môi trường 1', url: `${mockOdoo1Url}/subpath`, user: 'admin', password: '' },
      { cookie: projCookie, 'x-project': projId }
    );
    assert.equal(saveSameOrigin.status, 200);
    const updatedEnv = saveSameOrigin.body.envs.find((e) => e.id === envId);
    assert.equal(updatedEnv.hasPassword, true);
  });

  // (f) dự án không cấu hình AI → vẫn dùng AI hệ thống
  await t.test('(f) dự án không cấu hình AI -> vẫn dùng AI hệ thống', async () => {
    // 1. Kiểm tra qua API với project default (không cấu hình AI riêng)
    const defRes = await fetch(`${BASE}/api/admin/project`, {
      headers: { cookie: adminCookie, 'x-project': 'default' },
    });
    const defView = await defRes.json();
    assert.equal(defView.ai.baseUrl, '');
    assert.equal(defView.ai.hasKey, false);

    // 2. Kiểm tra trực tiếp aiOf: dự án không cấu hình riêng -> nhận khoá hệ thống
    process.env.WEB_PASSWORD ??= 'temp_for_test';
    const { aiOf, store } = await import('../lib/store.mjs');
    const { PE } = await import('../lib/config.mjs');
    const origKey = PE.AI_API_KEY;
    try {
      PE.AI_API_KEY = 'global-test-sys-key';
      const aiDef = aiOf({ ai: { provider: '', baseUrl: '', apiKey: '', model: '' } });
      assert.equal(aiDef.apiKey, 'global-test-sys-key');
      assert.equal(aiDef.provider, PE.AI_PROVIDER || 'anthropic');

      // Có endpoint riêng -> không nhận khoá hệ thống
      const aiCustom = aiOf({ ai: { provider: 'custom', baseUrl: 'http://custom-ai.internal', apiKey: '', model: '' } });
      assert.equal(aiCustom.apiKey, '');

      // Endpoint riêng có khoá riêng -> nhận đúng khoá riêng
      const aiWithKey = aiOf({ ai: { provider: 'custom', baseUrl: 'http://custom-ai.internal', apiKey: store.seal('own-key'), model: '' } });
      assert.equal(aiWithKey.apiKey, 'own-key');
    } finally {
      PE.AI_API_KEY = origKey;
    }
  });
});
