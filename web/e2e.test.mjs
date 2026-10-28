// npm run test:web — chạy server thật trên bản sao tạm của repo (dữ liệu giả), nên cần Chromium: npx playwright install chromium
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from '@playwright/test';

const SRC = resolve(import.meta.dirname, '..');
const PORT = 18000 + (process.pid % 1000);
const BASE = `http://localhost:${PORT}`;
const FEATURE = (name) => `# language: vi\nTính năng: ${name}\n\n  Kịch bản: ${name}\n    * mở menu "Sales > Orders"\n`;
let root, server, cookie, browser;

const meta = (id, over) => writeFileSync(join(root, 'runs', id, 'meta.json'), JSON.stringify({ id, projectId: 'default', envId: 'x', envName: 'Dev', startedAt: '2026-10-01T00:00:00.000Z', status: 'passed', files: [], tests: [], stats: { passed: 0, failed: 0 }, ...over }));
const get = async (path) => { const r = await fetch(BASE + path, { headers: { cookie } }); return { status: r.status, body: await r.json() }; };

before(async () => {
  root = mkdtempSync(join(tmpdir(), 'qc-e2e-'));
  for (const d of ['web', 'scripts', 'src/bdd', 'templates']) cpSync(join(SRC, d), join(root, d), { recursive: true });
  cpSync(join(SRC, 'package.json'), join(root, 'package.json'));
  symlinkSync(join(SRC, 'node_modules'), join(root, 'node_modules'));
  for (const [mod, name] of [['ban-hang', 'Bán hàng'], ['kho', 'Kho']]) {
    mkdirSync(join(root, 'features/default', mod), { recursive: true });
    writeFileSync(join(root, 'features/default', mod, 'a.feature'), FEATURE(name));
  }
  // 60 lần chạy mới hơn lần "cũ" → lần cũ nằm ngoài 50 lần gần nhất mà /api/state trả về
  for (let i = 0; i <= 60; i++) { const id = `20261001-0000${String(i).padStart(2, '0')}`; mkdirSync(join(root, 'runs', id), { recursive: true }); meta(id, {}); }
  mkdirSync(join(root, 'runs/20260901-000000'), { recursive: true });
  meta('20260901-000000', { projectId: 'khong-ton-tai' });

  server = spawn('node', ['web/server.mjs'], { cwd: root, env: { ...process.env, PORT, WEB_PASSWORD: 'x', ADMIN_PASSWORD: 'y', SECRET_KEY: 'z' }, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((ok, fail) => { server.stdout.on('data', (d) => /Web QC/.test(d) && ok()); server.on('exit', () => fail(new Error('server thoát sớm'))); });
  const r = await fetch(`${BASE}/api/login`, { method: 'POST', body: JSON.stringify({ user: 'admin', password: 'y' }) });
  cookie = r.headers.get('set-cookie').split(';')[0];
});

after(async () => { await browser?.close(); server?.kill(); rmSync(root, { recursive: true, force: true }); });

test('/api/run-detail: lần chạy cũ hơn 50 lần vẫn xem được; id lạ hoặc dự án khác thì 404', async () => {
  const { body } = await get('/api/state');
  assert.equal(body.runs.length, 50);
  assert.ok(!body.runs.some((r) => r.id === '20261001-000000'));
  assert.equal((await get('/api/run-detail?id=20261001-000000')).body.run.id, '20261001-000000');
  assert.equal((await get('/api/run-detail?id=20250101-000000')).status, 404);
  assert.equal((await get('/api/run-detail?id=20260901-000000')).status, 404);
  assert.equal((await get('/api/run-detail?id=../projects')).status, 404);
  // tài khoản xem được cả 2 dự án: đang chọn dự án B thì không mở run của dự án A
  const other = (await (await fetch(`${BASE}/api/admin/projects`, { method: 'POST', headers: { cookie }, body: JSON.stringify({ name: 'Dự án B' }) })).json()).id;
  const inB = await fetch(`${BASE}/api/run-detail?id=20261001-000000`, { headers: { cookie, 'x-project': other } });
  assert.equal(inB.status, 404);
  assert.match((await inB.json()).errors[0], /dự án khác/);
});

test('Chọn tất cả sau khi lọc chỉ chạy file đang hiển thị', async () => {
  browser = await chromium.launch();
  const page = await (await browser.newContext({ extraHTTPHeaders: { cookie } })).newPage();
  let requested;
  await page.route('**/api/run?**', (r) => { requested = decodeURIComponent(r.request().url()); r.fulfill({ status: 200, contentType: 'application/json', body: '{"id":"x"}' }); });
  await page.goto(BASE + '/');
  await page.waitForSelector('#cases input[data-name]');
  await page.click('#all'); // mặc định chọn hết → bỏ chọn
  assert.equal(await page.$$eval('#cases input[data-name]:checked', (x) => x.length), 0);
  await page.fill('#q', 'ban-hang');
  await page.click('#all');
  assert.match(await page.innerText('#selInfo'), /Đã chọn 1\//);
  await page.click('#run');
  await page.waitForTimeout(300);
  assert.match(requested, /file=features\/default\/ban-hang\/a\.feature/);
  assert.doesNotMatch(requested, /kho/);
  await page.fill('#q', '');
  assert.equal(await page.$eval('#all', (e) => e.indeterminate), true);
});
