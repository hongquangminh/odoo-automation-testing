// npm run test:web — issue #125 phần B: route lưu phải kiểm đúng cấu hình AI sẽ ghi (không phải bản trộn tự chế),
// và chỉ đổi tên dự án (đích AI hiệu lực không đổi) không bị chặn vì cấu hình nội bộ đã lưu từ trước.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const SRC = resolve(import.meta.dirname, '..', '..');
const PORT = 30000 + (process.pid % 1000);
const BASE = `http://127.0.0.1:${PORT}`;
const ADMIN_PW = 'ADMIN_PASSWORD_125C';
const USER_PW = 'USER_PASSWORD_125C';
const GATEWAY_HOST = 'gateway.test'; // trông công khai với bộ chặn SSRF, nối thật vào mock loopback qua preload DNS

let root, server, mockAi, gatewayPort, gatewayUrl;
let aiReqs = [];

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

/** Preload trong tiến trình server: gateway.test phân giải ra địa chỉ công khai cho bộ chặn, nhưng kết nối thật vào loopback */
const PRELOAD = `
import dns from 'node:dns';
const realPromises = dns.promises.lookup.bind(dns.promises);
const realLookup = dns.lookup.bind(dns);
dns.promises.lookup = async (host, opts = {}) => (host === '${GATEWAY_HOST}'
  ? (opts.all ? [{ address: '203.0.113.10', family: 4 }] : { address: '203.0.113.10', family: 4 })
  : realPromises(host, opts));
dns.lookup = (host, opts, cb) => {
  if (typeof opts === 'function') { cb = opts; opts = {}; }
  if (host !== '${GATEWAY_HOST}') return realLookup(host, opts, cb);
  return process.nextTick(() => (opts.all ? cb(null, [{ address: '127.0.0.1', family: 4 }]) : cb(null, '127.0.0.1', 4)));
};
`;

