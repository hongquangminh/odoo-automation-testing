// npm run test:web — trang Kết quả chạy: tên accessible của hộp "Theo dõi lỗi" và nút So sánh khi trang tự làm mới
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from '@playwright/test';

const SRC = resolve(import.meta.dirname, '..', '..');
const PORT = 43000 + (process.pid % 1000);
const BASE = `http://localhost:${PORT}`;
const FILE = 'features/default/ban-hang/a.feature';
const ADMIN_PW = randomBytes(24).toString('hex'); // mật khẩu giả cho tài khoản admin của server thử
let root, server, cookie, browser;

const meta = (id, over) => writeFileSync(join(root, 'runs', id, 'meta.json'), JSON.stringify({ id, projectId: 'default', envId: 'x', envName: 'Dev', startedAt: '2026-10-01T00:00:00.000Z', status: 'passed', files: [], tests: [], stats: { passed: 0, failed: 0 }, ...over }));
const newPage = async (opts = {}) => { browser ??= await chromium.launch(); return (await browser.newContext({ extraHTTPHeaders: { cookie }, ...opts })).newPage(); };
const failedRun = (id, envId = 'x') => {
  mkdirSync(join(root, 'runs', id), { recursive: true });
  const startedAt = `${id.slice(0, 4)}-${id.slice(4, 6)}-${id.slice(6, 8)}T00:00:00Z`;
  meta(id, { envId, envName: 'UAT', startedAt, status: 'failed', files: [FILE], stats: { passed: 0, failed: 1 }, tests: [{ file: FILE, title: 'Bán hàng', tags: [], status: 'failed', step: 'Khi bấm', error: 'x', raw: 'y' }] });
};
const openTicketDialog = async (page, id) => {
  await page.goto(BASE + '/results');
  await page.waitForSelector(`[data-open="${id}"]`);
  await page.click(`[data-open="${id}"]`);
  await page.click(`tr[data-detail="${id}"] [data-tk]`);
};
const closePage = async (page) => { await page.unrouteAll({ behavior: 'ignoreErrors' }); await page.close(); };

