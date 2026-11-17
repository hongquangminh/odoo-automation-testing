// Audit 2026-11-15 (frontend): trang thật trong trình duyệt, API giả lập; không gọi Odoo, AI hay kênh thông báo.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

let browser;
const read = (f) => readFileSync(new URL(`../public/${f}`, import.meta.url), 'utf8');
const ICONS = `<script>${read('icons.js')}</script>`; // server chèn icons.js vào <head> (withUi)
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });

const CASE = 'features/default/a.feature';
const baseState = () => ({
  role: 'admin', user: 'admin', aiEnabled: true, running: null, canConfig: true,
  projects: [{ id: 'default', name: 'Test' }], project: { id: 'default', name: 'Test' },
  envs: [{ id: 'dev', name: 'Dev', url: 'https://odoo.example', roles: [] }], env: 'dev',
  tickets: [], cases: [{ path: CASE, app: 'Sales', tags: [], suite: '', mtime: '2026-11-14T00:00:00Z' }], runs: [{ id: '20261114-000000', status: 'passed' }], hist: {}, owners: {},
});
const until = async (f) => { for (let i = 0; i < 300 && !f(); i++) await new Promise((r) => setTimeout(r, 10)); assert.ok(f(), 'timeout'); };

/** Mở trang trong web/public; handle(route, url) trả true nếu đã tự trả lời */
async function openPage(path, handle, state = baseState) {
  const page = await browser.newPage();
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (await handle(route, url)) return;
    if (url.pathname === '/api/state') return route.fulfill({ json: state() });
    if (url.pathname === '/api/ai/last') return route.fulfill({ json: {} });
    const name = url.pathname.slice(1);
    if (['', 'results', 'ai-jobs', 'login'].includes(name)) return route.fulfill({ contentType: 'text/html', body: read(`${name || 'index'}.html`).replace('</head>', () => ICONS + '</head>') });
    if (['nav.js', 'ai.js'].includes(name)) return route.fulfill({ contentType: 'text/javascript', body: read(name) });
    return route.abort();
  });
  await page.goto('http://frontend.test/' + path);
  return page;
}

test('Kịch bản: kết quả AI kiểm tra cũ (mở lại trang, việc còn chạy) đến trễ không ghi đè lần kiểm tra mới', async () => {
  let oldJob;
  const page = await openPage('', async (route, url) => {
    if (url.pathname === '/api/ai/last') { await route.fulfill({ json: { job: { id: 'old', status: 'running', path: CASE } } }); return true; }
    if (url.pathname === '/api/job') { oldJob = route; return true; } // giữ: việc cũ chưa xong
    if (url.pathname === '/api/ai') { await route.fulfill({ json: { summary: 'Kết quả mới', issues: [] } }); return true; }
  });
  try {
    await until(() => oldJob);
    await page.click('#cases [data-ai]');
    await page.waitForFunction(() => document.querySelector('#ai').textContent.includes('Kết quả mới'));
    const late = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/job');
    await oldJob.fulfill({ json: { summary: 'Kết quả cũ', issues: [] } });
    await late;
    await page.evaluate(() => new Promise(requestAnimationFrame));
    const text = await page.innerText('#ai');
    assert.match(text, /Kết quả mới/);
    assert.doesNotMatch(text, /Kết quả cũ/);
  } finally { await page.close(); }
});

test('Kịch bản: bấm đúp "Chạy các file đã chọn" chỉ gửi một lệnh chạy; Xoá hỏi bằng hộp thoại trong trang', async () => {
  const runs = [];
  const page = await openPage('', async (route, url) => {
    if (url.pathname === '/api/run') { runs.push(route); return true; }
  });
  let native = false;
  page.on('dialog', (d) => { native = true; d.dismiss(); });
  try {
    await page.waitForSelector('#run:not([disabled])');
    await page.click('#run');
    await page.click('#run', { force: true }).catch(() => {});
    await until(() => runs.length);
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(runs.length, 1);
    await runs[0].fulfill({ json: { id: 'x' } });
    await page.waitForFunction(() => /Đã bắt đầu chạy/.test(document.querySelector('#msg').textContent));
    await page.click('#cases [data-del]');
    await page.waitForSelector('dialog.qc-dlg[open]');
    assert.match(await page.innerText('dialog.qc-dlg'), /Xoá file/);
    await page.click('dialog.qc-dlg [value=no]');
    assert.equal(native, false, 'không dùng confirm() của trình duyệt');
  } finally { await page.close(); }
});

