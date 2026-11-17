// npm run test:web — issue #176 (phần A): tab còn giữ dự án/môi trường đã bị xoá hoặc thu quyền thì POST phải báo 409, không ghi sang dự án/môi trường đầu tiên; GET vẫn fallback để mở trang.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { chromium } from '@playwright/test';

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

let root, server, cookie, browser;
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
  await browser?.close();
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

  await t.test('(h) x-env cũ không chặn thao tác chỉ phụ thuộc dự án; route dùng môi trường vẫn chặn', async () => {
    const staleEnv = { 'x-project': 'default', 'x-env': 'env-da-xoa' };
    const project = await jsonOf(await post('/api/admin/project', { name: 'Dự án mặc định' }, staleEnv));
    assert.equal(project.status, 200); // trang Cấu hình vẫn lưu được cấu hình dự án dù môi trường đang chọn đã mất
    const job = await jsonOf(await post('/api/job/stop?id=khong-co', {}, staleEnv));
    assert.equal(job.status, 200); // dừng việc AI theo id việc + dự án, không cần môi trường
    assert.match(job.body.errors[0], /không còn chạy/);
    assert.equal((await post('/api/stop', {}, staleEnv)).status, 404); // dừng lần chạy theo dự án
    assert.equal((await post('/api/chat/clear', {}, staleEnv)).status, 200); // xoá lịch sử chat theo dự án
    const ticket = await jsonOf(await post('/api/ticket', { envId: defaultEnvId, file: FILE, title: 'Kịch bản', url: 'https://example.com/176' }, staleEnv));
    assert.equal(ticket.status, 200); // ticket dùng body.envId + dự án, không dùng môi trường đang chọn
    const check = await jsonOf(await post(`/api/check?path=${encodeURIComponent(FILE)}`, GHERKIN('Kiểm tra'), staleEnv));
    assert.equal(check.status, 409); // kiểm tra nhãn dùng môi trường nên vẫn phải chặn
  });

  await t.test('(j) tab cũ: 409, tải lại trang thì nav nhận môi trường máy chủ đã chọn và ghi được', async () => {
    const proj = (await jsonOf(await post('/api/admin/projects', { name: 'Dự án phục hồi' }))).body.id;
    const env = (await jsonOf(await post('/api/admin/env', { name: 'Dev', url: 'http://127.0.0.1:1', user: 'qc', password: ENV_PW }, { 'x-project': proj }))).body.envs.find((e) => e.name === 'Dev');
    const path = `features/${proj}/ban-hang/phuc-hoi.feature`;
    const text = GHERKIN('Sau khi tải lại');
    browser ??= await chromium.launch();
    const context = await browser.newContext({ extraHTTPHeaders: { cookie } });
    try {
      // chỉ đặt lựa chọn cũ ở lần tải đầu; tải lại phải dùng giá trị nav đã nhận từ /api/state
      await context.addInitScript(({ proj, env }) => {
        if (!sessionStorage.getItem('qc-stale-seeded')) {
          localStorage.setItem('qc_project', proj); localStorage.setItem('qc_env', env);
          sessionStorage.setItem('qc-stale-seeded', '1');
        }
      }, { proj, env: env.id });
      const page = await context.newPage();
      await page.goto(BASE + '/');
      await page.waitForSelector('.qc-top');

      // môi trường đang chọn bị xoá trong lúc trang còn mở
      assert.equal((await post('/api/admin/env/delete', { id: env.id }, { 'x-project': proj })).status, 200);
      const before = await page.evaluate(async ({ path, text }) => ({ status: (await fetch('/api/save?path=' + encodeURIComponent(path), { method: 'POST', body: text })).status }), { path, text });
      assert.equal(before.status, 409);

      await page.reload();
      await page.waitForSelector('.qc-top');
      assert.equal(await page.evaluate(() => localStorage.getItem('qc_env')), '');
      const after = await page.evaluate(async ({ path, text }) => ({ status: (await fetch('/api/save?path=' + encodeURIComponent(path), { method: 'POST', body: text })).status }), { path, text });
      assert.equal(after.status, 200);
      assert.match(onDisk(path), /Sau khi tải lại/);
    } finally { await context.close(); }
  });

  await t.test('(k) trang Việc AI hiện lỗi khi bấm Dừng mà việc không dừng được', async () => {
    const id = 'job-thu-dung';
    writeFileSync(join(root, 'runs/ai-jobs', `${id}.json`), JSON.stringify({ id, kind: 'review', projectId: 'default', by: 'admin', file: 'a.feature', status: 'running', startedAt: new Date().toISOString(), done: 0, total: 1 }));
    browser ??= await chromium.launch();
    const context = await browser.newContext({ extraHTTPHeaders: { cookie } });
    try {
      const page = await context.newPage();
      await page.goto(BASE + '/ai-jobs');
      const stop = page.locator(`[data-stop="${id}"]`);
      await stop.waitFor();
      await stop.click();
      await page.waitForFunction(() => /không còn chạy/.test(document.querySelector('#msg').textContent));
      assert.equal(await stop.isEnabled(), true);
    } finally { await context.close(); }
  });
});
