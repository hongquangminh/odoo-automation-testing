// npm run test:web — chạy server thật trên bản sao tạm của repo (dữ liệu giả), nên cần Chromium: npx playwright install chromium
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { chromium } from '@playwright/test';

const SRC = resolve(import.meta.dirname, '..');
const PORT = 18000 + (process.pid % 1000);
const BASE = `http://localhost:${PORT}`;
const FEATURE = (name) => `# language: vi\nTính năng: ${name}\n\n  Kịch bản: ${name}\n    * mở menu "Sales > Orders"\n`;
let root, server, cookie, browser;
const TEST_PW = randomBytes(9).toString('hex'); // mật khẩu giả cho tài khoản thử, sinh mới mỗi lần chạy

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

  server = spawn('node', ['web/server.mjs'], { cwd: root, env: { ...process.env, ODOO_URL: '', ODOO19E_URL: '', AI_API_KEY: 'khoa-gia', PORT, WEB_PASSWORD: 'x', ADMIN_PASSWORD: 'y', SECRET_KEY: 'z' }, stdio: ['ignore', 'pipe', 'inherit'] });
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

const newPage = async () => { browser ??= await chromium.launch(); return (await browser.newContext({ extraHTTPHeaders: { cookie } })).newPage(); };

test('Chọn tất cả sau khi lọc chỉ chạy file đang hiển thị', async () => {
  const page = await newPage();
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

test('Cấu hình: đổi form môi trường khi còn thay đổi chưa lưu thì hỏi, không mất nội dung', async () => {
  for (const name of ['UAT', 'Dev']) await fetch(`${BASE}/api/admin/env`, { method: 'POST', headers: { cookie }, body: JSON.stringify({ name, url: 'https://odoo.example', user: 'qc', password: 'p' }) });
  const page = await newPage();
  await page.goto(BASE + '/settings#env');
  const edit = (name) => page.locator('#envs [data-id]', { hasText: name }).locator('[data-act=edit]').first();
  await edit('UAT').click();
  await page.fill('#eName', 'Nội dung chưa lưu');
  await edit('Dev').click();
  await page.waitForSelector('#dlg[open]');
  await page.click('#dlgNo'); // ở lại
  assert.equal(await page.inputValue('#eName'), 'Nội dung chưa lưu');
  await edit('Dev').click();
  await page.click('#dlgYes'); // bỏ thay đổi
  await page.waitForFunction(() => document.querySelector('#eName')?.value === 'Dev'); // form vẽ lại sau khi hộp thoại đóng
});

test('Tài khoản: mất mạng khi lưu thì báo lỗi và nút Lưu mở lại', async () => {
  const page = await newPage();
  await page.route('**/api/admin/users', (r) => (r.request().method() === 'POST' ? r.abort() : r.continue()));
  await page.goto(BASE + '/accounts');
  await page.fill('#uName', 'qc-moi');
  await page.fill('#uPass', TEST_PW);
  await page.click('#fu button[type=submit]');
  await page.waitForFunction(() => document.querySelector('#toast').textContent);
  assert.match(await page.innerText('#toast'), /Không kết nối được/);
  assert.equal(await page.$eval('#fu button[type=submit]', (b) => b.disabled), false);
  assert.equal(await page.inputValue('#uName'), 'qc-moi');
});

test('Tài khoản: xoá Admin dự án cảnh báo mất dự án riêng', async () => {
  await fetch(`${BASE}/api/admin/users`, { method: 'POST', headers: { cookie }, body: JSON.stringify({ user: 'ad-du-an', password: TEST_PW, own: true }) });
  const page = await newPage();
  await page.goto(BASE + '/accounts');
  await page.click('[data-del="ad-du-an"]');
  assert.match(await page.innerText('#dlgText'), /dự án riêng của họ bị xoá luôn/);
  await page.click('#dlgNo');
});

test('Cấu hình: chỉ xoá một vai trò Odoo cũng là thay đổi chưa lưu', async () => {
  await fetch(`${BASE}/api/admin/env`, { method: 'POST', headers: { cookie }, body: JSON.stringify({ name: 'Co-vai-tro', url: 'https://odoo.example', user: 'qc', password: TEST_PW, roles: [{ name: 'Ke toan', user: 'ke', password: TEST_PW }] }) });
  const page = await newPage();
  await page.goto(BASE + '/settings#env');
  await page.locator('#envs [data-id]', { hasText: 'Co-vai-tro' }).locator('[data-act=edit]').first().click();
  await page.click('[data-act=delRole]');
  assert.equal(await page.isVisible('#dirtyBadge'), true);
  await page.click('[data-tab=ai]');
  await page.waitForSelector('#dlg[open]');
  await page.click('#dlgNo'); // ở lại: form vẫn không có vai trò
  assert.equal(await page.locator('#roles .role').count(), 0);
  await page.click('[data-tab=ai]');
  await page.click('#dlgYes'); // bỏ thay đổi: về cấu hình đã lưu
  await page.click('[data-tab=env]');
  await page.locator('#envs [data-id]', { hasText: 'Co-vai-tro' }).locator('[data-act=edit]').first().click();
  assert.equal(await page.locator('#roles .role').count(), 1);
});

test('Sinh AI: phải tích đã xem cảnh báo mới lưu được, ghi đè hỏi trong trang, không tự chạy', async () => {
  const page = await newPage();
  let runs = 0;
  await page.route('**/api/run?**', (r) => (runs++, r.abort()));
  await page.route('**/api/generate?**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ summary: 'Sinh 1 kịch bản', notes: ['Bước gửi email để Bỏ qua'], warnings: ['Không thấy menu "Sales > Abc"'], feature: FEATURE('AI'), file: 'bao-gia.txt', menusKnown: true }) }));
  await page.goto(BASE + '/generate');
  await page.fill('#paste', 'TC-01 Tạo báo giá');
  await page.click('#gen');
  await page.waitForSelector('#out:not([hidden])');
  assert.match(await page.innerText('#source'), /nội dung bạn dán/);
  assert.equal(await page.isDisabled('#save'), true);
  assert.match(await page.innerText('#todo'), /Còn 2 mục/);
  await page.check('[data-seen] >> nth=0');
  assert.equal(await page.isDisabled('#save'), true);
  await page.check('[data-seen] >> nth=1');
  assert.equal(await page.isDisabled('#save'), false);
  await page.fill('#name', 'sinh-ai-test');
  await page.click('#save');
  await page.waitForFunction(() => document.querySelector('#state').textContent.includes('Đã lưu'));
  await page.click('#save'); // file đã có → hỏi ghi đè
  await page.waitForSelector('#dlg[open]');
  await page.click('#dlgNo');
  assert.equal(await page.innerText('#state'), 'Đã lưu vào dự án');
  await page.fill('#text', FEATURE('AI sửa')); // sửa sau khi lưu → lại là bản nháp
  assert.equal(await page.innerText('#state'), 'Bản nháp, chưa lưu');
  assert.equal(runs, 0);
});

const aiDraft = async (page) => {
  await page.route('**/api/generate?**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ summary: 'Sinh 1 kịch bản', notes: [], warnings: [], feature: FEATURE('AI'), file: 'bao-gia.txt', menusKnown: true }) }));
  await page.goto(BASE + '/generate');
  await page.fill('#paste', 'TC-01');
  await page.click('#gen');
  await page.waitForSelector('#out:not([hidden])');
  await page.fill('#name', 'sinh-ai-cham');
};

test('Sinh AI: sửa tiếp trong lúc chờ lưu thì không báo Đã lưu cho bản đã sửa', async () => {
  const page = await newPage();
  await aiDraft(page);
  let release; const gate = new Promise((ok) => (release = ok));
  let sent;
  await page.route('**/api/save?**', async (r) => { sent = r.request().postData(); await gate; await r.continue(); });
  await page.click('#save');
  while (sent === undefined) await page.waitForTimeout(50);
  await page.fill('#text', FEATURE('AI bản B'));
  release();
  await page.waitForFunction(() => document.querySelector('#msg').textContent.includes('Đã lưu bản trước'));
  assert.match(sent, /Tính năng: AI\n/);
  assert.equal(await page.innerText('#state'), 'Bản nháp, chưa lưu');
});

test('Sinh AI: kiểm tra file đã có bị lỗi 500 thì không lưu', async () => {
  const page = await newPage();
  await aiDraft(page);
  let saves = 0;
  await page.route('**/api/file?**', (r) => r.fulfill({ status: 500, body: 'lỗi' }));
  await page.route('**/api/save?**', (r) => (saves++, r.abort()));
  await page.click('#save');
  await page.waitForFunction(() => document.querySelector('#msg').textContent.includes('không kiểm tra được file đã có'));
  assert.equal(saves, 0);
  assert.equal(await page.innerText('#state'), 'Bản nháp, chưa lưu');
});

test('So sánh run và chạy lại lỗi: API kiểm tra đúng dự án, môi trường, trạng thái', async () => {
  const run = (id, over) => { mkdirSync(join(root, 'runs', id), { recursive: true }); meta(id, over); };
  const T = (title, status) => ({ file: 'features/default/kho/a.feature', title, status, step: 'Bấm OK', error: 'x' });
  run('20261101-000001', { envId: 'e1', envName: 'UAT', startedAt: '2026-11-01T00:00:01Z', tests: [T('A', 'passed'), T('B', 'failed')], status: 'failed' });
  run('20261101-000002', { envId: 'e1', envName: 'UAT', startedAt: '2026-11-01T00:00:02Z', tests: [T('A', 'failed'), T('B', 'passed')], status: 'failed' });
  run('20261101-000003', { envId: 'e2', envName: 'Dev', startedAt: '2026-11-01T00:00:03Z' });
  run('20261101-000004', { envId: 'e1', envName: 'UAT', startedAt: '2026-11-01T00:00:04Z', status: 'running', tests: undefined });
  // truyền ngược thứ tự vẫn so cũ → mới
  const ok = (await get('/api/compare?a=20261101-000002&b=20261101-000001')).body;
  assert.equal(ok.older.id, '20261101-000001');
  assert.deepEqual([ok.new.map((x) => x.title), ok.fixed.map((x) => x.title)], [['A'], ['B']]);
  assert.equal((await get('/api/compare?a=20261101-000001&b=20261101-000003')).status, 400); // khác môi trường
  assert.equal((await get('/api/compare?a=20261101-000001&b=20261101-000004')).status, 400); // đang chạy
  assert.equal((await get('/api/compare?a=20261101-000001&b=20261101-000001')).status, 400); // cùng 1 lần
  assert.equal((await get('/api/compare?a=20260901-000000&b=20261101-000001')).status, 400); // dự án khác
  const retry = (id) => fetch(`${BASE}/api/run?retry=${id}`, { method: 'POST', headers: { cookie } });
  assert.equal((await retry('20261101-000004')).status, 404); // chưa xong
  assert.equal((await retry('20260901-000000')).status, 404); // dự án khác
  assert.equal((await retry('20261101-000003')).status, 400); // không có lỗi / môi trường e2 đã xoá
});

test('Kết quả chạy: chọn 2 lần để so sánh, nút Chạy lại lỗi hỏi xác nhận', async () => {
  const page = await newPage();
  await page.route('**/api/run?retry=**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{"id":"x","files":1,"gone":0}' }));
  await page.goto(BASE + '/results');
  await page.waitForSelector('#runs input[data-pick]');
  assert.equal(await page.isDisabled('#compare'), true);
  await page.check('[data-pick="20261101-000001"]');
  await page.check('[data-pick="20261101-000002"]');
  assert.equal(await page.isDisabled('#compare'), false);
  await page.click('#compare');
  await page.waitForSelector('#cmp:not([hidden])');
  assert.match(await page.innerText('#cmp'), /Lỗi mới 1/);
  assert.match(await page.innerText('#cmp'), /Đã hết lỗi 1/);
  await page.click('[data-retry="20261101-000002"]');
  await page.waitForSelector('#dlg[open]');
  assert.match(await page.innerText('#dlgTitle'), /Chạy lại 1 file lỗi/);
  await page.click('#dlgYes');
  await page.waitForFunction(() => document.querySelector('#msg').textContent.includes('Đã bắt đầu chạy lại 1 file'));
});

test('Kết quả chạy: mất mạng khi So sánh hoặc Chạy lại thì báo lỗi, không văng lỗi trang', async () => {
  const page = await newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  await page.route('**/api/compare?**', (r) => r.abort());
  await page.route('**/api/run?retry=**', (r) => r.abort());
  await page.goto(BASE + '/results');
  await page.waitForSelector('#runs input[data-pick]');
  await page.check('[data-pick="20261101-000001"]');
  await page.check('[data-pick="20261101-000002"]');
  await page.click('#compare');
  await page.waitForFunction(() => document.querySelector('#msg').textContent.includes('Không kết nối được máy chủ'));
  assert.equal(await page.isDisabled('#compare'), false); // mở lại để thử lại
  await page.click('[data-retry="20261101-000002"]');
  await page.click('#dlgYes');
  await page.waitForFunction(() => document.querySelector('#msg').textContent.includes('Lần chạy lại có thể đã bắt đầu'));
  assert.deepEqual(errs, []);
});

test('Kịch bản: lưu, áp dụng và xoá bộ lọc đã lưu, riêng theo dự án', async () => {
  const page = await newPage();
  await page.goto(BASE + '/');
  await page.waitForSelector('#cases input[data-name]');
  const total = await page.locator('#cases input[data-name]').count();
  assert.ok(total > 1);
  assert.equal(await page.isVisible('#delFilter'), false); // chưa chọn bộ lọc nào thì không có nút Xoá
  await page.click('#saveFilter'); // chưa có điều kiện lọc
  assert.match(await page.innerText('#msg'), /Chưa có điều kiện lọc/);
  await page.fill('#q', 'ban-hang');
  await page.selectOption('#fres', 'none');
  await page.click('#saveFilter');
  await page.fill('#dlgInput', 'Bán hàng chưa chạy');
  await page.click('#dlgYes');
  await page.waitForFunction(() => document.querySelector('#msg').textContent.includes('Đã lưu bộ lọc'));
  const raw = await page.evaluate(() => Object.entries(localStorage).filter(([k]) => k.startsWith('qc_filters:')));
  assert.equal(raw.length, 1);
  assert.deepEqual(JSON.parse(raw[0][1]), [{ name: 'Bán hàng chưa chạy', q: 'ban-hang', app: '', tag: '', suite: '', fres: 'none' }]);
  // tải lại: bộ lọc còn, chọn thì áp dụng điều kiện
  await page.reload();
  await page.waitForSelector('#cases input[data-name]');
  assert.equal(await page.locator('#cases input[data-name]').count(), total);
  await page.selectOption('#saved', 'Bán hàng chưa chạy');
  assert.equal(await page.inputValue('#q'), 'ban-hang');
  assert.equal(await page.isVisible('#delFilter'), true);
  assert.equal(await page.locator('#cases input[data-name]').count(), 1);
  // đổi sang dự án khác: không thấy bộ lọc của dự án này
  const other = (await (await fetch(`${BASE}/api/admin/projects`, { method: 'POST', headers: { cookie }, body: JSON.stringify({ name: 'Dự án lọc' }) })).json()).id;
  await page.evaluate((id) => localStorage.setItem('qc_project', id), other);
  await page.reload();
  await page.waitForSelector('#saved');
  assert.equal(await page.locator('#saved option').count(), 1);
  await page.evaluate(() => localStorage.setItem('qc_project', 'default'));
  await page.reload();
  await page.waitForSelector('#cases input[data-name]');
  await page.selectOption('#saved', 'Bán hàng chưa chạy');
  await page.click('#delFilter');
  await page.click('#dlgYes');
  await page.waitForFunction(() => document.querySelector('#msg').textContent.includes('Đã xoá bộ lọc'));
  assert.equal(await page.locator('#saved option').count(), 1);
});

test('Bộ lọc đã lưu: lưu ở tab này không làm mất bộ lọc vừa lưu ở tab khác', async () => {
  const save = async (page, name, q) => {
    await page.fill('#q', q);
    await page.click('#saveFilter');
    await page.fill('#dlgInput', name);
  };
  const a = await newPage();
  await a.goto(BASE + '/');
  await a.waitForSelector('#cases input[data-name]');
  await save(a, 'Từ tab A', 'kho');
  const b = await a.context().newPage(); // cùng trình duyệt → cùng localStorage
  await b.goto(BASE + '/');
  await b.waitForSelector('#cases input[data-name]');
  await save(b, 'Từ tab B', 'mua');
  await b.click('#dlgYes');
  await b.waitForFunction(() => document.querySelector('#msg').textContent.includes('Đã lưu bộ lọc'));
  await a.click('#dlgYes'); // tab A xác nhận sau khi tab B đã ghi
  await a.waitForFunction(() => document.querySelector('#msg').textContent.includes('Đã lưu bộ lọc'));
  const names = await a.evaluate(() => Object.entries(localStorage).filter(([k]) => k.startsWith('qc_filters:')).flatMap(([, v]) => JSON.parse(v).map((f) => f.name)));
  assert.ok(names.includes('Từ tab A') && names.includes('Từ tab B'), names.join());
});

test('Kịch bản: lọc theo tag, lưu vào bộ lọc; tag không còn thì báo và bỏ điều kiện đó', async () => {
  const file = join(root, 'features/default/kho/co-tag.feature');
  writeFileSync(file, FEATURE('Có tag').replace('Tính năng', '@smoke\nTính năng'));
  try {
    const page = await newPage();
    await page.goto(BASE + '/');
    await page.waitForSelector('#cases input[data-name]');
    const total = await page.locator('#cases input[data-name]').count();
    assert.ok(total > 1);
    await page.selectOption('#ftag', 'smoke');
    assert.equal(await page.locator('#cases input[data-name]').count(), 1);
    await page.click('#saveFilter'); // chỉ chọn tag cũng là một điều kiện lọc
    await page.fill('#dlgInput', 'Smoke');
    await page.click('#dlgYes');
    await page.waitForFunction(() => document.querySelector('#msg').textContent.includes('Đã lưu bộ lọc'));
    await page.selectOption('#ftag', '');
    await page.selectOption('#saved', 'Smoke'); // áp dụng lại: khôi phục đúng tag
    assert.equal(await page.inputValue('#ftag'), 'smoke');
    assert.equal(await page.locator('#cases input[data-name]').count(), 1);
    // bộ lọc lưu từ bản cũ (không có trường tag) vẫn áp dụng được, không báo lỗi
    await page.evaluate(() => { const k = Object.keys(localStorage).find((x) => x.startsWith('qc_filters:')); localStorage.setItem(k, JSON.stringify([{ name: 'Bản cũ', q: 'kho', app: '', fres: '' }])); });
    await page.reload();
    await page.waitForSelector('#cases input[data-name]');
    await page.selectOption('#ftag', 'smoke');
    await page.selectOption('#saved', 'Bản cũ');
    assert.equal(await page.inputValue('#ftag'), '');
    assert.equal(await page.inputValue('#q'), 'kho');
    assert.equal(await page.innerText('#msg'), '');
    await page.evaluate(() => { const k = Object.keys(localStorage).find((x) => x.startsWith('qc_filters:')); localStorage.setItem(k, JSON.stringify([{ name: 'Smoke', q: '', app: '', tag: 'smoke', fres: '' }])); });
    await page.reload();
    await page.waitForSelector('#cases input[data-name]');
    // xoá file có tag: bộ lọc còn nhưng tag không còn trong dự án
    rmSync(file);
    await page.reload();
    await page.waitForSelector('#cases input[data-name]');
    await page.selectOption('#saved', 'Smoke');
    assert.match(await page.innerText('#msg'), /tag @smoke không còn/);
    assert.equal(await page.locator('#cases input[data-name]').count(), total - 1);
  } finally { rmSync(file, { force: true }); }
});

test('Kịch bản: lọc theo bộ kịch bản (Tính năng của file), lưu vào bộ lọc; bộ không còn thì báo', async () => {
  const file = join(root, 'features/default/kho/bo-rieng.feature');
  writeFileSync(file, FEATURE('Bộ riêng'));
  try {
    const page = await newPage();
    await page.goto(BASE + '/');
    await page.waitForSelector('#cases input[data-name]');
    const total = await page.locator('#cases input[data-name]').count();
    const opts = await page.$$eval('#fsuite option', (o) => o.map((x) => x.textContent));
    assert.equal(opts[0], 'Mọi bộ kịch bản');
    for (const name of ['Bán hàng', 'Bộ riêng', 'Kho']) assert.ok(opts.includes(name), name); // các test trước có thể để lại file khác
    await page.selectOption('#fsuite', 'Bộ riêng');
    assert.equal(await page.locator('#cases input[data-name]').count(), 1);
    assert.match(await page.innerText('#cases'), /bo-rieng\.feature/);
    await page.click('#saveFilter'); // chỉ chọn bộ kịch bản cũng là một điều kiện lọc
    await page.fill('#dlgInput', 'Bộ riêng');
    await page.click('#dlgYes');
    await page.waitForFunction(() => document.querySelector('#msg').textContent.includes('Đã lưu bộ lọc'));
    assert.equal(await page.evaluate(() => JSON.parse(Object.entries(localStorage).find(([k]) => k.startsWith('qc_filters:'))[1])[0].suite), 'Bộ riêng');
    await page.selectOption('#fsuite', '');
    assert.equal(await page.locator('#cases input[data-name]').count(), total);
    await page.selectOption('#saved', 'Bộ riêng'); // áp dụng lại: khôi phục đúng bộ
    assert.equal(await page.inputValue('#fsuite'), 'Bộ riêng');
    assert.equal(await page.locator('#cases input[data-name]').count(), 1);
    // đổi tay một ô lọc thì không còn là bộ lọc đã lưu
    await page.selectOption('#fsuite', 'Kho');
    assert.equal(await page.inputValue('#saved'), '');
    // xoá file: bộ không còn trong dự án, bộ lọc còn nhưng bỏ điều kiện đó
    rmSync(file);
    await page.reload();
    await page.waitForSelector('#cases input[data-name]');
    await page.selectOption('#saved', 'Bộ riêng');
    assert.match(await page.innerText('#msg'), /bộ kịch bản "Bộ riêng" không còn/);
    assert.equal(await page.locator('#cases input[data-name]').count(), total - 1);
  } finally { rmSync(file, { force: true }); }
});

/** Dựng 3 lần chạy (cũ → mới) của file ban-hang/a.feature: A đạt→đạt→lỗi (mới), R lỗi ×3 (lặp lại), N chỉ có ở lần mới nhất (chưa đủ lịch sử) */
function seedTrend() {
  const file = 'features/default/ban-hang/xu-huong.feature'; // file riêng để không lẫn với lần chạy của test khác
  const plan = [[3, { A: 'passed', R: 'failed' }], [2, { A: 'passed', R: 'failed' }], [1, { A: 'failed', R: 'failed', N: 'failed' }]];
  return plan.map(([hoursAgo, st]) => {
    const at = new Date(Date.now() - hoursAgo * 3600e3), id = at.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
    mkdirSync(join(root, 'runs', id), { recursive: true });
    const tests = Object.entries(st).map(([title, status]) => ({ file, title, tags: [], status, ...(status === 'failed' && { step: 'Khi bấm nút "Save"', error: `Lỗi mẫu ${title}` }) }));
    meta(id, { startedAt: at.toISOString(), finishedAt: at.toISOString(), status: 'failed', files: [file], tests, stats: { passed: tests.filter((t) => t.status === 'passed').length, failed: tests.filter((t) => t.status === 'failed').length } });
    return id;
  });
}

test('Tổng quan: lỗi mới / lặp lại / chưa đủ lịch sử, và lịch thất bại chỉ dẫn tới cấu hình khi có quyền', async () => {
  const ids = seedTrend();
  try {
    const { body } = await get('/api/dashboard?env=all&days=30');
    assert.deepEqual(body.failing.filter((t) => t.file.endsWith('xu-huong.feature')).map((t) => [t.title, t.trend, t.streak]), [['A', 'new', 1], ['N', 'unknown', 1], ['R', 'repeat', 3]]);
    assert.deepEqual(body.failedSchedules, []); // chưa có lịch nào thất bại
    const stub = (canConfig) => async (page) => {
      await page.route('**/api/dashboard*', async (r) => { const d = await (await r.fetch()).json(); await r.fulfill({ json: { ...d, failedSchedules: [{ id: 's1', name: 'Smoke hằng đêm', envName: 'UAT', at: new Date().toISOString(), note: 'Không có kịch bản nào gắn tag @smoke' }] } }); });
      await page.route('**/api/state', async (r) => { const d = await (await r.fetch()).json(); await r.fulfill({ json: { ...d, canConfig } }); });
    };
    const admin = await newPage();
    await stub(true)(admin);
    await admin.goto(BASE + '/dashboard');
    await admin.waitForSelector('.todo-row');
    await admin.selectOption('#env', 'all'); // lần chạy dựng sẵn có envId riêng
    await admin.waitForSelector('.todo .status:has-text("Lỗi mới")');
    const todo = await admin.innerText('.todo');
    assert.match(todo, /Lỗi mới/);
    assert.match(todo, /Lỗi lặp lại · 3 lần liên tiếp/);
    assert.match(todo, /Chưa đủ lịch sử trong khoảng này/); // N: không khẳng định là mới
    assert.match(todo, /Lịch thất bại[\s\S]*Smoke hằng đêm/);
    assert.equal(await admin.getAttribute('.todo a[href="settings#schedule"]', 'class'), 'btn alt');
    const user = await newPage();
    await stub(false)(user);
    await user.goto(BASE + '/dashboard');
    await user.waitForSelector('.todo-row');
    await user.selectOption('#env', 'all');
    await user.waitForSelector('.todo .status:has-text("Lỗi mới")');
    assert.equal(await user.locator('.todo a[href="settings#schedule"]').count(), 0);
    assert.match(await user.innerText('.todo'), /Liên hệ admin/);
  } finally { for (const id of ids) rmSync(join(root, 'runs', id), { recursive: true, force: true }); }
});

test('Ticket: API chỉ nhận link http/https, gắn theo môi trường + kịch bản, xoá môi trường thì mất link', async () => {
  const post = async (body) => { const r = await fetch(`${BASE}/api/ticket`, { method: 'POST', headers: { cookie }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json() }; };
  const envs = async () => (await get('/api/state')).body.envs;
  await fetch(`${BASE}/api/admin/env`, { method: 'POST', headers: { cookie }, body: JSON.stringify({ name: 'Env-tam', url: 'https://odoo.example', user: 'qc', password: TEST_PW }) });
  const envId = (await envs()).find((e) => e.name === 'Env-tam').id;
  const base = { envId, file: 'features/default/ban-hang/a.feature', title: 'Kịch bản X' };
  for (const url of ['javascript:alert(1)', 'ftp://t.example/1', 'https://u:p@t.example/1', 'khong-phai-link', `https://t.example/${'a'.repeat(500)}`]) {
    assert.equal((await post({ ...base, url })).status, 400, url);
  }
  assert.equal((await post({ ...base, envId: 'khong-co', url: 'https://t.example/1' })).status, 400);
  assert.equal((await post({ envId, url: 'https://t.example/1' })).status, 400); // thiếu kịch bản
  assert.equal((await post({ ...base, url: ' https://t.example/QC-1 ' })).status, 200);
  assert.equal((await post({ ...base, title: 'Kịch bản Y', url: 'http://t.example/QC-2' })).status, 200);
  const list = async () => (await get('/api/state')).body.tickets.filter((t) => t.envId === envId);
  assert.deepEqual((await list()).map((t) => [t.title, t.url]), [['Kịch bản X', 'https://t.example/QC-1'], ['Kịch bản Y', 'http://t.example/QC-2']]);
  await post({ ...base, url: 'https://t.example/QC-3' }); // gắn lại thì thay link cũ, không thêm dòng
  assert.deepEqual((await list()).map((t) => t.url).sort(), ['http://t.example/QC-2', 'https://t.example/QC-3']);
  await post({ ...base, url: '' }); // link trống = gỡ
  assert.deepEqual((await list()).map((t) => t.title), ['Kịch bản Y']);
  await fetch(`${BASE}/api/admin/env/delete`, { method: 'POST', headers: { cookie }, body: JSON.stringify({ id: envId }) });
  assert.deepEqual(await list(), []);
});

test('Kết quả chạy: gắn ticket cho kịch bản lỗi, link dùng lại ở lần chạy khác; chi tiết chiếm cả bề ngang bảng', async () => {
  const envId = (await get('/api/state')).body.envs.find((e) => e.name === 'UAT').id;
  const file = 'features/default/ban-hang/a.feature';
  const ids = ['20261201-000001', '20261201-000002'];
  ids.forEach((id, i) => {
    mkdirSync(join(root, 'runs', id), { recursive: true });
    const tests = [{ file, title: 'Ticket A', tags: [], status: 'failed', step: 'Khi bấm nút "Save"', error: 'Không bấm được nút Save', raw: 'x' }, { file, title: 'Ticket B', tags: [], status: 'passed' }];
    meta(id, { envId, envName: 'UAT', startedAt: `2026-12-01T00:00:0${i}Z`, status: 'failed', files: [file], tests, stats: { passed: 1, failed: 1 } });
  });
  try {
    const page = await newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(e.message));
    await page.goto(BASE + '/results');
    await page.waitForSelector(`#r-${ids[1]}`);
    assert.equal(await page.locator('tr.detail').count(), 0); // chưa mở thì không có chi tiết
    await page.click(`[data-open="${ids[1]}"]`);
    assert.equal(await page.getAttribute(`[data-open="${ids[1]}"]`, 'aria-expanded'), 'true');
    // dòng chi tiết trải hết bề ngang bảng; ô Kết quả không bị bóp hẹp
    const w = await page.evaluate(() => ({ table: document.querySelector('#runs').closest('table').getBoundingClientRect().width, detail: document.querySelector('tr.detail td').getBoundingClientRect().width, result: document.querySelector('#runs tr:not(.detail) td:nth-child(5)').getBoundingClientRect().width }));
    assert.ok(w.detail >= w.table - 2, JSON.stringify(w));
    assert.ok(w.result >= 170, JSON.stringify(w));
    await page.click(`tr[data-detail="${ids[1]}"] [data-tk]`);
    const text = () => page.inputValue('#tkText');
    assert.match(await text(), /Lỗi kịch bản: Ticket A\n.*\nDự án: .*\nMôi trường: UAT\n/);
    assert.match(await text(), new RegExp(`Xem kết quả: ${BASE}/results\\?run=${ids[1]}`));
    assert.match(await text(), /Ticket: chưa gắn/);
    // link sai: báo lỗi trong hộp, hộp vẫn mở
    await page.fill('#tkUrl', 'javascript:alert(1)');
    await page.click('#tkSave');
    await page.waitForFunction(() => document.querySelector('#tkMsg').textContent.includes('http'));
    assert.equal(await page.evaluate(() => document.querySelector('#tkDlg').open), true);
    // sao chép: có quyền thì ghi đúng tóm tắt, không có quyền thì chọn sẵn chữ và hướng dẫn Ctrl+C
    await page.evaluate(() => { window.copied = null; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: (t) => (window.copied = t, Promise.resolve()) } }); });
    await page.fill('#tkUrl', 'https://tracker.example.com/QC-9');
    assert.match(await text(), /Ticket: https:\/\/tracker\.example\.com\/QC-9/);
    await page.click('#tkCopy');
    await page.waitForFunction(() => document.querySelector('#tkMsg').textContent.includes('Đã sao chép'));
    assert.equal(await page.evaluate(() => window.copied), await text());
    await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: () => Promise.reject(new Error('chặn')) } }));
    await page.click('#tkCopy');
    await page.waitForFunction(() => document.querySelector('#tkMsg').textContent.includes('Ctrl+C'));
    await page.press('#tkUrl', 'Enter'); // Enter trong ô link = Lưu
    await page.waitForFunction(() => !document.querySelector('#tkDlg').open);
    await page.waitForFunction(() => document.querySelector('#msg').textContent.includes('Đã lưu link ticket'));
    assert.equal(await page.getAttribute(`tr[data-detail="${ids[1]}"] .tk a`, 'href'), 'https://tracker.example.com/QC-9');
    assert.equal(await page.getAttribute(`tr[data-detail="${ids[1]}"] .tk a`, 'rel'), 'noopener noreferrer');
    // lần chạy khác, cùng môi trường + kịch bản: dùng lại link; tải lại trang vẫn còn
    await page.reload();
    await page.waitForSelector(`#r-${ids[0]}`);
    await page.click(`[data-open="${ids[0]}"]`);
    assert.equal(await page.getAttribute(`tr[data-detail="${ids[0]}"] .tk a`, 'href'), 'https://tracker.example.com/QC-9');
    // gỡ link
    await page.click(`tr[data-detail="${ids[0]}"] [data-tk]`);
    assert.match(await page.inputValue('#tkUrl'), /QC-9/);
    await page.click('#tkDel');
    await page.waitForFunction(() => document.querySelector('#msg').textContent.includes('Đã gỡ link ticket'));
    assert.equal(await page.locator(`tr[data-detail="${ids[0]}"] .tk a`).count(), 0);
    assert.equal(await page.locator('#tkDel').isVisible(), false);
    assert.deepEqual(errs, []);
  } finally { for (const id of ids) rmSync(join(root, 'runs', id), { recursive: true, force: true }); }
});