before(async () => {
  root = mkdtempSync(join(tmpdir(), 'qc-results-page-'));
  for (const d of ['web', 'scripts', 'src/bdd']) cpSync(join(SRC, d), join(root, d), { recursive: true });
  cpSync(join(SRC, 'package.json'), join(root, 'package.json'));
  symlinkSync(join(SRC, 'node_modules'), join(root, 'node_modules'));
  mkdirSync(join(root, 'features/default/ban-hang'), { recursive: true });
  writeFileSync(join(root, FILE), '# language: vi\nTính năng: Bán hàng\n\n  Kịch bản: Bán hàng\n    * mở menu "Sales > Orders"\n');
  server = spawn(process.execPath, ['web/server.mjs'], { cwd: root, env: { ...process.env, PORT: String(PORT), ODOO_URL: '', ODOO19E_URL: '', AI_API_KEY: '', WEB_PASSWORD: 'x', ADMIN_PASSWORD: ADMIN_PW, SECRET_KEY: randomBytes(32).toString('hex') }, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((ok, fail) => { server.stdout.on('data', (d) => /Web QC/.test(d) && ok()); server.on('exit', () => fail(new Error('server thoát sớm'))); });
  const r = await fetch(`${BASE}/api/login`, { method: 'POST', body: JSON.stringify({ user: 'admin', password: ADMIN_PW }) });
  cookie = r.headers.get('set-cookie').split(';')[0];
});

after(async () => { await browser?.close(); server?.kill(); rmSync(root, { recursive: true, force: true }); });

test('Kết quả chạy: hộp "Theo dõi lỗi" có tên accessible', async () => {
  const id = '20261210-000001';
  failedRun(id);
  const page = await newPage();
  try {
    await openTicketDialog(page, id);
    const dlg = page.getByRole('dialog', { name: 'Theo dõi lỗi' });
    await dlg.waitFor({ timeout: 5000 });
    assert.equal(await dlg.count(), 1);
    assert.equal(await page.evaluate(() => document.querySelector('#tkDlg').open), true);
  } finally { await closePage(page); rmSync(join(root, 'runs', id), { recursive: true, force: true }); }
});

test('Kết quả chạy: trang tự làm mới không bật lại nút So sánh khi request trước còn chờ', async () => {
  const ids = ['20261210-000002', '20261210-000003'];
  for (const id of ids) failedRun(id, 'uat');
  const page = await newPage();
  let releaseCompare;
  try {
    const errs = [];
    page.on('pageerror', (e) => errs.push(e.message));
    let compareCalls = 0, churn = false; // churn: chỉ đổi state sau khi bấm So sánh, để refresh() thật sự gọi syncPick() (như khi có lần chạy đang cập nhật tiến độ)
    await page.route('**/api/state', async (r) => {
      const res = await r.fetch();
      const j = await res.json();
      if (churn && j.runs?.[0]) j.runs[0].stats = { ...j.runs[0].stats, passed: 101 };
      await r.fulfill({ json: j });
    });
    await page.route('**/api/compare?**', async (r) => {
      compareCalls++;
      await new Promise((ok) => (releaseCompare = ok)); // giữ api/compare chờ cho tới khi trang đã tự làm mới
      await r.continue();
    });
    await page.goto(BASE + '/results');
    await page.waitForSelector('#runs input[data-pick]');
    await page.check(`[data-pick="${ids[0]}"]`);
    await page.check(`[data-pick="${ids[1]}"]`);
    assert.equal(await page.getAttribute('#compare', 'aria-disabled'), 'false');
    assert.match(await page.innerText('#compare'), /\(2\/2\)/);
    const sent = page.waitForRequest((q) => q.url().includes('api/compare'));
    const clickedAt = Date.now();
    await page.click('#compare');
    await sent;
    assert.equal(compareCalls, 1);
    churn = true;
    // chờ một vòng tự làm mới (4s) đã vẽ lại trong lúc api/compare còn chờ
    await page.waitForFunction(() => window.lastRuns?.[0]?.stats?.passed === 101);
    const aria = await page.getAttribute('#compare', 'aria-disabled');
    await page.click('#compare', { force: true }); // aria-disabled chặn click thường của Playwright, người dùng vẫn bấm được
    await page.waitForTimeout(300);
    assert.deepEqual({ aria, calls: compareCalls }, { aria: 'true', calls: 1 }, 'đang chờ so sánh thì nút phải khoá và không gửi request thứ hai');
    await page.waitForTimeout(Math.max(0, 4600 - (Date.now() - clickedAt))); // request chậm hơn 4,5s như mô tả lỗi
    releaseCompare();
    await page.waitForSelector('#cmp:not([hidden])');
    assert.equal(await page.getAttribute('#compare', 'aria-disabled'), 'false'); // xong thì mở lại để so sánh lần khác
    assert.equal(await page.isDisabled('#compare'), false);
    assert.equal(compareCalls, 1);
    assert.deepEqual(errs, []);
  } finally { releaseCompare?.(); await closePage(page); for (const id of ids) rmSync(join(root, 'runs', id), { recursive: true, force: true }); }
});

test('Kết quả chạy ở 390px: hộp Theo dõi lỗi vừa khung nhìn, trang không tràn ngang', async () => {
  const id = '20261210-000004';
  failedRun(id);
  const page = await newPage({ viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true });
  try {
    await openTicketDialog(page, id);
    assert.ok(await page.locator('#tkDlg[open]').count());
    const box = await page.evaluate(() => { const b = document.querySelector('#tkDlg').getBoundingClientRect(); return { l: b.left, r: b.right, t: b.top, b: b.bottom, w: innerWidth, h: innerHeight }; });
    assert.ok(box.l >= 0 && box.r <= box.w + 1 && box.t >= 0 && box.b <= box.h + 1, `hộp tràn khung nhìn ${JSON.stringify(box)}`);
    await page.click('#tkNo');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true, 'trang bị tràn ngang');
  } finally { await closePage(page); rmSync(join(root, 'runs', id), { recursive: true, force: true }); }
});