test('Việc AI: danh sách tự cập nhật (có việc khác đang chạy) không làm mất các ô đã bỏ tick trong kết quả đang xem', async () => {
  const sc = (n) => `  Kịch bản: TC ${n}\n    Khi mở menu "Sales"\n`;
  const result = { summary: 'Có chỗ sửa', issues: [], suggestion: 'x', changes: [{ before: 'head\n' }, { before: sc(1), after: sc(1) + '# sửa\n' }, { before: sc(2), after: sc(2) + '# sửa\n' }] };
  let polls = 0;
  const jobs = () => [
    { id: 'done-1', kind: 'review', status: 'done', path: CASE, file: 'a.feature', by: 'admin', startedAt: '2026-11-14T00:00:00Z', finishedAt: '2026-11-14T00:01:00Z' },
    { id: 'run-2', kind: 'review', status: 'running', path: CASE, file: 'b.feature', by: 'admin', startedAt: '2026-11-14T00:02:00Z', done: polls, total: 3 },
  ];
  const page = await openPage('ai-jobs', async (route, url) => {
    if (url.pathname === '/api/jobs') { polls++; await route.fulfill({ json: { jobs: jobs() } }); return true; }
    if (url.pathname === '/api/job') { await route.fulfill({ json: result }); return true; }
  });
  try {
    await page.click('[data-view="done-1"]');
    await page.waitForSelector('#r-done-1 .pick input', { state: 'attached' });
    await page.click('#r-done-1 > .ai > details > summary');
    await page.locator('#r-done-1 .pick input').first().uncheck();
    const before = polls;
    await page.evaluate(() => load()); // lần tự cập nhật 5 giây
    await until(() => polls > before);
    await page.waitForFunction(() => /\d\/3 phần/.test(document.querySelector('#j-run-2').textContent));
    assert.equal(await page.locator('#r-done-1 .pick input').first().isChecked(), false);
    assert.match(await page.innerText('#r-done-1 .apply'), /1\/2 kịch bản đã chọn/);
  } finally { await page.close(); }
});

test('Kết quả chạy: "Thông báo gốc" đang mở vẫn mở khi trang tự cập nhật', async () => {
  let n = 0;
  const run = (k) => ({ id: '20261114-000000', projectId: 'default', envId: 'dev', envName: 'Dev', startedAt: '2026-11-14T00:00:00Z', status: 'failed', files: [CASE], stats: { passed: 0, failed: 1 }, note: `lần ${k}`,
    tests: [{ title: 'TC 1', file: CASE, status: 'failed', error: 'Không thấy nút', raw: 'Error: chi tiết', step: 'Khi bấm nút "Lưu"' }] });
  const page = await openPage('results?run=20261114-000000', async () => false, () => ({ ...baseState(), runs: [run(++n)] }));
  try {
    await page.waitForSelector('[data-raw] summary');
    await page.click('[data-raw] summary');
    const seen = n;
    await page.evaluate(() => refresh());
    await until(() => n > seen);
    await page.evaluate(() => new Promise(requestAnimationFrame));
    assert.equal(await page.$eval('[data-raw]', (d) => d.open), true);
  } finally { await page.close(); }
});

test('Đăng nhập: proxy trả trang lỗi HTML thì nút mở lại và báo bằng lời', async () => {
  const page = await openPage('login', async (route, url) => {
    if (url.pathname === '/api/login') { await route.fulfill({ status: 502, contentType: 'text/html', body: '<html>Bad gateway</html>' }); return true; }
  });
  try {
    await page.fill('#user', 'qc'); await page.fill('#password', 'x');
    await page.click('button[type=submit]');
    await page.waitForFunction(() => document.querySelector('#msg').textContent);
    assert.match(await page.innerText('#msg'), /HTTP 502/);
    assert.equal(await page.isEnabled('button[type=submit]'), true);
    assert.equal(await page.innerText('button[type=submit]'), 'Đăng nhập');
  } finally { await page.close(); }
});