test('Ticket: hiện ở Tổng quan (kịch bản đang lỗi) và trong cột Ticket của file Excel', async () => {
  const envId = (await get('/api/state')).body.envs.find((e) => e.name === 'UAT').id;
  const file = 'features/default/ban-hang/a.feature', id = '20261202-000001';
  mkdirSync(join(root, 'runs', id), { recursive: true });
  const err = (title) => ({ file, title, tags: [], status: 'failed', step: 'Khi bấm nút "Save"', error: `Lỗi ${title}` });
  meta(id, { envId, envName: 'UAT', startedAt: '2026-12-02T00:00:00Z', finishedAt: '2026-12-02T00:00:00Z', status: 'failed', files: [file], tests: [err('Có ticket'), err('Chưa ticket')], stats: { passed: 0, failed: 2 } });
  try {
    await fetch(`${BASE}/api/ticket`, { method: 'POST', headers: { cookie }, body: JSON.stringify({ envId, file, title: 'Có ticket', url: 'https://tracker.example.com/QC-7' }) });
    const { body } = await get(`/api/dashboard?env=${envId}&days=30`);
    const mine = body.failing.filter((t) => t.runId === id);
    assert.deepEqual(mine.map((t) => [t.title, t.envId, t.ticket]).sort(), [['Chưa ticket', envId, undefined], ['Có ticket', envId, 'https://tracker.example.com/QC-7']]);
    const page = await newPage();
    await page.goto(BASE + '/dashboard');
    await page.waitForSelector('.todo-row');
    await page.selectOption('#env', envId);
    await page.waitForSelector('.todo a[href="https://tracker.example.com/QC-7"]');
    assert.equal(await page.getAttribute('.todo a[href="https://tracker.example.com/QC-7"]', 'rel'), 'noopener noreferrer');
    assert.match(await page.innerText('.todo'), /Chưa có ticket/);
    assert.equal(await page.locator('table a[href="https://tracker.example.com/QC-7"]').count(), 1); // cả bảng "Kịch bản đang lỗi"
    // Excel của chính lần chạy này
    const r = await fetch(`${BASE}/api/export?run=${id}`, { headers: { cookie } });
    const { default: ExcelJS } = await import('exceljs');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.from(await r.arrayBuffer()));
    const rows = wb.getWorksheet('Kịch bản').getSheetValues().slice(2).map((x) => [x[6], x[11]?.hyperlink ?? x[11]]);
    assert.deepEqual(rows.sort(), [['Chưa ticket', ''], ['Có ticket', 'https://tracker.example.com/QC-7']]);
  } finally { rmSync(join(root, 'runs', id), { recursive: true, force: true }); }
});