before(async () => {
  mockAi = http.createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    aiReqs.push({ method: req.method, url: req.url, body, authorization: req.headers.authorization });
    if (req.url?.includes('/models')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ data: [{ id: 'mock-model-c' }] }));
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.end('data\n');
  });
  await new Promise((ok) => mockAi.listen(0, '127.0.0.1', ok));
  gatewayPort = mockAi.address().port;
  gatewayUrl = `http://${GATEWAY_HOST}:${gatewayPort}/v1`;
  const loopbackUrl = `http://127.0.0.1:${gatewayPort}/v1`;

  root = mkdtempSync(join(tmpdir(), 'qc-admin-ai-'));
  for (const d of ['web', 'scripts', 'src/bdd', 'templates', 'docs/qc']) cpSync(join(SRC, d), join(root, d), { recursive: true });
  cpSync(join(SRC, 'package.json'), join(root, 'package.json'));
  symlinkSync(join(SRC, 'node_modules'), join(root, 'node_modules'));
  mkdirSync(join(root, 'features/default'), { recursive: true });
  writeFileSync(join(root, 'features/default/a.feature'), '# language: vi\nTính năng: Bán hàng\n\n  Kịch bản: Test\n    Biết mở menu "Sales"\n');
  writeFileSync(join(root, 'dns-preload.mjs'), PRELOAD);

  server = spawn(process.execPath, ['web/server.mjs'], {
    cwd: root,
    env: {
      ...process.env,
      ODOO_URL: '', ODOO19E_URL: '',
      PORT: String(PORT), QC_RUN_CMD: 'sleep 1',
      WEB_PASSWORD: 'WEB_PASSWORD_125C', ADMIN_PASSWORD: ADMIN_PW, SECRET_KEY: 'SECRET_KEY_125C_01234567890123456',
      QC_ALLOW_PRIVATE_HOSTS: '', // ngoại lệ host tắt: AI/webhook phải trông công khai thật
      AI_PROVIDER: 'custom', AI_BASE_URL: '', // hệ thống mặc định custom, không có địa chỉ: địa chỉ đến từ dự án
      NODE_OPTIONS: `--import=${join(root, 'dns-preload.mjs')}`,
      LOOPBACK_AI_URL: loopbackUrl, // chỉ để đọc trong test bên dưới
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
  mockAi?.close();
  if (root) rmSync(root, { recursive: true, force: true });
});

test('#125 B: admin dự án lưu được gateway công khai, kiểm đúng cấu hình sẽ ghi', async (t) => {
  const adminCookie = await login('admin', ADMIN_PW);
  const created = await post('/api/admin/users', { user: 'proj-admin-125c', password: USER_PW, own: true }, { cookie: adminCookie });
  assert.equal(created.status, 200);
  const projCookie = await login('proj-admin-125c', USER_PW);
  const projId = (await view(projCookie)).id;

  await t.test('đường thành công: gateway công khai (fake DNS) lưu được, liệt kê model gọi đúng đích', async () => {
    const STORED_KEY = 'PROJECT_KEY_STORED_125C';
    aiReqs = [];
    const saved = await post('/api/admin/project', { name: 'Dự án của proj-admin-125c', ai: { provider: 'custom', baseUrl: gatewayUrl, model: 'm', apiKey: STORED_KEY } }, { cookie: projCookie, project: projId });
    assert.equal(saved.status, 200);
    assert.equal(saved.body.ai.baseUrl, gatewayUrl);
    assert.equal(saved.body.ai.hasKey, true);

    const models = await post('/api/admin/ai-models', { ai: { provider: 'custom', baseUrl: gatewayUrl, apiKey: '' } }, { cookie: projCookie, project: projId });
    assert.equal(models.body.ok, true, JSON.stringify(models.body));
    assert.deepEqual(models.body.models, ['mock-model-c']);
    assert.ok(aiReqs.some((r) => r.url === '/v1/models'));
    assert.equal(aiReqs.find((r) => r.url === '/v1/models')?.authorization, `Bearer ${STORED_KEY}`, 'khoá trống phải dùng khoá đã lưu');

    const NEW_KEY = 'PROJECT_KEY_NEW_125C';
    const modelOnly = await post('/api/admin/project', { name: 'Dự án của proj-admin-125c', ai: { provider: 'custom', baseUrl: gatewayUrl, model: 'mock-model-c', apiKey: '' } }, { cookie: projCookie, project: projId });
    assert.equal(modelOnly.status, 200);
    assert.equal(modelOnly.body.ai.model, 'mock-model-c');
    assert.equal(modelOnly.body.ai.hasKey, true, 'đổi model cùng đích, khoá trống vẫn giữ');

    const keySwap = await post('/api/admin/project', { name: 'Dự án của proj-admin-125c', ai: { provider: 'custom', baseUrl: gatewayUrl, model: 'mock-model-c', apiKey: NEW_KEY } }, { cookie: projCookie, project: projId });
    assert.equal(keySwap.status, 200);
    assert.equal(keySwap.body.ai.hasKey, true);
    aiReqs = [];
    const afterKey = await post('/api/admin/ai-models', { ai: { provider: 'custom', baseUrl: gatewayUrl, apiKey: '' } }, { cookie: projCookie, project: projId });
    assert.equal(afterKey.body.ok, true);
    assert.equal(aiReqs[0]?.authorization, `Bearer ${NEW_KEY}`);
  });

  await t.test('blender (Blocker 1): bỏ provider + địa chỉ nội bộ trong cùng request -> 400, lưu nguyên cấu hình cũ', async () => {
    // cấu hình lưu sẵn là provider có endpoint cố định; bỏ provider làm cấu hình ghi ra chọn custom theo địa chỉ dự án.
    // Bản trộn cũ giữ provider cũ nên xét endpoint cố định và cho qua, trong khi lúc chạy lại gọi địa chỉ nội bộ.
    const seeded = await post('/api/admin/project', { name: 'Dự án của proj-admin-125c', ai: { provider: 'anthropic', model: 'claude-opus-5-5' } }, { cookie: projCookie, project: projId });
    assert.equal(seeded.status, 200);

    aiReqs = [];
    const res = await post('/api/admin/project', { name: 'Dự án của proj-admin-125c', ai: { baseUrl: `http://127.0.0.1:${gatewayPort}/v1` } }, { cookie: projCookie, project: projId });
    assert.equal(res.status, 400, 'cấu hình sẽ ghi là custom + địa chỉ nội bộ nên phải bị chặn');
    assert.match(res.body.errors?.[0] || '', /nội bộ/);
    assert.deepEqual(aiReqs, []);
    assert.equal((await view(projCookie, projId)).ai.provider, 'anthropic', 'cấu hình cũ còn nguyên');
  });

  await t.test('trường bỏ qua thành rỗng như store ghi: seed baseUrl rồi bỏ trường khi lưu -> baseUrl xoá', async () => {
    const seeded = await post('/api/admin/project', { name: 'Dự án của proj-admin-125c', ai: { provider: 'custom', baseUrl: gatewayUrl, model: 'm', apiKey: 'k' } }, { cookie: projCookie, project: projId });
    assert.equal(seeded.status, 200);
    assert.equal(seeded.body.ai.baseUrl, gatewayUrl);

    const res = await post('/api/admin/project', { name: 'Dự án của proj-admin-125c', ai: { provider: '', baseUrl: '', model: '', apiKey: '' } }, { cookie: projCookie, project: projId });
    assert.equal(res.status, 200);
    assert.equal((await view(projCookie, projId)).ai.baseUrl, '', 'không giữ lại địa chỉ cũ khi form bỏ trống');
  });

  await t.test('provider ngoài danh sách vẫn 400 khi lưu', async () => {
    const res = await post('/api/admin/project', { name: 'Dự án của proj-admin-125c', ai: { provider: 'openai-compatible', baseUrl: gatewayUrl, model: 'm', apiKey: 'k' } }, { cookie: projCookie, project: projId });
    assert.equal(res.status, 400);
    assert.match(res.body.errors?.[0] || '', /không hợp lệ/);
  });

  await t.test('chỉ đổi tên: đích AI hiệu lực không đổi -> 200 dù cấu hình nội bộ đã lưu từ trước', async () => {
    // admin hệ thống đặt gateway nội bộ cho dự án này (hợp lệ với admin hệ thống)
    const seeded = await post('/api/admin/project', { name: 'Dự án của proj-admin-125c', ai: { provider: 'custom', baseUrl: `http://127.0.0.1:${gatewayPort}/v1`, model: 'm', apiKey: 'k' } }, { cookie: adminCookie, project: projId });
    assert.equal(seeded.status, 200);

    // form đổi tên gửi lại đúng cấu hình AI đang hiển thị (gồm địa chỉ nội bộ) -> đích không đổi nên không bị chặn
    const rename = await post('/api/admin/project', { name: 'Tên mới, AI giữ nguyên', ai: { provider: 'custom', baseUrl: `http://127.0.0.1:${gatewayPort}/v1`, model: 'm', apiKey: '' } }, { cookie: projCookie, project: projId });
    assert.equal(rename.status, 200, 'chỉ đổi tên không được 400 vì AI cũ');
    assert.equal(rename.body.name, 'Tên mới, AI giữ nguyên');
    assert.equal(rename.body.ai.hasKey, true, 'đổi tên không xoá khoá đã lưu');

    // form hiển thị provider rỗng khi cấu hình để trống? ở đây provider đã lưu là custom, gửi rỗng vẫn cùng đích hiệu lực
    const cleared = await post('/api/admin/project', { name: 'Tên khác nữa', ai: { provider: '', baseUrl: `http://127.0.0.1:${gatewayPort}/v1`, model: 'm', apiKey: '' } }, { cookie: projCookie, project: projId });
    assert.equal(cleared.status, 200, 'provider rỗng dùng mặc định hệ thống custom + cùng địa chỉ -> cùng đích');
  });

  await t.test('đổi đích sang nội bộ -> 400 (không được lợi dụng quy tắc giữ nguyên)', async () => {
    aiReqs = [];
    const res = await post('/api/admin/project', { name: 'Tên mới, AI giữ nguyên', ai: { provider: 'custom', baseUrl: `http://127.0.0.1:${gatewayPort + 1}/v1`, model: 'm', apiKey: '' } }, { cookie: projCookie, project: projId });
    assert.equal(res.status, 400, 'địa chỉ khác đích đã lưu nên phải kiểm');
    assert.match(res.body.errors?.[0] || '', /nội bộ/);
    assert.deepEqual(aiReqs, []);
  });

  await t.test('đổi path trên cùng host nội bộ đã lưu -> 400 (cùng origin không được bỏ kiểm)', async () => {
    const loopbackBase = `http://127.0.0.1:${gatewayPort}/v1`;
    await post('/api/admin/project', { name: 'Path guard', ai: { provider: 'custom', baseUrl: loopbackBase, model: 'm', apiKey: 'k' } }, { cookie: adminCookie, project: projId });
    aiReqs = [];
    const res = await post('/api/admin/project', { name: 'Path guard', ai: { provider: 'custom', baseUrl: `http://127.0.0.1:${gatewayPort}/v1/other`, model: 'm', apiKey: '' } }, { cookie: projCookie, project: projId });
    assert.equal(res.status, 400, 'đổi path là đổi đích thực gọi, phải kiểm SSRF');
    assert.match(res.body.errors?.[0] || '', /nội bộ/);
    assert.deepEqual(aiReqs, []);
  });

  await t.test('scheme lạ không lách guard: http đã lưu, gửi thiếu scheme khác path -> 400', async () => {
    const loopbackBase = `http://127.0.0.1:${gatewayPort}/v1`;
    await post('/api/admin/project', { name: 'Scheme guard', ai: { provider: 'custom', baseUrl: loopbackBase, model: 'm', apiKey: 'k' } }, { cookie: adminCookie, project: projId });
    aiReqs = [];
    // withScheme gán https cho chuỗi không scheme; origin khác http → isSameAiTarget cũ có thể lệch, guard phải xét base thực gọi
    const res = await post('/api/admin/project', { name: 'Scheme guard', ai: { provider: 'custom', baseUrl: `127.0.0.1:${gatewayPort}/v1/alt`, model: 'm', apiKey: '' } }, { cookie: projCookie, project: projId });
    assert.equal(res.status, 400, 'không được bỏ kiểm vì cùng origin theo withScheme');
    assert.match(res.body.errors?.[0] || '', /nội bộ|không hợp lệ/);
    assert.deepEqual(aiReqs, []);
  });
});