test('Điện thoại 390px: nút và bảng không bị cắt ở Tài khoản hệ thống, Tổng quan, Cấu hình', async () => {
  browser ??= await chromium.launch();
  const page = await (await browser.newContext({ extraHTTPHeaders: { cookie }, viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true })).newPage();
  const inView = (sel) => page.$$eval(sel, (els) => els.map((e) => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth + 1; }));
  await fetch(`${BASE}/api/admin/users`, { method: 'POST', headers: { cookie }, body: JSON.stringify({ user: 'qc-di-dong', password: TEST_PW }) });
  await page.goto(BASE + '/accounts');
  await page.waitForSelector('[data-pw]');
  assert.ok((await inView('[data-pw], [data-del]')).every(Boolean)); // Đổi mật khẩu / Xoá nằm trong khung nhìn, không phải cuộn ngang
  // Tổng quan: mọi bảng vừa bề ngang, nút Xem báo cáo / Chi tiết / Excel thấy được
  const ids = seedTrend(); // có lỗi + lần chạy gần đây để các bảng của Tổng quan có dòng
  try {
    await page.goto(BASE + '/dashboard');
    await page.waitForSelector('#env option', { state: 'attached' });
    await page.selectOption('#env', 'all');
    await page.waitForSelector('#out table td.acts [data-export]');
    assert.equal(await page.$$eval('#out table', (t) => t.filter((x) => x.scrollWidth > x.clientWidth + 1).length), 0);
    assert.ok((await inView('#out td.acts > *')).every(Boolean));
  } finally { for (const id of ids) rmSync(join(root, 'runs', id), { recursive: true, force: true }); }
  // Cấu hình: tab đang chọn tự cuộn vào khung nhìn; thẻ môi trường không ngắt giữa từ
  await page.goto(BASE + '/settings');
  await page.waitForSelector('.tabs');
  await page.click('#tab-env');
  await page.waitForSelector('#envs dd');
  assert.notEqual(await page.$eval('#envs dd', (e) => getComputedStyle(e).wordBreak), 'break-all');
  await page.evaluate(() => document.querySelector('.tabs').scrollTo(0, 0));
  await page.evaluate(() => document.querySelector('#tab-notify').click());
  await page.waitForFunction(() => { const r = document.querySelector('#tab-notify').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth + 1; });
});
