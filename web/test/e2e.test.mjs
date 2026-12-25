// npm run test:web — chạy server thật trên bản sao tạm của repo (dữ liệu giả), nên cần Chromium: npx playwright install chromium
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { chromium } from '@playwright/test';

const SRC = resolve(import.meta.dirname, '..', '..');
const PORT = 18000 + (process.pid % 1000);
const BASE = `http://localhost:${PORT}`;
const FEATURE = (name) => `# language: vi\nTính năng: ${name}\n\n  Kịch bản: ${name}\n    * mở menu "Sales > Orders"\n`;
// lệnh chạy test giả: ghi tiến độ như progress-reporter rồi treo, để thử nút Dừng mà không cần Odoo
const RUN_CMD = `echo '{"total":3,"done":1,"failed":0,"current":"Tạo báo giá","step":"Khi bấm nút \\"New\\""}' > "$QC_PROGRESS_FILE"; sleep 60`;
let root, server, cookie, browser, gateway;
let lastChat; // yêu cầu cuối cùng gateway AI giả nhận được
const TEST_PW = randomBytes(9).toString('hex'); // mật khẩu giả cho tài khoản thử, sinh mới mỗi lần chạy

const meta = (id, over) => writeFileSync(join(root, 'runs', id, 'meta.json'), JSON.stringify({ id, projectId: 'default', envId: 'x', envName: 'Dev', startedAt: '2026-10-01T00:00:00.000Z', status: 'passed', files: [], tests: [], stats: { passed: 0, failed: 0 }, ...over }));
const get = async (path) => { const r = await fetch(BASE + path, { headers: { cookie } }); return { status: r.status, body: await r.json() }; };

before(async () => {
  root = mkdtempSync(join(tmpdir(), 'qc-e2e-'));
  for (const d of ['web', 'scripts', 'src/bdd', 'templates', 'docs/qc']) cpSync(join(SRC, d), join(root, d), { recursive: true });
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

  // gateway AI giả kiểu OpenAI: trả lời từng đoạn SSE, câu hỏi có chữ "chậm" thì trả rất chậm để thử nút Dừng
  gateway = http.createServer(async (req, res) => {
    let b = ''; for await (const c of req) b += c;
    lastChat = JSON.parse(b);
    const q = lastChat.messages.at(-1).content;
    const answer = /bền/.test(q) ? 'Câu trả lời bền vững '.repeat(8) : /chậm/.test(q) ? 'Đang trả lời rất chậm '.repeat(50) : /sửa TC-10002/.test(q) ? 'Sửa như sau:\n```gherkin\n@tc-10002\nKịch bản: TC-10002 Tạo mục số 10002\n  Biết mở menu "CRM > Pipeline"\n```\n' : /viết/.test(q) ? 'Đề xuất:\n```gherkin\n# language: vi\nTính năng: Mới\n\n  Kịch bản: Mới\n    Biết mở menu "Sales > Orders"\n```\n' : 'Có **2 file** kịch bản.\n- Bán hàng\n- Kho';
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    for (const w of answer.match(/\S+\s*|\n/g)) { if (res.destroyed) return; res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: w } }] })}\n\n`); await new Promise((r) => setTimeout(r, /chậm/.test(q) ? 300 : /bền/.test(q) ? 150 : 5)); }
    res.end('data: [DONE]\n\n');
  }).listen(0);
  await new Promise((r) => gateway.on('listening', r));
  server = spawn('node', ['web/server.mjs'], { cwd: root, env: { ...process.env, ODOO_URL: '', ODOO19E_URL: '', AI_API_KEY: 'khoa-gia', PORT, QC_RUN_CMD: RUN_CMD, WEB_PASSWORD: 'x', ADMIN_PASSWORD: 'y', SECRET_KEY: 'z' }, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((ok, fail) => { server.stdout.on('data', (d) => /Web QC/.test(d) && ok()); server.on('exit', () => fail(new Error('server thoát sớm'))); });
  const r = await fetch(`${BASE}/api/login`, { method: 'POST', body: JSON.stringify({ user: 'admin', password: 'y' }) });
  cookie = r.headers.get('set-cookie').split(';')[0];
});

after(async () => { await browser?.close(); server?.kill(); gateway?.close(); rmSync(root, { recursive: true, force: true }); });

test('/huong-dan và ảnh trong trang hướng dẫn mở được (nguồn nằm ngoài web/public)', async () => {
  const page = await fetch(`${BASE}/huong-dan`, { headers: { cookie } });
  assert.equal(page.status, 200);
  assert.match(await page.text(), /<title>/);
  assert.equal((await fetch(`${BASE}/huong-dan/img/01-dang-nhap.png`, { headers: { cookie } })).status, 200);
});

test('/api/run-detail: lần chạy cũ hơn 50 lần vẫn xem được; id lạ hoặc dự án khác thì 404; /api/job id lạ báo không tìm thấy', async () => {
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
  // /api/job: id lạ báo không tìm thấy
  assert.match((await get('/api/job?id=khong-co')).body.errors[0], /Không tìm thấy/);
});

const newPage = async () => { browser ??= await chromium.launch(); return (await browser.newContext({ extraHTTPHeaders: { cookie } })).newPage(); };

test('Danh sách kịch bản: file có hàng trăm tag chỉ hiện vài tag + "+N", nút Sửa vẫn thấy trong khung nhìn', async () => {
  const path = 'features/default/ban-hang/nhieu-tag.feature';
  const many = Array.from({ length: 40 }, (_, i) => `  @tc-${i}\n  Kịch bản: TC ${i}\n    * mở menu "Sales > Orders"\n`).join('\n');
  const saved = await fetch(`${BASE}/api/save?path=${path}`, { method: 'POST', headers: { cookie }, body: `# language: vi\nTính năng: Nhiều tag\n\n${many}` });
  assert.equal(saved.status, 200);
  const page = await newPage();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(BASE + '/');
  const row = page.locator('#cases tr', { hasText: 'nhieu-tag.feature' });
  await row.waitFor();
  assert.equal(await row.locator('.tag.t').count(), 6);
  assert.equal((await row.locator('.tag.t').last().innerText()), '+35');
  const box = await row.locator('a', { hasText: 'Sửa' }).boundingBox();
  assert.ok(box && box.x + box.width <= 1280, 'nút Sửa phải nằm trong khung nhìn');
  assert.equal(await row.locator('.tag-n').isVisible(), false); // tổng số tag chỉ hiện trên điện thoại
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto(BASE + '/');
  const m = page.locator('#cases tr', { hasText: 'nhieu-tag.feature' });
  await m.waitFor();
  assert.equal(await m.locator('.tag.t').first().isVisible(), false);
  assert.equal(await m.locator('.tag-n').innerText(), '40 tag');
  assert.equal(await m.locator('.dir').first().isVisible(), false);
  assert.equal(await m.locator('a', { hasText: 'Sửa' }).first().isVisible(), true);
  await fetch(`${BASE}/api/delete?path=${path}`, { method: 'POST', headers: { cookie } }); // không làm lệch số file của test khác
});

test('Menu trái chia nhóm theo luồng việc, đủ 8 trang cũ với đường dẫn không đổi', async () => {
  const page = await newPage();
  await page.goto(BASE + '/');
  await page.waitForSelector('.qc-links');
  assert.deepEqual(await page.locator('.qc-group').allTextContents(), ['Chạy & theo dõi', 'Tạo kịch bản', 'Trợ lý AI', 'Quản trị & trợ giúp']);
  const hrefs = await page.locator('.qc-links a').evaluateAll((a) => a.map((x) => x.getAttribute('href')));
  assert.deepEqual(hrefs.slice(0, 8), ['/dashboard', '/', '/results', '/editor', '/templates', '/generate', '/chat', '/ai-jobs']);
});

test('Thanh trên điện thoại gọn 1 hàng; Tạo dự án nằm trong ngăn kéo; liên kết bỏ qua menu đưa focus vào tiêu đề', async () => {
  const page = await newPage();
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto(BASE + '/');
  await page.waitForSelector('.qc-top');
  assert.ok((await page.locator('.qc-top').boundingBox()).height <= 72, 'thanh trên chỉ chiếm 1 hàng');
  assert.equal(await page.locator('.qc-top .qc-new').isVisible(), false);
  await page.click('.qc-menu');
  await page.click('.qc-new-side');
  assert.equal(await page.locator('#qcNav.open').count(), 0, 'ngăn kéo đóng lại sau khi bấm');
  await page.waitForSelector('dialog.qc-dlg[open]'); // hộp thoại tạo dự án
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(BASE + '/');
  await page.waitForSelector('.qc-top');
  assert.equal(await page.locator('.qc-new-side').isVisible(), false); // máy tính: vẫn nút ở thanh trên
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.className), 'qc-skip');
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => document.activeElement.tagName), 'H1');
});

test('Mở trang mượt: /api/state chỉ tải 1 lần, khung điều hướng vẽ ngay từ bản nhớ (kể cả khi /api/state chậm), nav.js/ui.css được trình duyệt giữ lại', async () => {
  const page = await newPage();
  let calls = 0;
  await page.route('**/api/state', async (r) => { calls++; await new Promise((ok) => setTimeout(ok, 800)); r.continue(); });
  await page.goto(BASE + '/');
  await page.waitForSelector('.qc-nav:not(.qc-cached)'); // bản thật thay bản nhớ
  await page.waitForSelector('#cases input[data-name]');
  assert.equal(calls, 1, 'nav.js và trang dùng chung 1 lời gọi /api/state');
  await page.goto(BASE + '/results');
  assert.ok(await page.locator('.qc-nav.qc-cached').count(), 'bản nhớ có ngay trước khi /api/state về');
  assert.equal(await page.locator('.qc-cached a[aria-current=page]').getAttribute('href'), '/results', 'mục đang mở theo trang hiện tại');
  await page.waitForSelector('.qc-nav:not(.qc-cached)');
  assert.equal(await page.locator('.qc-nav').count(), 1);
  const nav = await page.request.get(BASE + '/nav.js?v=1', { headers: { cookie } });
  assert.match(nav.headers()['cache-control'], /max-age=31536000/);
  assert.equal((await page.request.get(BASE + '/nav.js', { headers: { cookie } })).headers()['cache-control'], 'no-store');
  assert.match((await page.request.get(BASE + '/ui.css?v=1')).headers()['cache-control'], /immutable/);
  await page.close();
});

test('Đăng nhập: sai mật khẩu hiện lỗi và mở khoá lại nút; "Hiện mật khẩu" đổi kiểu ô; đúng thì vào trang chính', async () => {
  browser ??= await chromium.launch();
  const page = await (await browser.newContext()).newPage();
  await post('/api/admin/users', { user: 'dn-thu', password: TEST_PW });
  await page.goto(BASE + '/login');
  await page.fill('#user', 'dn-thu');
  await page.fill('#password', `sai-${Date.now()}`);
  assert.equal(await page.getAttribute('#password', 'type'), 'password');
  await page.check('#showpw');
  assert.equal(await page.getAttribute('#password', 'type'), 'text');
  await page.click('#f button');
  await page.waitForFunction(() => document.querySelector('#msg').textContent.includes('Sai tài khoản'));
  assert.equal(await page.isDisabled('#f button'), false);
  assert.equal(await page.innerText('#f button'), 'Đăng nhập');
  await page.fill('#password', TEST_PW);
  await page.click('#f button');
  await page.waitForURL(BASE + '/');
});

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
  await page.waitForSelector('.qc-dlg[open]');
  await page.click('.qc-dlg [value=stay]'); // ở lại
  assert.equal(await page.inputValue('#eName'), 'Nội dung chưa lưu');
  await edit('Dev').click();
  await page.click('.qc-dlg [value=discard]'); // bỏ thay đổi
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
  await page.waitForSelector('.qc-dlg[open]');
  await page.click('.qc-dlg [value=stay]'); // ở lại: form vẫn không có vai trò
  assert.equal(await page.locator('#roles .role').count(), 0);
  await page.click('[data-tab=ai]');
  await page.click('.qc-dlg [value=discard]'); // bỏ thay đổi: về cấu hình đã lưu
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

test('Sinh AI: việc chạy nền, trang hỏi api/job và hiện tiến độ, nút Dừng gửi lệnh dừng; mở kết quả một việc đã chạy bằng ?job=', async () => {
  const page = await newPage();
  let polls = 0, stopped = 0;
  const j = (r, o) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(o) });
  await page.route('**/api/generate?**', (r) => j(r, { pending: 'abc', done: 0, total: 3 }));
  await page.route('**/api/job/stop?**', (r) => (stopped++, j(r, { ok: true })));
  await page.route('**/api/job?**', async (r) => {
    if (++polls === 2) { assert.match(await page.innerText('#hint'), /chia 3 phần, đã sinh 1\/3/); await page.click('#stop'); }
    return j(r, polls < 3 ? { pending: 'abc', done: 1, total: 3 } : { summary: 'Sinh 1 kịch bản', notes: [], warnings: [], feature: FEATURE('AI'), file: 'bao-gia.txt', menusKnown: true });
  });
  await page.goto(BASE + '/generate');
  await page.fill('#paste', 'TC-01');
  await page.click('#gen');
  await page.waitForSelector('#out:not([hidden])');
  assert.equal(polls, 3);
  assert.equal(stopped, 1);
  assert.match(await page.inputValue('#text'), /Tính năng: AI/);

  const old = await newPage();
  await old.route('**/api/job?**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ summary: 'Đã sinh', notes: [], warnings: [], feature: FEATURE('Từ việc cũ'), file: 'cu.xlsx', menusKnown: true }) }));
  await old.goto(BASE + '/generate?job=abc');
  await old.waitForSelector('#out:not([hidden])');
  assert.match(await old.inputValue('#text'), /Từ việc cũ/);
  assert.match(await old.innerText('#source'), /cu\.xlsx.*Việc AI/);
});

test('Việc AI: liệt kê lịch sử, mở nhận xét của việc kiểm tra, việc sinh dẫn sang trang sinh', async () => {
  const page = await newPage();
  const j = (r, o) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(o) });
  const base = { by: 'an', startedAt: '2026-11-12T01:00:00.000Z', finishedAt: '2026-11-12T01:03:05.000Z', done: 1, total: 1 };
  await page.route('**/api/jobs', (r) => j(r, { jobs: [
    { ...base, id: 'g1', kind: 'generate', file: 'uat.xlsx', status: 'done', summary: 'Đã sinh' },
    { ...base, id: 'r1', kind: 'review', file: 'a.feature', path: 'features/default/a.feature', status: 'done', summary: 'ổn' },
    { ...base, id: 'e1', kind: 'review', file: 'b.feature', status: 'error', summary: 'AI lỗi giả' },
    { ...base, id: 'x1', kind: 'generate', file: 'dai.xlsx', status: 'running', done: 2, total: 5, finishedAt: undefined, summary: '' },
  ] }));
  await page.route('**/api/job?**', (r) => j(r, { summary: 'Kịch bản ổn', issues: [], suggestion: '', file: 'a.feature' }));
  await page.goto(BASE + '/ai-jobs');
  await page.waitForSelector('#rows tr');
  assert.equal(await page.locator('#rows tr[id^=j-]').count(), 4);
  assert.match(await page.innerText('#j-x1'), /Đang chạy 2\/5 phần/);
  assert.match(await page.innerText('#j-g1'), /Xong · 3 phút 5 giây/);
  assert.equal(await page.getAttribute('#j-g1 a', 'href'), 'generate?job=g1');
  await page.click('[data-view=r1]');
  await page.waitForSelector('.ai:has-text("Kịch bản ổn")');
  // điện thoại: khung nhận xét canh trái và nằm gọn trong màn hình (trước đây canh giữa, rộng hơn màn hình nên chữ bị cắt/phóng to)
  await page.setViewportSize({ width: 390, height: 844 });
  const m = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, right: document.querySelector('.ai').getBoundingClientRect().right, align: getComputedStyle(document.querySelector('.ai')).textAlign }));
  assert.equal(m.align, 'left');
  assert.ok(m.sw <= 390 && m.right <= 390, JSON.stringify(m));
});

test('AI kiểm tra: mở lại trang vẫn thấy kết quả gần nhất kèm nút áp dụng; báo cũ khi kịch bản đã đổi, ẩn nút khi đã áp dụng', async () => {
  const page = await newPage();
  const j = (r, o) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(o) });
  const result = { summary: 'Nên sửa tên', issues: [], suggestion: FEATURE('AI sửa'), file: 'a.feature', changes: [{ before: FEATURE('Gốc'), after: FEATURE('AI sửa') }] };
  const job = (o) => ({ job: { id: 'r1', path: 'features/default/a.feature', startedAt: '2026-11-14T01:00:00.000Z', stale: false, applied: false, ...o }, result });
  await page.route('**/api/file?**', (r) => r.fulfill({ status: 200, contentType: 'text/plain', body: FEATURE('Gốc') }));
  let last = job({});
  await page.route('**/api/ai/last**', (r) => j(r, last));
  const open = async () => { await page.goto(BASE + '/editor?path=features/default/a.feature'); await page.waitForSelector('#ai .ai'); };
  await open();
  assert.match(await page.innerText('#ai'), /Kết quả AI kiểm tra gần nhất/);
  await page.click('#ai .skip-run'); // "Chỉ áp dụng, không chạy thử" (nút chính chạy thử thật, có test riêng)
  assert.match(await page.inputValue('#text'), /Tính năng: AI sửa/);
  await page.click('#undoAi');
  assert.match(await page.inputValue('#text'), /Tính năng: Gốc/);
  last = job({ stale: true }); await open();
  assert.match(await page.innerText('#ai'), /đã đổi sau lần kiểm tra/);
  assert.equal(await page.locator('#ai .apply').count(), 1);
  last = job({ applied: true }); await open();
  await page.waitForSelector('#ai .ai-done');
  assert.match(await page.innerText('#ai'), /đã áp dụng hết/); // hết việc: chỉ một dòng, không có nút áp dụng
  assert.equal(await page.locator('#ai .apply').count(), 0);
  await page.click('#ai [data-act=more]');
  assert.match(await page.innerText('#ai'), /Nên sửa tên/);
  await page.click('#ai [data-act=less]');
  await page.waitForSelector('#ai .ai-done');
  await page.click('#ai [data-act=hide]'); // Ẩn: mở lại trang không hiện nữa
  assert.equal(await page.locator('#ai .ai').count(), 0);
  await page.reload(); await page.waitForSelector('#text');
  await page.waitForTimeout(500);
  assert.equal(await page.locator('#ai .ai').count(), 0);
  last = job({ id: 'r2' }); await page.goto(BASE + '/'); // trang Kịch bản cũng thấy lại; nhận xét dài gập lại ở điện thoại
  await page.waitForSelector('#ai .ai-when');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload(); await page.waitForSelector('#ai .ai-when');
  assert.equal(await page.locator('#ai .ai-full[open]').count(), 0);
  assert.equal(await page.locator('#ai .apply').isVisible(), true); // nút áp dụng nằm ngoài phần gập
});

test('AI kiểm tra: AI chạy lâu thì trang hỏi api/job đến khi có nhận xét', async () => {
  const page = await newPage();
  let polls = 0;
  const j = (r, o) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(o) });
  await page.route('**/api/ai?**', (r) => j(r, { pending: 'xyz' }));
  await page.route('**/api/job?**', (r) => j(r, ++polls < 2 ? { pending: 'xyz' } : { summary: 'Kịch bản ổn', issues: [], suggestion: '', file: 'a.feature' }));
  await page.goto(BASE + '/');
  await page.waitForSelector('#cases [data-ai]');
  await page.click('#cases [data-ai] >> nth=0');
  await page.waitForSelector('.ai:has-text("Kịch bản ổn")');
  assert.equal(polls, 2);
});

test('AI kiểm tra ở trang Kịch bản: dùng bản đề xuất mở trình soạn thảo với bản mới, chưa lưu', async () => {
  const page = await newPage();
  const SUG = FEATURE('Bản AI đề xuất');
  await page.route('**/api/ai?**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ summary: 'Có chỗ sửa', issues: [], suggestion: SUG, file: 'a.feature' }) }));
  await page.goto(BASE + '/');
  await page.waitForSelector('#cases [data-ai]');
  await page.click('#cases [data-ai] >> nth=0');
  await page.click('.ai .apply'); // một nút, không cần mở phần gập
  await page.waitForURL(/editor\?path=/);
  await page.waitForFunction(() => document.querySelector('#text').value.includes('Bản AI đề xuất'));
  assert.equal(await page.innerText('#state'), 'Chưa lưu');
  assert.match(await page.innerText('#applied'), /AI đã sửa.*Chưa lưu/s);
  await page.click('#undoAi'); // hoàn tác về bản đã lưu
  assert.ok(!(await page.inputValue('#text')).includes('Bản AI đề xuất'));
  assert.equal(await page.locator('#applied .ai').count(), 0);
  page.on('dialog', (d) => d.accept()); // rời trang khi chưa lưu
});

test('AI kiểm tra ở trang Soạn: tick từng chỗ AI sửa, chỉ chỗ đã chọn được áp dụng', async () => {
  const page = await newPage();
  const sc = (n, step) => `  Kịch bản: TC ${n}\n    Khi ${step}\n`;
  const head = '# language: vi\nTính năng: A\n\n';
  const orig = head + sc(1, 'mở menu "Sales > Orders"') + '\n' + sc(2, 'mở menu "Sales > Customers"');
  const sug = orig.replace('Sales > Orders', 'Sales > Products').replace('Sales > Customers', 'Sales > Reporting');
  const changes = [{ before: head }, { before: sc(1, 'mở menu "Sales > Orders"') + '\n', after: sc(1, 'mở menu "Sales > Products"') + '\n' }, { before: sc(2, 'mở menu "Sales > Customers"'), after: sc(2, 'mở menu "Sales > Reporting"') }];
  await page.route('**/api/ai?**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ summary: 'Có chỗ sửa', issues: [], suggestion: sug, changes }) }));
  await page.goto(BASE + '/editor');
  await page.waitForSelector('#aibtn:not([hidden])');
  await page.fill('#text', orig);
  await page.click('#aibtn');
  await page.click('#ai summary'); // chọn từng chỗ là tuỳ chọn trong phần gập
  assert.equal(await page.locator('#ai .pick').count(), 2);
  assert.match(await page.innerText('#ai .apply'), /2 kịch bản/);
  await page.uncheck('#ai .pick input >> nth=1'); // bỏ chỗ sửa kịch bản 2
  assert.match(await page.innerText('#ai .apply'), /1\/2 kịch bản đã chọn/);
  await page.click('#ai .apply');
  const text = await page.inputValue('#text');
  assert.match(text, /Sales > Products/);
  assert.match(text, /Sales > Customers/);
  assert.doesNotMatch(text, /Sales > Reporting/);
  assert.equal(await page.innerText('#state'), 'Chưa lưu');
});

test('Soạn kịch bản: Kiểm tra cú pháp gợi ý sửa nhanh, bấm Sửa tất cả thì hết lỗi, chưa lưu', async () => {
  const page = await newPage();
  await page.goto(BASE + '/editor');
  await page.waitForFunction(() => document.querySelector('#text').value.includes('Kịch bản'));
  await page.fill('#text', '# language: vi\nTính năng: A\n  Kịch bản: a\n    Biết mở menu “Sales > Orders”\n    Khi bấm nút New\n');
  await page.click('#check');
  await page.waitForSelector('#fixes [data-fix=all]');
  assert.equal(await page.locator('#fixes li').count(), 2);
  await page.fill('#text', await page.inputValue('#text') + '\n'); // sửa tay thì gợi ý (theo số dòng cũ) biến mất
  assert.equal(await page.locator('#fixes li').count(), 0);
  await page.click('#check');
  await page.waitForSelector('#fixes [data-fix=all]');
  await page.click('#fixes [data-fix=all]');
  await page.waitForFunction(() => !document.querySelector('#msg').textContent.includes('Có lỗi'));
  const text = await page.inputValue('#text');
  assert.match(text, /mở menu "Sales > Orders"/);
  assert.match(text, /bấm nút "New"/);
  assert.equal(await page.locator('#fixes li').count(), 0);
  assert.equal(await page.innerText('#state'), 'Chưa lưu');
});

test('Soạn kịch bản: cảnh báo nhãn có gợi ý nhãn gần giống, chỉ sửa từng dòng (không có Sửa tất cả)', async () => {
  const page = await newPage();
  const fx = (line, from, to) => ({ line, old: `Khi bấm nút "${from}"`, text: `    Khi bấm nút "${to}"`, why: 'nhãn gần giống nhất có trên Odoo', soft: true });
  await page.route('**/api/check**', (r) => r.fulfill({ json: { errors: [], warnings: ['a: form sale.order không có nút "Confirn"'], fixes: [fx(5, 'Confirn', 'Confirm'), fx(6, 'Cancl', 'Cancel')] } }));
  await page.goto(BASE + '/editor');
  await page.waitForFunction(() => document.querySelector('#text').value.includes('Kịch bản'));
  await page.fill('#text', '# language: vi\nTính năng: A\n  Kịch bản: a\n    Biết lưu\n    Khi bấm nút "Confirn"\n    Khi bấm nút "Cancl"\n');
  await page.click('#check');
  await page.waitForSelector('#fixes [data-fix="0"]');
  assert.equal(await page.locator('#fixes [data-fix=all]').count(), 0);
  assert.match(await page.innerText('#fixes'), /cửa sổ bật lên/);
  await page.click('#fixes [data-fix="0"]');
  const text = await page.inputValue('#text');
  assert.match(text, /bấm nút "Confirm"/);
  assert.match(text, /bấm nút "Cancl"/);
});

test('Soạn kịch bản: giá trị giữ chỗ gom theo ô, chọn giá trị thật từ Odoo rồi áp dụng cho mọi dòng của nhóm', async () => {
  const page = await newPage();
  let checks = 0;
  const lines = ['# language: vi', 'Tính năng: A', '  Kịch bản: a', '    Biết mở menu "Sales > Orders"', '    Khi nhập "Customer" là "<QC điền khách>"', '    Và nhập "Customer" là "<QC điền khách>"', '    Và lưu'];
  await page.route('**/api/check**', (r) => {
    const body = r.request().postData();
    const left = body.includes('<QC điền khách>');
    checks++;
    r.fulfill({ json: { errors: [], fixes: [], warnings: left ? ['a (5): còn giá trị giữ chỗ "<QC điền khách>" ở ô "Customer" (2 dòng: 5, 6). QC cần điền giá trị thật'] : [], placeholders: left ? [{ label: 'ô "Customer"', value: '<QC điền khách>', kind: 'Nhập', lines: [5, 6] }] : [], counts: { placeholder: left ? 2 : 0, data: 0, popup: 0, other: 0, pos: 3 } } });
  });
  let sugPos;
  await page.route('**/api/suggest**', (r) => { sugPos = new URL(r.request().url()).searchParams.get('pos'); r.fulfill({ json: { kind: 'value', items: ['Azure Interior', 'Deco Addict'] } }); });
  await page.goto(BASE + '/editor');
  await page.waitForFunction(() => document.querySelector('#text').value.includes('Kịch bản'));
  await page.fill('#text', lines.join('\n'));
  await page.click('#check');
  await page.waitForSelector('#fixes .ph');
  const m = await page.innerText('#msg');
  assert.match(m, /2 dòng còn giá trị giữ chỗ \(1 nhóm/);
  assert.match(m, /bỏ qua 3 bước trong màn hình bán hàng POS/);
  assert.doesNotMatch(m, /QC cần điền giá trị thật/); // đã có khung điền riêng
  await page.focus('#fixes [data-ph-in="0"]');
  await page.waitForFunction(() => document.querySelectorAll('#phl-0 option').length === 2);
  assert.equal(Number(sugPos), lines.slice(0, 4).join('\n').length + 1 + lines[4].indexOf('"<QC') + 1); // con trỏ ngay sau dấu " mở của dòng đầu nhóm
  await page.click('#fixes [data-ph="0"]'); // chưa nhập gì: không áp dụng
  assert.match(await page.innerText('#msg'), /Nhập giá trị thật/);
  await page.fill('#fixes [data-ph-in="0"]', 'Azure Interior');
  await page.click('#fixes [data-ph="0"]');
  await page.waitForFunction(() => !document.querySelector('#fixes .ph'));
  const text = await page.inputValue('#text');
  assert.equal((text.match(/là "Azure Interior"/g) || []).length, 2);
  assert.doesNotMatch(text, /QC điền/);
  assert.equal(await page.innerText('#state'), 'Chưa lưu');
  assert.equal(checks, 2);
});

test('Soạn kịch bản: Tự điền dữ liệu test điền sẵn mọi nhóm, áp dụng tất cả một lần, hoàn tác về bản cũ', async () => {
  const page = await newPage();
  const lines = ['# language: vi', 'Tính năng: A', '  Kịch bản: a', '    Biết mở menu "Sales > Orders"', '    Khi nhập "Customer" là "<QC điền khách>"', '    Và nhập "Code" là "<QC điền mã>"', '    Và bấm nút "<QC điền nút>"', '    Và lưu'];
  const groups = [{ label: 'ô "Customer"', value: '<QC điền khách>', kind: 'Nhập', lines: [5] }, { label: 'ô "Code"', value: '<QC điền mã>', kind: 'Nhập', lines: [6] }, { label: 'bấm nút', value: '<QC điền nút>', kind: 'Bấm nút', lines: [7] }];
  await page.route('**/api/check**', (r) => {
    const body = r.request().postData(), left = groups.filter((g) => body.includes(g.value));
    r.fulfill({ json: { errors: [], fixes: [], warnings: [], placeholders: left, counts: { placeholder: left.length, data: 0, popup: 0, other: 0, pos: 0 } } });
  });
  await page.route('**/api/autofill', (r) => r.fulfill({ json: { groups: [{ value: 'Azure Interior', from: 'odoo', options: ['Deco Addict', 'Gemini Furniture'] }, { value: 'TEST-K3F9', from: 'sample' }, { value: '', from: null, note: 'Là tên menu, nút hoặc ô của kịch bản, QC chọn tay' }] } }));
  await page.goto(BASE + '/editor');
  await page.waitForFunction(() => document.querySelector('#text').value.includes('Kịch bản'));
  await page.fill('#text', lines.join('\n'));
  await page.click('#check');
  await page.waitForSelector('#afbar');
  await page.click('[data-af=run]');
  await page.waitForFunction(() => document.querySelector('#fixes [data-ph-in="1"]').value === 'TEST-K3F9');
  assert.equal(await page.inputValue('#fixes [data-ph-in="0"]'), 'Azure Interior');
  assert.match(await page.innerText('#fixes [data-ph-tag="0"]'), /Lấy từ Odoo/);
  await page.click('#fixes [data-pick="0"][data-v="Deco Addict"]'); // chọn lại ngay trong khung xem trước
  assert.equal(await page.inputValue('#fixes [data-ph-in="0"]'), 'Deco Addict');
  assert.match(await page.innerText('#fixes [data-ph-tag="1"]'), /Dữ liệu mẫu/);
  assert.match(await page.innerText('#afbar'), /Đã điền sẵn 2\/3 nhóm \(1 lấy từ Odoo, 1 dữ liệu mẫu\), 1 nhóm cần QC chọn tay/);
  assert.equal(await page.inputValue('#text'), lines.join('\n')); // xem trước: chưa đụng vào kịch bản
  await page.fill('#fixes [data-ph-in="1"]', 'MA-SUA'); // QC sửa tay một ô trước khi áp dụng
  await page.click('[data-af=all]');
  await page.waitForFunction(() => !document.querySelector('#undo').hidden);
  const text = await page.inputValue('#text');
  assert.match(text, /nhập "Customer" là "Deco Addict"/);
  assert.match(text, /nhập "Code" là "MA-SUA"/);
  assert.match(text, /bấm nút "<QC điền nút>"/); // nhóm để trống giữ nguyên
  await page.waitForFunction(() => document.querySelectorAll('#fixes .ph').length === 1);
  assert.equal(await page.innerText('#state'), 'Chưa lưu');
  await page.click('#undo button');
  await page.waitForFunction(() => document.querySelector('#undo').hidden);
  assert.equal(await page.inputValue('#text'), lines.join('\n'));
  await page.waitForFunction(() => document.querySelectorAll('#fixes .ph').length === 3);
});

test('Soạn kịch bản: bấm Lưu không tự gọi AI, chỉ nút AI kiểm tra mới gọi', async () => {
  const page = await newPage();
  let ai = 0;
  await page.route('**/api/ai?**', (r) => { ai++; r.fulfill({ json: { summary: 'Ổn', issues: [] } }); });
  await page.goto(BASE + '/editor');
  await page.waitForFunction(() => !document.querySelector('#aibtn').hidden); // AI đã bật
  await page.fill('#name', 'khong-ai.feature');
  await page.fill('#text', '# language: vi\nTính năng: A\n  Kịch bản: a\n    Biết mở menu "Sales > Orders"\n');
  await page.click('#save');
  await page.waitForFunction(() => document.querySelector('#state').textContent.includes('Đã lưu'));
  await page.waitForTimeout(500);
  assert.equal(ai, 0);
  await page.click('#aibtn');
  await page.waitForFunction(() => document.querySelector('#ai').textContent.includes('Ổn'));
  assert.equal(ai, 1);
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
  let compareCalls = 0;
  await page.route('**/api/compare?**', (r) => { compareCalls++; return r.continue(); });
  await page.route('**/api/run?retry=**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{"id":"x","files":1,"cases":1,"gone":0}' }));
  await page.goto(BASE + '/results');
  await page.waitForSelector('#runs input[data-pick]');
  assert.equal(await page.getAttribute('#compare', 'aria-disabled'), 'true');
  assert.match(await page.innerText('#compare'), /\(0\/2\)/);
  await page.click('#compare', { force: true });
  assert.match(await page.innerText('#msg'), /Vui lòng tick chọn 2 lần chạy để so sánh/);
  assert.equal(compareCalls, 0);
  await page.check('[data-pick="20261101-000001"]');
  assert.match(await page.innerText('#compare'), /\(1\/2\)/);
  assert.equal(await page.getAttribute('#compare', 'aria-disabled'), 'true');
  await page.check('[data-pick="20261101-000002"]');
  assert.match(await page.innerText('#compare'), /\(2\/2\)/);
  assert.equal(await page.getAttribute('#compare', 'aria-disabled'), 'false');
  await page.click('#compare');
  await page.waitForSelector('#cmp:not([hidden])');
  assert.equal(compareCalls, 1);
  assert.match(await page.innerText('#cmp'), /Lỗi mới 1/);
  assert.match(await page.innerText('#cmp'), /Đã hết lỗi 1/);
  await page.click('[data-retry="20261101-000002"]');
  await page.waitForSelector('#dlg[open]');
  assert.match(await page.innerText('#dlgTitle'), /Chạy lại 1 kịch bản lỗi/);
  await page.click('#dlgYes');
  await page.waitForFunction(() => document.querySelector('#msg').textContent.includes('Đã bắt đầu chạy lại 1 kịch bản lỗi trong 1 file'));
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
  assert.equal(await page.getAttribute('#compare', 'aria-disabled'), 'false');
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
  const { env, envName, ...cond } = JSON.parse(raw[0][1])[0]; // bộ lọc nhớ cả môi trường đang chọn
  assert.deepEqual(cond, { name: 'Bán hàng chưa chạy', q: 'ban-hang', app: '', tag: '', suite: '', fres: 'none' });
  assert.ok(env && envName);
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
    const tkBtn = `tr[data-detail="${ids[1]}"] [data-tk]`;
    const btnCls = (await page.getAttribute(tkBtn, 'class')) || '';
    assert.ok(!btnCls.split(/\s+/).includes('link'), `nút [data-tk] không được có class link (thực tế: "${btnCls}")`);
    const btnTitle = await page.getAttribute(tkBtn, 'title');
    assert.ok(btnTitle && btnTitle.trim().length > 0, 'nút [data-tk] phải có title khác rỗng');
    assert.match(await page.textContent(tkBtn), /Gắn ticket/);
    await page.click(tkBtn);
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
    await page.waitForFunction((sel) => document.querySelector(sel)?.getAttribute('href') === 'https://tracker.example.com/QC-9', `tr[data-detail="${ids[1]}"] .tk a`); // thông báo hiện trước khi bảng vẽ lại, nên chờ đúng dòng bảng
    assert.equal(await page.getAttribute(`tr[data-detail="${ids[1]}"] .tk a`, 'href'), 'https://tracker.example.com/QC-9');
    assert.equal(await page.getAttribute(`tr[data-detail="${ids[1]}"] .tk a`, 'rel'), 'noopener noreferrer');
    assert.match(await page.textContent(tkBtn), /Sửa ticket/);
    assert.ok(!((await page.getAttribute(tkBtn, 'class')) || '').split(/\s+/).includes('link'));
    assert.ok(await page.getAttribute(tkBtn, 'title'));
    assert.equal(await page.locator(`tr[data-detail="${ids[1]}"]`).getByRole('button', { name: /Sửa ticket/ }).count(), 1); // tên đọc cho screen reader khớp chữ trên nút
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
    await page.waitForFunction((sel) => !document.querySelector(sel), `tr[data-detail="${ids[0]}"] .tk a`); // thông báo hiện trước khi bảng vẽ lại, nên chờ đúng dòng bảng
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
  // địa chỉ webhook hiện rõ để admin kiểm tra khi dán; token bot vẫn che
  assert.equal(await page.getAttribute('#n_teamsUrl', 'type'), 'url');
  assert.equal(await page.getAttribute('#n_webhookUrl', 'type'), 'url');
  assert.equal(await page.getAttribute('#n_zaloToken', 'type'), 'password');
});

const code = async (path) => (await fetch(BASE + path, { headers: { cookie } })).status;
const post = async (path, body, headers = {}) => { const r = await fetch(BASE + path, { method: 'POST', headers: { cookie, ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body ?? {}) }); return { status: r.status, body: await r.json() }; };
const ensureEnv = async (name) => { if (!(await get('/api/state')).body.envs.some((e) => e.name === name)) await post('/api/admin/env', { name, url: 'https://odoo.example', user: 'qc', password: TEST_PW }); return (await get('/api/state')).body.envs.find((e) => e.name === name).id; };

test('Chạy test: tiến độ thật hiện ở Kịch bản và Kết quả; nút Dừng ngắt lần chạy, giữ kết quả, không tính là lỗi', async () => {
  await ensureEnv('Dev');
  assert.equal((await post('/api/stop')).status, 404); // chưa chạy gì
  const run = await post('/api/run?file=' + encodeURIComponent('features/default/ban-hang/a.feature'));
  assert.equal(run.status, 200);
  try {
    let st;
    for (let i = 0; i < 40; i++) { st = (await get('/api/state')).body; if (st.runs.find((r) => r.id === run.body.id)?.progress) break; await new Promise((r) => setTimeout(r, 150)); }
    assert.equal(st.running, run.body.id);
    assert.deepEqual(st.runs.find((r) => r.id === run.body.id).progress, { total: 3, done: 1, failed: 0, current: 'Tạo báo giá', step: 'Khi bấm nút "New"' });
    // dự án khác không dừng được lần chạy của dự án này
    const other = (await post('/api/admin/projects', { name: 'Dự án không liên quan' })).body.id;
    assert.equal((await post('/api/stop', {}, { 'x-project': other })).status, 404);
    const page = await newPage();
    await page.goto(BASE + '/');
    await page.waitForSelector('#banner:not([hidden]) progress');
    const banner = await page.innerText('#banner');
    assert.match(banner, /Đã xong 1\/3 kịch bản/);
    assert.match(banner, /Đang chạy: Tạo báo giá · bước: Khi bấm nút "New"/);
    await page.goto(BASE + '/results');
    const row = `#r-${run.body.id}`;
    await page.waitForSelector(`${row} progress`);
    assert.match(await page.innerText(row), /Đã xong 1\/3 kịch bản/);
    await page.click(`${row} [data-stop]`);
    await page.click('#dlgYes'); // xác nhận dừng
    await page.waitForFunction((sel) => document.querySelector(sel)?.textContent.includes('Đã dừng'), row, { timeout: 20000 });
    const done = (await get('/api/state')).body, mine = done.runs.find((r) => r.id === run.body.id);
    assert.equal(done.running, null);
    assert.equal(mine.status, 'stopped');
    assert.match(mine.note, /Đã dừng bởi admin/);
    assert.match(await page.innerText(row), /Đã dừng/);
  } finally { if ((await get('/api/state')).body.running) await post('/api/stop'); }
  for (let i = 0; i < 60 && (await get('/api/state')).body.running; i++) await new Promise((r) => setTimeout(r, 250)); // đợi tiến trình thoát hẳn trước khi test sau
});

test('@id trùng với file khác trong dự án bị chặn khi lưu và nhập file; lưu lại chính file đó vẫn được', async () => {
  const withId = (id) => FEATURE('Có ID').replace('  Kịch bản', `  @id:${id}\n  Kịch bản`);
  const a = 'features/default/id-a.feature', b = 'features/default/id-b.feature';
  try {
    assert.equal((await post(`/api/save?path=${a}`, withId('DUP-1'))).status, 200);
    assert.equal((await post(`/api/save?path=${a}`, withId('DUP-1'))).status, 200); // không tự trùng với chính nó
    const dup = await post(`/api/save?path=${b}`, withId('DUP-1'));
    assert.equal(dup.status, 400);
    assert.match(dup.body.errors.join('\n'), /id-b\.feature: @id:DUP-1 đã dùng ở features\/default\/id-a\.feature/);
    assert.match((await post('/api/upload?dry=1&name=id-b.feature', withId('DUP-1'))).body.errors.join('\n'), /đã dùng ở features\/default\/id-a\.feature/);
    assert.equal((await post(`/api/save?path=${b}`, withId('DUP-2'))).status, 200);
    // Excel cũng tính: file Excel đã lưu có id:XL-1 thì .feature dùng lại bị chặn, và Excel mới dùng lại DUP-2 của .feature cũng bị chặn
    const { default: ExcelJS } = await import('exceljs');
    const xlsx = async (id, dry) => {
      const wb = new ExcelJS.Workbook();
      wb.addWorksheet('Kịch bản 1').addRows([['STT', 'Hành động', 'Đối tượng', 'Giá trị'], [1, 'Tag', id], [2, 'Bấm nút', 'New']]);
      const r = await fetch(`${BASE}/api/upload?${dry ? 'dry=1&' : ''}name=id-x.xlsx`, { method: 'POST', headers: { cookie }, body: Buffer.from(await wb.xlsx.writeBuffer()) });
      return { status: r.status, errors: (await r.json()).errors };
    };
    assert.match((await xlsx('id:DUP-2', true)).errors.join('\n'), /id-x\.xlsx: @id:DUP-2 đã dùng ở features\/default\/id-b\.feature/);
    assert.equal((await xlsx('id:XL-1')).status, 200);
    assert.match((await post(`/api/save?path=${a}`, withId('XL-1'))).body.errors.join('\n'), /đã dùng ở testcases\/default\/id-x\.xlsx/);
  } finally { for (const f of [a, b, 'testcases/default/id-x.xlsx']) await post(`/api/delete?path=${f}`); }
});

test('Nhập file: xem trước tên kịch bản, file lỗi bị bỏ, file trùng tên hỏi trước khi thay', async () => {
  const dry = (name, text) => post('/api/upload?dry=1&name=' + encodeURIComponent(name), text);
  const first = await dry('xem-truoc.feature', FEATURE('Xem trước'));
  assert.deepEqual([first.status, first.body.errors, first.body.exists, first.body.scenarios], [200, [], false, ['Xem trước']]);
  assert.equal(await code('/api/file?path=features/default/xem-truoc.feature'), 404); // xem trước chưa ghi gì
  const bad = await dry('hong.feature', 'không phải gherkin');
  assert.ok(bad.body.errors.length);
  // Excel cũng qua check-feature: 2 sheet cùng id:SO-1 bị chặn, ID khác nhau thì nhận
  const { default: ExcelJS } = await import('exceljs');
  const xlsx = async (...ids) => {
    const wb = new ExcelJS.Workbook();
    ids.forEach((id, i) => wb.addWorksheet(`Kịch bản ${i + 1}`).addRows([['STT', 'Hành động', 'Đối tượng', 'Giá trị'], [1, 'Tag', id], [2, 'Bấm nút', 'New']]));
    const r = await fetch(`${BASE}/api/upload?dry=1&name=id.xlsx`, { method: 'POST', headers: { cookie }, body: Buffer.from(await wb.xlsx.writeBuffer()) });
    return (await r.json()).errors;
  };
  assert.match((await xlsx('id:SO-1', 'id:SO-1')).join('\n'), /id\.xlsx .*@id:SO-1 bị trùng/);
  assert.deepEqual(await xlsx('id:SO-1', 'id:SO-2'), []);
  const page = await newPage();
  await page.route('**/api/ai?**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ summary: 'Ổn', issues: [] }) }));
  await page.goto(BASE + '/');
  await page.waitForSelector('#cases input[data-name]');
  await page.setInputFiles('#up', [{ name: 'xem-truoc.feature', mimeType: 'text/plain', buffer: Buffer.from(FEATURE('Xem trước')) }, { name: 'hong.feature', mimeType: 'text/plain', buffer: Buffer.from('không phải gherkin') }]);
  await page.waitForSelector('#upDlg[open]');
  let text = await page.innerText('#upList');
  assert.match(text, /xem-truoc\.feature[\s\S]*File mới[\s\S]*Xem trước[\s\S]*1 kịch bản/);
  assert.match(text, /hong\.feature[\s\S]*Có lỗi, sẽ bỏ qua/);
  assert.equal(await page.innerText('#upYes'), 'Nhập 1 file');
  await page.click('#upNo');
  await page.waitForFunction(() => document.querySelector('#msg').textContent.includes('Đã huỷ'));
  assert.equal(await code('/api/file?path=features/default/xem-truoc.feature'), 404);
  await page.setInputFiles('#up', [{ name: 'xem-truoc.feature', mimeType: 'text/plain', buffer: Buffer.from(FEATURE('Xem trước')) }]);
  await page.waitForSelector('#upDlg[open]');
  await page.click('#upYes');
  await page.waitForFunction(() => document.querySelector('#msg').textContent.includes('Đã nhập'));
  assert.equal((await dry('xem-truoc.feature', FEATURE('Bản mới'))).body.exists, true);
  await page.setInputFiles('#up', [{ name: 'xem-truoc.feature', mimeType: 'text/plain', buffer: Buffer.from(FEATURE('Bản mới')) }]);
  await page.waitForSelector('#upDlg[open]');
  assert.match(await page.innerText('#upList'), /Thay file cũ cùng tên/);
  assert.match(await page.innerText('#upNote'), /sẽ thay nội dung cũ/);
  await page.click('#upNo');
});

test('Dự án mới: ba bước thêm môi trường → thêm kịch bản → chạy thử, hết khi đủ cả ba', async () => {
  const id = (await post('/api/admin/projects', { name: 'Dự án ba bước' })).body.id;
  const page = await newPage();
  await page.addInitScript((pid) => localStorage.setItem('qc_project', pid), id);
  await page.goto(BASE + '/');
  await page.waitForSelector('#onboard:not([hidden])');
  assert.deepEqual(await page.$$eval('#onboard li', (l) => l.map((x) => x.className)), ['now', '', '']);
  assert.equal(await page.locator('#onboard a[href="settings#env"]').count(), 1);
  await post('/api/admin/env', { name: 'Dev', url: 'https://odoo.example', user: 'qc', password: TEST_PW }, { 'x-project': id });
  await page.reload();
  await page.waitForSelector('#onboard li.done');
  assert.deepEqual(await page.$$eval('#onboard li', (l) => l.map((x) => x.className)), ['done', 'now', '']);
  // dự án có sẵn môi trường + kịch bản + lần chạy thì không hiện
  await page.addInitScript(() => localStorage.setItem('qc_project', 'default'));
  await page.goto(BASE + '/');
  await page.waitForSelector('#cases input[data-name]');
  assert.equal(await page.isHidden('#onboard'), true);
});

test('Lịch chạy: thẻ hiện lần tiếp theo (giờ VN), nơi nhận, chờ lượt; form có tóm tắt trước khi lưu', async () => {
  const id = (await post('/api/admin/projects', { name: 'Dự án lịch' })).body.id;
  const h = { 'x-project': id };
  await post('/api/admin/env', { name: 'UAT', url: 'https://odoo.example', user: 'qc', password: TEST_PW }, h);
  const envId = (await get('/api/admin/project')).status && (await (await fetch(`${BASE}/api/admin/project`, { headers: { cookie, ...h } })).json()).envs[0].id;
  const v = (await post('/api/admin/schedule', { name: 'Đêm', envId, time: '02:00', days: [0, 1, 2, 3, 4, 5, 6], enabled: true, onlyFail: false }, h)).body;
  const s = v.schedules[0];
  assert.ok(Date.parse(s.next) > Date.now() && Date.parse(s.next) - Date.now() <= 864e5 + 6e4); // trong vòng 24 giờ
  assert.equal(s.waiting, false);
  const page = await newPage();
  await page.addInitScript((pid) => localStorage.setItem('qc_project', pid), id);
  await page.goto(BASE + '/settings#schedule');
  await page.waitForSelector('#schedules .card');
  const card = await page.innerText('#schedules .card');
  assert.match(card, /Lần tiếp theo[\s\S]*giờ Việt Nam/);
  assert.match(card, /chưa có nơi nhận/);
  await page.click('#addSch');
  await page.fill('#sName', 'Sáng');
  await page.fill('#sTime', '07:30');
  const sum = await page.innerText('#sSum');
  assert.match(sum, /lúc 07:30 \(giờ Việt Nam\)/);
  assert.match(sum, /Lần chạy tới:/);
  assert.match(sum, /Chưa có nơi nhận nào/);
  await page.uncheck('#sEnabled');
  assert.match(await page.innerText('#sSum'), /Lịch đang tắt, sẽ không chạy/);
  const t = await post('/api/admin/notify/test', {}, h);
  assert.deepEqual([t.body.ok, t.body.channels], [false, []]);
});

test('Cấu hình: "Lưu rồi tiếp tục" lưu form đang sửa rồi mới chuyển tab; đổi dự án trên thanh trên cũng hỏi', async () => {
  const id = (await post('/api/admin/projects', { name: 'Tên cũ' })).body.id;
  const page = await newPage();
  await page.addInitScript((pid) => localStorage.setItem('qc_project', pid), id);
  await page.goto(BASE + '/settings');
  await page.waitForSelector('#name');
  await page.fill('#name', 'Tên mới đã lưu');
  await page.click('[data-tab=schedule]');
  await page.waitForSelector('.qc-dlg[open]');
  await page.click('.qc-dlg [value=save]');
  await page.waitForFunction(() => document.querySelector('#tab-schedule').getAttribute('aria-selected') === 'true'); // chuyển tab sau khi lưu xong
  assert.equal(await page.isVisible('#dirtyBadge'), false);
  assert.equal((await (await fetch(`${BASE}/api/admin/project`, { headers: { cookie, 'x-project': id } })).json()).name, 'Tên mới đã lưu');
  // thanh trên: đổi dự án khi còn thay đổi chưa lưu → hỏi; ở lại thì ô chọn quay về dự án cũ
  await page.click('[data-tab=project]');
  await page.fill('#name', 'Chưa lưu nữa');
  await page.selectOption('#navProject', 'default');
  await page.waitForSelector('.qc-dlg[open]');
  await page.click('.qc-dlg [value=stay]');
  await page.waitForFunction((pid) => document.querySelector('#navProject').value === pid, id); // ô chọn quay về dự án cũ
  assert.equal(await page.inputValue('#name'), 'Chưa lưu nữa');
  // lưu lỗi (ví dụ tên trống do server từ chối) thì ở lại và giữ nội dung
  await page.route('**/api/admin/project', (r) => (r.request().method() === 'POST' ? r.fulfill({ status: 400, json: { errors: ['Tên không hợp lệ'] } }) : r.continue()));
  await page.selectOption('#navProject', 'default');
  await page.click('.qc-dlg [value=save]');
  await page.waitForFunction(() => document.querySelector('#toast').textContent.includes('Tên không hợp lệ'));
  assert.equal(await page.isVisible('#dirtyBadge'), true);
  assert.equal(await page.inputValue('#name'), 'Chưa lưu nữa');
});

test('Soạn kịch bản: báo chưa lưu/đã lưu, hỏi trước khi ghi đè file trùng tên, mất mạng không mất nội dung', async () => {
  const page = await newPage();
  await page.route('**/api/ai?**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ summary: 'Ổn', issues: [] }) }));
  await page.goto(BASE + '/editor');
  await page.waitForFunction(() => document.querySelector('#text').value.includes('Kịch bản'));
  assert.equal(await page.isHidden('#state'), true);
  await page.fill('#name', 'soan-thu.feature');
  assert.equal(await page.innerText('#state'), 'Chưa lưu');
  await page.route('**/api/save**', (r) => r.abort());
  await page.click('#save');
  await page.waitForFunction(() => document.querySelector('#msg').textContent.includes('Không kết nối được'));
  assert.equal(await page.innerText('#state'), 'Chưa lưu'); // lưu lỗi vẫn là chưa lưu
  assert.match(await page.inputValue('#text'), /Kịch bản: Tên kịch bản/);
  await page.unroute('**/api/save**');
  await page.click('#save');
  await page.waitForFunction(() => document.querySelector('#state').textContent.trim() === 'Đã lưu');
  // file mới trùng tên file đã có: hỏi
  await page.fill('#name', 'ban-hang/a.feature');
  await page.click('#save');
  await page.waitForSelector('.qc-dlg[open]');
  assert.match(await page.innerText('.qc-dlg'), /Ghi đè ban-hang\/a\.feature/);
  await page.click('.qc-dlg [value=no]');
  assert.equal(await page.innerText('#state'), 'Chưa lưu');
  assert.match(await (await fetch(BASE + '/api/file?path=features/default/ban-hang/a.feature', { headers: { cookie } })).text(), /Bán hàng/); // file cũ còn nguyên
  // bấm sang trang khác ở menu trái khi còn chưa lưu: hỏi, ở lại thì không đi; bỏ thì đi mà không bị hỏi lần nữa
  await page.click('.qc-links a[href="/dashboard"]');
  await page.waitForSelector('.qc-dlg[open]');
  await page.click('.qc-dlg [value=stay]');
  await page.waitForFunction(() => !document.querySelector('.qc-dlg'));
  assert.match(page.url(), /\/editor/);
  await page.click('.qc-links a[href="/dashboard"]');
  await page.waitForSelector('.qc-dlg[open]');
  await page.click('.qc-dlg [value=discard]');
  await page.waitForURL('**/dashboard');
});

test('Hết phiên và mất mạng: đăng nhập lại ngay trên trang, nội dung đang soạn còn nguyên', async () => {
  const page = await newPage();
  await page.goto(BASE + '/editor');
  await page.waitForFunction(() => document.querySelector('#text').value.includes('Kịch bản'));
  await page.fill('#text', '# nội dung đang soạn dở');
  let expired = true;
  await page.route('**/api/check**', (r) => (expired ? r.fulfill({ status: 401, json: { errors: ['Phiên đăng nhập đã hết'] } }) : r.continue()));
  await page.click('#check');
  await page.waitForSelector('.qc-dlg[open] #qcLp');
  assert.equal(await page.inputValue('#qcLu'), 'admin');
  assert.equal(await page.inputValue('#text'), '# nội dung đang soạn dở'); // không bị chuyển trang
  await page.keyboard.press('Escape');
  assert.equal(await page.isVisible('.qc-dlg'), true); // Esc không đóng hộp khi còn hết phiên
  await page.fill('#qcLp', 'sai-mat-khau');
  await page.click('.qc-dlg .ok');
  await page.waitForFunction(() => document.querySelector('.qc-dlg .err').textContent);
  await page.fill('#qcLp', 'y');
  await page.click('.qc-dlg .ok');
  await page.waitForFunction(() => !document.querySelector('.qc-dlg'));
  expired = false;
  assert.equal(await page.inputValue('#text'), '# nội dung đang soạn dở');
  // mất mạng: dải báo hiện, có mạng lại thì ẩn
  await page.context().setOffline(true);
  await page.click('#check');
  await page.waitForSelector('.qc-net:not([hidden])');
  assert.match(await page.innerText('.qc-net'), /Mất kết nối/);
  assert.equal(await page.inputValue('#text'), '# nội dung đang soạn dở');
  await page.context().setOffline(false);
  await page.waitForSelector('.qc-net', { state: 'hidden' });
});

test('Tài khoản chưa được giao dự án: trang hiện trạng thái trống rõ ràng', async () => {
  await post('/api/admin/users', { user: 'chua-du-an', password: TEST_PW });
  const login = await fetch(`${BASE}/api/login`, { method: 'POST', body: JSON.stringify({ user: 'chua-du-an', password: TEST_PW }) });
  browser ??= await chromium.launch();
  const page = await (await browser.newContext({ extraHTTPHeaders: { cookie: login.headers.get('set-cookie').split(';')[0] } })).newPage();
  await page.goto(BASE + '/');
  await page.waitForSelector('.qc-noproject');
  assert.match(await page.innerText('.qc-noproject'), /chưa được giao dự án nào/);
  assert.equal(await page.locator('.qc-new').count(), 0); // User không có nút Tạo dự án
});

test('Bộ lọc đã lưu nhớ cả môi trường: áp dụng ở môi trường khác thì chuyển về môi trường đã lưu', async () => {
  const a = await ensureEnv('Dev'), b = await ensureEnv('UAT');
  const page = await newPage();
  await page.addInitScript(([env]) => { if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); localStorage.setItem('qc_env', env); } }, [a]);
  await page.goto(BASE + '/');
  await page.waitForSelector('#cases input[data-name]');
  assert.equal(await page.inputValue('#navEnv'), a);
  await page.fill('#q', 'kho');
  await page.click('#saveFilter');
  assert.match(await page.innerText('#dlgText'), /nhớ cả môi trường/);
  await page.fill('#dlgInput', 'Kho ở Dev');
  await page.click('#dlgYes');
  await page.waitForFunction(() => document.querySelector('#msg').textContent.includes('Đã lưu bộ lọc'));
  await page.selectOption('#navEnv', b); // sang môi trường khác (tải lại trang)
  await page.waitForFunction((env) => document.querySelector('#navEnv')?.value === env, b);
  await page.waitForSelector('#cases input[data-name]');
  await page.fill('#q', '');
  await page.selectOption('#saved', 'Kho ở Dev');
  await page.waitForFunction((env) => document.querySelector('#navEnv')?.value === env && document.querySelector('#q').value === 'kho', a);
  assert.match(await page.innerText('#msg'), /Đã chuyển sang môi trường Dev và áp dụng bộ lọc "Kho ở Dev"/);
});

test('Kết quả chạy: lỗi hiện mong đợi/thực tế và gợi ý; mở từ Tổng quan thì cuộn tới đúng kịch bản; Tổng quan bỏ qua phản hồi đến trễ', async () => {
  const at = new Date(Date.now() - 2 * 3600e3), id = at.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  mkdirSync(join(root, 'runs', id), { recursive: true });
  const file = 'features/default/ban-hang/goi-y.feature';
  const failed = (title, error, raw) => ({ file, title, tags: [], status: 'failed', step: 'Thì kiểm tra', error, raw });
  meta(id, { startedAt: at.toISOString(), finishedAt: at.toISOString(), status: 'failed', files: [file], stats: { passed: 0, failed: 3 }, tests: [
    failed('So giá trị', 'Giá trị không khớp: mong đợi "Done", thực tế "Ready"', 'Error: expect(locator).toHaveText(expected) failed\n\nExpected: "Done"\nReceived: "Ready"'),
    failed('Thiếu nút', 'Không thấy hoặc không bấm được "Confirm" trên màn hình (hết thời gian chờ)', 'Error: locator.click: Timeout'),
    failed('Lỗi lạ', 'Lỗi không rõ', 'boom'),
  ] });
  try {
    const page = await newPage();
    await page.goto(`${BASE}/results?run=${id}&t=${encodeURIComponent('Thiếu nút')}`);
    await page.waitForSelector('.sc.focus');
    assert.equal(await page.getAttribute('.sc.focus', 'data-title'), 'Thiếu nút');
    const text = await page.innerText('tr.detail');
    assert.match(text, /Mong đợi: "Done"[\s\S]*Thực tế: "Ready"/);
    assert.match(text, /Giá trị trên màn hình khác với kịch bản/);
    assert.match(text, /Chữ này không có trên màn hình lúc đó/);
    assert.match(text, /Xem ảnh màn hình lúc lỗi/);
    // Tổng quan: phản hồi cũ đến sau không ghi đè kết quả mới
    const dash = await newPage();
    let n = 0;
    await dash.route('**/api/dashboard*', async (r) => {
      const real = await (await r.fetch()).json();
      if (++n === 1) { await new Promise((ok) => setTimeout(ok, 1200)); return r.fulfill({ json: { ...real, runs: 111 } }); } // lần tải đầu trả chậm, số liệu "cũ"
      return r.fulfill({ json: { ...real, runs: 222 } });
    });
    await dash.goto(BASE + '/dashboard');
    await dash.waitForSelector('#env option', { state: 'attached' });
    await dash.selectOption('#days', '7');
    await dash.waitForSelector('.tile b:text-is("222")');
    await dash.waitForTimeout(1500);
    assert.equal(await dash.locator('.tile b:text-is("111")').count(), 0);
  } finally { rmSync(join(root, 'runs', id), { recursive: true, force: true }); }
});

test('Điện thoại 390px: lỗi cú pháp dài ở Soạn kịch bản và mọi hộp thoại vừa khung nhìn', async () => {
  browser ??= await chromium.launch();
  const page = await (await browser.newContext({ extraHTTPHeaders: { cookie }, viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true })).newPage();
  const noOverflow = async (what) => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true, `${what}: trang bị tràn ngang`);
  const dialogFits = async (sel, what) => { const r = await page.$eval(sel, (d) => { const b = d.getBoundingClientRect(); return { l: b.left, r: b.right, t: b.top, b: b.bottom, w: innerWidth, h: innerHeight }; }); assert.ok(r.l >= 0 && r.r <= r.w + 1 && r.t >= 0 && r.b <= r.h + 1, `${what}: hộp thoại tràn khung nhìn ${JSON.stringify(r)}`); };
  // Soạn kịch bản: thông báo lỗi cú pháp rất dài, không có khoảng trắng
  await page.goto(BASE + '/editor');
  await page.waitForFunction(() => document.querySelector('#text').value.includes('Kịch bản'));
  await page.route('**/api/check**', (r) => r.fulfill({ json: { errors: ['Dòng 3: ' + 'khong-co-khoang-trang-'.repeat(12) + '\nDòng 7: Bước "' + 'x'.repeat(150) + '" không có trong bộ từ khoá'], warnings: [] } }));
  await page.click('#check');
  await page.waitForFunction(() => document.querySelector('#msg').textContent.includes('Có lỗi'));
  await noOverflow('lỗi cú pháp dài');
  // hộp 3 lựa chọn (chưa lưu) và hộp ghi đè
  await page.fill('#text', '# sửa dở');
  await page.evaluate(() => { window.qcGuard(); });
  await page.waitForSelector('.qc-dlg[open]');
  await dialogFits('.qc-dlg', 'chưa lưu');
  await page.click('.qc-dlg [value=stay]');
  // Kết quả chạy: hộp Theo dõi lỗi, hộp chạy lại
  const at = new Date(Date.now() - 3600e3), id = at.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  mkdirSync(join(root, 'runs', id), { recursive: true });
  meta(id, { startedAt: at.toISOString(), status: 'failed', files: ['features/default/ban-hang/a.feature'], stats: { passed: 0, failed: 1 }, tests: [{ file: 'features/default/ban-hang/a.feature', title: 'T', tags: [], status: 'failed', step: 'Khi bấm', error: 'x'.repeat(200), raw: 'y' }] });
  try {
    await page.goto(`${BASE}/results?run=${id}`);
    await page.waitForSelector('[data-tk]');
    await page.click('[data-tk]');
    await dialogFits('#tkDlg', 'theo dõi lỗi');
    await page.click('#tkNo');
    await page.click(`[data-retry="${id}"]`);
    await page.waitForSelector('#dlg[open]');
    await dialogFits('#dlg', 'chạy lại');
    await page.click('#dlgNo');
    await noOverflow('kết quả chạy');
  } finally { rmSync(join(root, 'runs', id), { recursive: true, force: true }); }
  // Kịch bản: xem trước nhập file, lưu bộ lọc
  await page.goto(BASE + '/');
  await page.waitForSelector('#cases input[data-name]');
  await page.setInputFiles('#up', [{ name: 'tên-rất-dài-' + 'a'.repeat(60) + '.feature', mimeType: 'text/plain', buffer: Buffer.from(FEATURE('Kịch bản có tên rất dài ' + 'b'.repeat(80))) }]);
  await page.waitForSelector('#upDlg[open]');
  await dialogFits('#upDlg', 'xem trước nhập file');
  await page.click('#upNo');
  await page.fill('#q', 'kho');
  await page.click('#saveFilter');
  await dialogFits('#dlg', 'lưu bộ lọc');
  await page.click('#dlgNo');
  await noOverflow('kịch bản');
  // Cấu hình: hộp xác nhận xoá, hộp hết phiên
  await ensureEnv('Dev');
  await page.goto(BASE + '/settings#env');
  await page.waitForSelector('#envs [data-act=del]');
  await page.click('#envs [data-act=del]');
  await dialogFits('#dlg', 'xoá môi trường');
  await page.click('#dlgNo');
  await page.evaluate(() => fetch('/api/zz').catch(() => {}));
  await page.route('**/api/state', (r) => r.fulfill({ status: 401, json: { errors: ['hết phiên'] } }));
  await page.evaluate(() => fetch('/api/state'));
  await page.waitForSelector('.qc-dlg[open] #qcLp');
  await dialogFits('.qc-dlg', 'hết phiên');
});

test('Kịch bản: nút Dừng ở banner đang chạy hỏi xác nhận rồi gửi lệnh dừng', async () => {
  await ensureEnv('Dev');
  const run = await post('/api/run?file=' + encodeURIComponent('features/default/ban-hang/a.feature'));
  assert.equal(run.status, 200);
  try {
    const page = await newPage();
    await page.goto(BASE + '/');
    await page.waitForSelector('#banner:not([hidden]) [data-stop]');
    await page.click('#banner [data-stop]');
    await page.waitForSelector('.qc-dlg[open]');
    assert.match(await page.innerText('.qc-dlg'), /Dừng lần chạy đang diễn ra/);
    await page.click('.qc-dlg [value=yes]');
    for (let i = 0; i < 80 && (await get('/api/state')).body.runs.find((r) => r.id === run.body.id)?.status !== 'stopped'; i++) await new Promise((r) => setTimeout(r, 250));
    assert.equal((await get('/api/state')).body.runs.find((r) => r.id === run.body.id).status, 'stopped');
  } finally { if ((await get('/api/state')).body.running) await post('/api/stop'); }
  for (let i = 0; i < 60 && (await get('/api/state')).body.running; i++) await new Promise((r) => setTimeout(r, 250));
});

test('Soạn kịch bản: đổi tên trong lúc kiểm tra file thì vẫn ghi đúng tên đã chụp; lỗi 500 khi kiểm tra thì không ghi', async () => {
  const page = await newPage();
  await page.route('**/api/ai?**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ summary: 'Ổn', issues: [] }) }));
  await page.goto(BASE + '/editor');
  await page.waitForFunction(() => document.querySelector('#text').value.includes('Kịch bản'));
  await page.fill('#name', 'doi-ten-a.feature');
  let release; const gate = new Promise((ok) => (release = ok));
  const saved = [];
  await page.route('**/api/save?**', (r) => { saved.push(decodeURIComponent(new URL(r.request().url()).searchParams.get('path'))); return r.continue(); });
  await page.route('**/api/file?**', async (r) => { await gate; await r.fulfill({ status: 404, body: 'Không có file' }); });
  await page.click('#save');
  await page.fill('#name', 'doi-ten-b.feature'); // đổi tên khi GET kiểm tra file còn đang chờ
  release();
  await page.waitForFunction(() => document.querySelector('#msg').textContent.includes('Đã lưu'));
  assert.deepEqual(saved, ['features/default/doi-ten-a.feature']);
  assert.equal(await page.innerText('#state'), 'Chưa lưu'); // ô tên đang là B, file đã lưu là A
  await page.unroute('**/api/file?**');
  await page.route('**/api/file?**', (r) => r.fulfill({ status: 500, body: 'lỗi' }));
  await page.click('#save');
  await page.waitForFunction(() => document.querySelector('#msg').textContent.includes('không kiểm tra được file đã có'));
  assert.equal(saved.length, 1); // HTTP 500 không được coi là "chưa có file"
});

test('Soạn kịch bản: "Lưu rồi tiếp tục" mà vừa sửa tiếp trong lúc chờ lưu thì không cho đổi dự án/môi trường', async () => {
  const a = await ensureEnv('Dev'), b = await ensureEnv('UAT');
  const page = await newPage();
  await page.addInitScript(([env]) => { if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); localStorage.setItem('qc_env', env); } }, [a]);
  await page.goto(BASE + '/editor');
  await page.waitForFunction(() => document.querySelector('#text').value.includes('Kịch bản'));
  assert.equal(await page.inputValue('#navEnv'), a);
  await page.evaluate(() => { window.notReloaded = true; });
  await page.fill('#name', 'guard-a.feature');
  const saves = [];
  page.on('request', (r) => { if (r.url().includes('/api/save')) saves.push(r.headers()['x-env']); });
  let release; const gate = new Promise((ok) => (release = ok));
  let hit = false;
  await page.route('**/api/file?**', async (r) => { hit = true; await gate; await r.fulfill({ status: 404, body: 'Không có file' }); });
  await page.selectOption('#navEnv', b); // đổi môi trường trên thanh trên → hỏi vì đang sửa dở
  await page.waitForSelector('.qc-dlg[open]');
  await page.click('.qc-dlg [value=save]');
  while (!hit) await page.waitForTimeout(50); // save() đã chụp tên và nội dung xong mới sửa tiếp
  await page.fill('#name', 'guard-b.feature'); // sửa tiếp khi GET kiểm tra file còn đang chờ
  const saved = page.waitForResponse((r) => r.url().includes('/api/save'));
  release();
  await saved;
  await page.waitForFunction((env) => document.querySelector('#navEnv').value === env, a); // ô chọn trả về môi trường cũ
  // bản hiện tại chưa được lưu: không tải lại, bộ chọn/localStorage vẫn là môi trường cũ, request gửi đúng môi trường đó
  assert.equal(await page.evaluate(() => window.notReloaded), true);
  assert.equal(await page.innerText('#state'), 'Chưa lưu');
  assert.equal(await page.evaluate(() => localStorage.getItem('qc_env')), a);
  assert.deepEqual(saves, [a]);
  // lưu đúng bản đang soạn thì chuyển môi trường bình thường
  await page.unroute('**/api/file?**');
  await page.selectOption('#navEnv', b);
  await page.waitForSelector('.qc-dlg[open]');
  await page.click('.qc-dlg [value=save]');
  await page.waitForFunction((env) => !window.notReloaded && document.querySelector('#navEnv')?.value === env, b);
  assert.equal(await page.evaluate(() => localStorage.getItem('qc_env')), b);
  assert.deepEqual(saves, [a, a]);
});

test('Soạn kịch bản: "Dùng bản đề xuất" của AI bật cờ chưa lưu (#113)', async () => {
  const page = await newPage();
  await page.route('**/api/ai?**', (r) => r.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ summary: 'AI đề xuất tối ưu', issues: [], suggestion: FEATURE('Bản đề xuất AI') }),
  }));
  await page.goto(BASE + '/editor');
  await page.waitForFunction(() => document.querySelector('#text').value.includes('Kịch bản'));
  await page.waitForSelector('#aibtn:not([hidden])');
  await page.fill('#name', 'ai-dirty.feature');
  await page.click('#save');
  await page.waitForFunction(() => document.querySelector('#state').textContent.trim() === 'Đã lưu');
  await page.click('#aibtn'); // Lưu không tự gọi AI
  await page.waitForSelector('#ai summary');
  await page.click('#ai summary');
  await page.waitForSelector('#ai .apply');
  await page.click('#ai .apply');
  assert.match(await page.inputValue('#text'), /Bản đề xuất AI/);
  assert.equal(await page.innerText('#state'), 'Chưa lưu');
  // window.qcGuard cảnh báo khi còn thay đổi chưa lưu
  const guarding = page.evaluate(() => window.qcGuard());
  await page.waitForSelector('.qc-dlg[open]');
  assert.match(await page.innerText('.qc-dlg'), /Kịch bản đang soạn chưa lưu/);
  await page.click('.qc-dlg [value=stay]');
  assert.equal(await guarding, false);
});

test('Cấu hình: đang lưu thì không sửa tiếp được, phản hồi của server không ghi đè nội dung vừa gõ', async () => {
  const page = await newPage();
  await page.goto(BASE + '/settings');
  await page.waitForSelector('#fp');
  let release; const gate = new Promise((ok) => (release = ok));
  let hit = false;
  await page.route('**/api/admin/project', async (r) => { if (r.request().method() === 'POST') { hit = true; await gate; } await r.continue(); });
  await page.fill('#name', 'Dự án đổi tên A');
  await page.click('#fp button[type=submit]');
  while (!hit) await page.waitForTimeout(50);
  assert.equal(await page.$eval('#page', (e) => e.inert), true); // ô nhập bị khoá cho tới khi server trả lời
  release();
  await page.waitForFunction(() => !document.querySelector('#page').inert);
  assert.equal(await page.inputValue('#name'), 'Dự án đổi tên A');
  assert.equal(await page.isHidden('#dirtyBadge'), true);
});

test('Sinh AI: sinh lại khi bản nháp chưa lưu thì hỏi; lỗi khi sinh lại vẫn giữ bản nháp trên màn hình', async () => {
  const page = await newPage();
  await aiDraft(page);
  await page.fill('#text', FEATURE('Bản đã sửa tay'));
  await page.click('#gen');
  await page.waitForSelector('#dlg[open]');
  await page.click('#dlgNo'); // thôi: không sinh, không mất chỉnh sửa
  assert.match(await page.inputValue('#text'), /Bản đã sửa tay/);
  await page.unroute('**/api/generate?**');
  await page.route('**/api/generate?**', (r) => r.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ errors: ['AI lỗi'] }) }));
  await page.click('#gen');
  await page.waitForSelector('#dlg[open]');
  await page.click('#dlgYes');
  await page.waitForFunction(() => document.querySelector('#msg').textContent.includes('AI lỗi'));
  assert.equal(await page.isHidden('#out'), false); // thấy lại bản nháp để lưu
  assert.match(await page.inputValue('#text'), /Bản đã sửa tay/);
});

test('AI kiểm tra các file đã chọn: gọi lần lượt từng file đã chọn, một file lỗi không chặn file sau', async () => {
  const page = await newPage();
  const asked = [];
  await page.route('**/api/ai?**', (r) => {
    const path = new URL(r.request().url()).searchParams.get('path');
    asked.push(path);
    return asked.length === 1 ? r.fulfill({ status: 504, contentType: 'text/html', body: '<html>Gateway Time-out</html>' })
      : r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ file: path.split('/').pop(), summary: 'Ổn', issues: [] }) });
  });
  await page.goto(BASE + '/');
  await page.waitForSelector('#cases [data-name]');
  await page.waitForFunction(() => /\d+ file/.test(document.querySelector('#aiSel').textContent));
  const n = Number((await page.innerText('#aiSel')).match(/(\d+) file/)[1]); // các test trước có thể đã thêm file
  assert.ok(n >= 2);
  await page.click('#aiSel');
  await page.waitForFunction((n) => document.querySelectorAll('#ai .ai').length === n && !document.querySelector('#aiSel').disabled, n);
  assert.equal(asked.length, n);
  assert.match(await page.innerText('#ai'), /HTTP 504/);
  assert.match(await page.innerText('#ai'), /AI nhận xét \(a\.feature\)/);
  // bỏ chọn 1 file thì chỉ gửi file còn lại
  asked.length = 0;
  await page.uncheck('#cases [data-name]:first-of-type >> nth=0');
  await page.click('#aiSel');
  await page.waitForFunction((n) => document.querySelectorAll('#ai .ai').length === n - 1 && !document.querySelector('#aiSel').disabled, n);
  assert.equal(asked.length, n - 1);
});

const rawGet = (path) => new Promise((resolve, reject) => {
  const req = http.request({ host: '127.0.0.1', port: PORT, path }, (res) => {
    res.resume();
    resolve({ status: res.statusCode });
  });
  req.on('error', reject);
  req.end();
});

test('URL sai percent-encoding hoặc URL lỗi (//, /%ZZ) trả về 400, không làm sập server (#108)', async () => {
  const rSlash = await rawGet('//');
  assert.equal(rSlash.status, 400);

  const rMalformed = await rawGet('/%ZZ');
  assert.equal(rMalformed.status, 400);

  // Tiến trình server không thoát
  assert.equal(server.exitCode, null);

  // Ngay sau đó GET /login không kèm cookie vẫn trả 200
  const loginRes = await fetch(`${BASE}/login`, { redirect: 'manual' });
  assert.equal(loginRes.status, 200);

  // URL hợp lệ vẫn định tuyến và kiểm tra đăng nhập như trước (chưa đăng nhập: trang HTML → 302 /login, API → 401)
  const htmlRes = await fetch(`${BASE}/`, { redirect: 'manual' });
  assert.equal(htmlRes.status, 302);
  assert.match(htmlRes.headers.get('location'), /\/login/);

  const apiRes = await fetch(`${BASE}/api/state`);
  assert.equal(apiRes.status, 401);
});

test('GET /api/file?download=1: tải file ở dự án thứ 2 trở đi không kèm x-project trả 200, file dự án không được thấy trả 404 (#112)', async () => {
  const p2 = (await post('/api/admin/projects', { name: 'Dự án hai 112' })).body.id;
  const p3 = (await post('/api/admin/projects', { name: 'Dự án ba 112' })).body.id;

  const u = 'user-112';
  await post('/api/admin/users', { user: u, password: TEST_PW });
  await post('/api/admin/project-users', { users: [u] }, { 'x-project': 'default' });
  await post('/api/admin/project-users', { users: [u] }, { 'x-project': p2 });

  const text2 = FEATURE('Kịch bản dự án 2');
  const text3 = FEATURE('Kịch bản dự án 3');
  mkdirSync(join(root, 'features', p2), { recursive: true });
  writeFileSync(join(root, 'features', p2, 'demo2.feature'), text2);
  mkdirSync(join(root, 'features', p3), { recursive: true });
  writeFileSync(join(root, 'features', p3, 'demo3.feature'), text3);

  const login = await fetch(`${BASE}/api/login`, { method: 'POST', body: JSON.stringify({ user: u, password: TEST_PW }) });
  const uCookie = login.headers.get('set-cookie').split(';')[0];

  // 1. Tải file ở dự án thứ 2 CÓ download=1, KHÔNG kèm x-project -> trả 200 + nội dung đúng
  const res2 = await fetch(`${BASE}/api/file?download=1&path=features/${p2}/demo2.feature`, { headers: { cookie: uCookie } });
  assert.equal(res2.status, 200);
  assert.equal(await res2.text(), text2);
  assert.match(res2.headers.get('content-disposition') || '', /demo2\.feature/);

  // Thử cả file .xlsx của dự án thứ 2
  mkdirSync(join(root, 'testcases', p2), { recursive: true });
  writeFileSync(join(root, 'testcases', p2, 'demo2.xlsx'), 'excel-data');
  const resXlsx = await fetch(`${BASE}/api/file?download=1&path=testcases/${p2}/demo2.xlsx`, { headers: { cookie: uCookie } });
  assert.equal(resXlsx.status, 200);
  assert.equal(await resXlsx.text(), 'excel-data');

  // 2. Tải file ở dự án không được thấy CÓ download=1, KHÔNG kèm x-project -> 404
  const res3 = await fetch(`${BASE}/api/file?download=1&path=features/${p3}/demo3.feature`, { headers: { cookie: uCookie } });
  assert.equal(res3.status, 404);

  // 3. Đường dẫn không hợp lệ hoặc file không tồn tại -> 404
  assert.equal((await fetch(`${BASE}/api/file?download=1&path=../package.json`, { headers: { cookie: uCookie } })).status, 404);
  assert.equal((await fetch(`${BASE}/api/file?download=1&path=features/${p2}/nonexistent.feature`, { headers: { cookie: uCookie } })).status, 404);

  // 4. Không có download: giữ nguyên hành vi cũ (không có x-project thì 404 vì fallback về default; có x-project thì 200)
  const resNoDl = await fetch(`${BASE}/api/file?path=features/${p2}/demo2.feature`, { headers: { cookie: uCookie } });
  assert.equal(resNoDl.status, 404);
  const resWithHeader = await fetch(`${BASE}/api/file?path=features/${p2}/demo2.feature`, { headers: { cookie: uCookie, 'x-project': p2 } });
  assert.equal(resWithHeader.status, 200);
  assert.equal(await resWithHeader.text(), text2);
});

test('Issue #109: thu hồi phiên sau reset mật khẩu, xoá tài khoản; tạo lại cùng tên cookie cũ vẫn 401', async () => {
  const u = 'audit-user-109';
  const NEW_PW = randomBytes(9).toString('hex'); // hằng sinh ngẫu nhiên như TEST_PW để công cụ quét bí mật không bắt nhầm
  const RECREATED_PW = randomBytes(9).toString('hex');

  // 1. Admin tạo tài khoản u (own: true)
  const createRes = await post('/api/admin/users', { user: u, password: TEST_PW, own: true });
  assert.equal(createRes.status, 200);

  // u đăng nhập và giữ cookie phiên cũ (cookieOld)
  const loginRes1 = await fetch(`${BASE}/api/login`, {
    method: 'POST',
    body: JSON.stringify({ user: u, password: TEST_PW }),
  });
  assert.equal(loginRes1.status, 200);
  const cookieOld = loginRes1.headers.get('set-cookie').split(';')[0];

  // Cookie cũ gọi /api/state thành công
  const stateOldBefore = await fetch(`${BASE}/api/state`, { headers: { cookie: cookieOld } });
  assert.equal(stateOldBefore.status, 200);

  // 2. Admin đổi mật khẩu của u
  const resetRes = await post('/api/admin/users', { user: u, password: NEW_PW, own: true });
  assert.equal(resetRes.status, 200);

  // Admin thực hiện thao tác không bị mất phiên
  const adminState1 = await fetch(`${BASE}/api/state`, { headers: { cookie } });
  assert.equal(adminState1.status, 200);

  // Cookie cũ nhận 401 sau khi reset mật khẩu
  const stateOldAfterReset = await fetch(`${BASE}/api/state`, { headers: { cookie: cookieOld } });
  assert.equal(stateOldAfterReset.status, 401);

  // Đăng nhập bằng mật khẩu mới vẫn được
  const loginRes2 = await fetch(`${BASE}/api/login`, {
    method: 'POST',
    body: JSON.stringify({ user: u, password: NEW_PW }),
  });
  assert.equal(loginRes2.status, 200);
  const cookieNew = loginRes2.headers.get('set-cookie').split(';')[0];
  const stateNew = await fetch(`${BASE}/api/state`, { headers: { cookie: cookieNew } });
  assert.equal(stateNew.status, 200);

  // 3. Admin xoá tài khoản u
  const delRes = await post('/api/admin/users/delete', { user: u });
  assert.equal(delRes.status, 200);

  // Admin thực hiện thao tác xoá không bị mất phiên
  const adminState2 = await fetch(`${BASE}/api/state`, { headers: { cookie } });
  assert.equal(adminState2.status, 200);

  // Cả cookie cũ và cookie mới (của tài khoản đã bị xoá) đều nhận 401 ngay sau xoá
  const stateOldAfterDel = await fetch(`${BASE}/api/state`, { headers: { cookie: cookieOld } });
  assert.equal(stateOldAfterDel.status, 401);
  const stateNewAfterDel = await fetch(`${BASE}/api/state`, { headers: { cookie: cookieNew } });
  assert.equal(stateNewAfterDel.status, 401);

  // 4. Admin tạo lại tài khoản cùng tên u (own: true, mật khẩu khác)
  const recreateRes = await post('/api/admin/users', { user: u, password: RECREATED_PW, own: true });
  assert.equal(recreateRes.status, 200);

  // Đăng nhập tài khoản mới
  const loginRes3 = await fetch(`${BASE}/api/login`, {
    method: 'POST',
    body: JSON.stringify({ user: u, password: RECREATED_PW }),
  });
  assert.equal(loginRes3.status, 200);
  const cookieRecreated = loginRes3.headers.get('set-cookie').split(';')[0];
  const stateRecreated = await fetch(`${BASE}/api/state`, { headers: { cookie: cookieRecreated } });
  assert.equal(stateRecreated.status, 200);
  const pRecreatedId = (await stateRecreated.json()).project.id;

  // Cookie cũ và cookie thứ 2 vẫn nhận 401
  const stateOldOnRecreated = await fetch(`${BASE}/api/state`, { headers: { cookie: cookieOld } });
  assert.equal(stateOldOnRecreated.status, 401);
  const stateNewOnRecreated = await fetch(`${BASE}/api/state`, { headers: { cookie: cookieNew } });
  assert.equal(stateNewOnRecreated.status, 401);

  // Cookie cũ không xem hoặc sửa được dự án của tài khoản mới
  const getProjOld = await fetch(`${BASE}/api/admin/project`, {
    headers: { cookie: cookieOld, 'x-project': pRecreatedId },
  });
  assert.equal(getProjOld.status, 401);

  const editProjOld = await fetch(`${BASE}/api/admin/project`, {
    method: 'POST',
    headers: { cookie: cookieOld, 'x-project': pRecreatedId },
    body: JSON.stringify({ name: 'Dự án đã bị sửa' }),
  });
  assert.equal(editProjOld.status, 401);

  // 5. Đăng xuất vẫn hoạt động đúng như cũ
  const logoutRes = await fetch(`${BASE}/api/logout`, {
    method: 'POST',
    headers: { cookie: cookieRecreated },
  });
  assert.equal(logoutRes.status, 200);
  const stateAfterLogout = await fetch(`${BASE}/api/state`, { headers: { cookie: cookieRecreated } });
  assert.equal(stateAfterLogout.status, 401);
});

test('AI kiểm tra chỉ có góp ý: bấm "Nhờ AI tự sửa" gọi lại với fix=1, rồi một nút AI sửa tất cả', async () => {
  const page = await newPage();
  const urls = [];
  await page.route('**/api/ai?**', (r) => {
    urls.push(r.request().url());
    const fix = r.request().url().includes('fix=1');
    return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ summary: 'Có góp ý', issues: [{ line: 1, level: 'cảnh báo', message: 'Thiếu bước' }], suggestion: fix ? FEATURE('Bản AI sửa') : '', fix, file: 'a.feature' }) });
  });
  await page.goto(BASE + '/');
  await page.waitForSelector('#cases [data-ai]');
  await page.click('#cases [data-ai] >> nth=0');
  await page.click('.ai .retry');
  await page.waitForSelector('.ai .apply');
  assert.equal(await page.locator('.ai .retry').count(), 0);
  assert.deepEqual(urls.map((u) => u.includes('fix=1')), [false, true]);
});

/** Trỏ AI của dự án default tới gateway giả cho riêng bài thử Chat AI (đặt AI qua biến môi trường làm các bài khác mất khoá hệ thống); xong thì trả về mặc định */
const withGatewayAi = async (fn) => {
  const save = async (ai) => { const name = (await (await fetch(`${BASE}/api/admin/project`, { headers: { cookie } })).json()).name; await fetch(`${BASE}/api/admin/project`, { method: 'POST', headers: { cookie }, body: JSON.stringify({ name, ai }) }); };
  await save({ provider: 'custom', baseUrl: `http://127.0.0.1:${gateway.address().port}/v1`, model: 'fake', apiKey: 'khoa-gia' });
  try { await fn(); } finally { await save({}); }
};

test('Chat AI: câu trả lời chảy dần, ngữ cảnh dự án tới AI, đề xuất mở trình soạn thảo chưa lưu, Dừng giữ phần đã có, xoá lịch sử', () => withGatewayAi(async () => {
  const page = await newPage();
  await page.goto(BASE + '/chat');
  await page.waitForSelector('#chips button');
  await page.selectOption('#file', 'features/default/ban-hang/a.feature');
  await page.fill('#q', 'Có bao nhiêu file?');
  await page.click('#send');
  await page.waitForFunction(() => !document.querySelector('#send').hidden && document.querySelector('.msg.assistant b'));
  assert.match(await page.innerText('.msg.assistant'), /Có 2 file kịch bản\.\s*Bán hàng\s*Kho/); // **đậm** và danh sách được vẽ
  const sys = lastChat.messages[0].content;
  assert.match(sys, /features\/default\/kho\/a\.feature/); // danh sách kịch bản của dự án
  assert.match(sys, /Kịch bản QC đang đính kèm: features\/default\/ban-hang\/a\.feature/);
  assert.equal(lastChat.stream, true);
  // kịch bản AI đề xuất: có nút mở trình soạn thảo, cú pháp được máy kiểm tra, mở ra là bản chưa lưu của file đang đính kèm
  await page.fill('#q', 'viết giúp kịch bản');
  await page.click('#send');
  await page.waitForSelector('.tools .chk.ok');
  assert.match(await page.innerText('.tools'), /sửa ban-hang\/a\.feature/);
  assert.equal(lastChat.messages.length, 4); // lịch sử 2 lượt gửi kèm cho AI
  await page.reload(); // lịch sử lưu theo dự án + người dùng
  await page.waitForSelector('.tools button');
  assert.equal(await page.locator('.msg').count(), 4);
  await page.click('button[data-act=open]');
  await page.waitForURL(/editor\?path=features%2Fdefault%2Fban-hang%2Fa\.feature/);
  await page.waitForSelector('#undoAi');
  assert.match(await page.inputValue('#text'), /Tính năng: Mới/);
  assert.equal(await page.innerText('#state'), 'Chưa lưu');
  // Dừng giữa chừng: phần đã trả lời được giữ, mở lại vẫn thấy
  await page.goto(BASE + '/chat');
  await page.fill('#q', 'trả lời chậm');
  await page.click('#send');
  await page.waitForFunction(() => document.querySelector('.msg.assistant:last-child')?.innerText.includes('Đang trả lời'));
  await page.click('#stop');
  await page.waitForFunction(() => !document.querySelector('#send').hidden);
  await page.reload();
  assert.match(await page.locator('.msg.assistant').last().innerText(), /Đang trả lời[\s\S]*đã dừng/);
  // xoá lịch sử
  await page.click('#clear');
  await page.click('.qc-dlg .ok');
  await page.waitForFunction(() => !document.querySelector('.msg'));
  assert.deepEqual((await get('/api/chat')).body.messages, []);
}));

test('Chat AI: file .feature dài (300 kịch bản) không báo "quá dài": AI nhận mục lục + kịch bản được hỏi, đề xuất sửa được ghép vào cả file', () => withGatewayAi(async () => {
  const rel = 'features/default/lon/big.feature';
  mkdirSync(join(root, 'features/default/lon'), { recursive: true });
  writeFileSync(join(root, rel), '# language: vi\nTính năng: Test case theo nhóm\n\n' + Array.from({ length: 300 }, (_, i) => `  # ===== TC-${10001 + i} ghi chú ${'x'.repeat(60)}\n  @tc-${10001 + i} @nhom-${i % 2 ? 'b' : 'a'}\n  Kịch bản: TC-${10001 + i} Tạo mục số ${10001 + i}\n    Biết mở menu "Sales > Orders"\n    Thì kiểm tra thấy chữ "Orders"\n`).join('\n'));
  try {
    const page = await newPage();
    await page.goto(BASE + '/chat');
    await page.waitForSelector('#chips button');
    await page.selectOption('#file', rel);
    await page.fill('#q', 'Kịch bản có bao nhiêu test case? Và sửa TC-10002 giúp tôi');
    await page.click('#send');
    await page.waitForSelector('.tools .chk.ok');
    assert.equal(await page.locator('.msg.assistant.err').count(), 0);
    const sys = lastChat.messages[0].content;
    assert.match(sys, /Tổng số kịch bản trong file: 300/);
    assert.match(sys, /Kịch bản: TC-10002 Tạo mục số 10002/);
    assert.ok(!sys.includes('Kịch bản: TC-10100 Tạo mục số 10100'));
    await page.screenshot({ path: process.env.QC_SHOT_DIR ? join(process.env.QC_SHOT_DIR, 'big-chat-desktop.png') : undefined, type: 'png' }).catch(() => {});
    await page.click('button[data-act=open]');
    await page.waitForURL(/editor\?path=features%2Fdefault%2Flon%2Fbig\.feature/);
    await page.waitForSelector('#undoAi');
    const text = await page.inputValue('#text');
    assert.equal((text.match(/Kịch bản:/g) ?? []).length, 300); // ghép vào file đầy đủ, không mất 299 kịch bản còn lại
    assert.match(text, /TC-10002 Tạo mục số 10002\n\s+Biết mở menu "CRM > Pipeline"/);
    assert.match(text, /# ===== TC-10002 ghi chú/);
    // không đính kèm, hỏi theo mã: hệ thống tự tìm kịch bản trong file của dự án
    await (await fetch(`${BASE}/api/chat`, { method: 'POST', headers: { cookie }, body: JSON.stringify({ message: 'Vì sao TC-10150 lỗi?' }) })).text();
    assert.match(lastChat.messages[0].content, /Kịch bản: TC-10150 Tạo mục số 10150/);
    assert.ok(!lastChat.messages[0].content.includes('Kịch bản: TC-10151 '));
    assert.equal((await fetch(`${BASE}/api/chat/merge`, { method: 'POST', headers: { cookie }, body: JSON.stringify({ file: rel, text: 'x' }) })).status, 400);
  } finally { rmSync(join(root, 'features/default/lon'), { recursive: true, force: true }); await fetch(`${BASE}/api/chat/clear`, { method: 'POST', headers: { cookie } }); }
}));

test('Chat AI: đóng trang giữa chừng thì AI vẫn trả lời xong trên máy chủ, mở lại thấy đủ; nút Dừng mới ngắt', () => withGatewayAi(async () => {
  const ctl = new AbortController();
  const r = await fetch(`${BASE}/api/chat`, { method: 'POST', headers: { cookie }, body: JSON.stringify({ message: 'trả lời bền vững' }), signal: ctl.signal });
  await r.body.getReader().read(); // đã nhận đoạn đầu
  ctl.abort(); // QC đóng trang
  assert.equal((await get('/api/chat')).body.busy, true);
  assert.equal((await get('/api/chat')).body.pending.text, 'trả lời bền vững');
  for (let i = 0; i < 50 && (await get('/api/chat')).body.busy; i++) await new Promise((ok) => setTimeout(ok, 200));
  const last = (await get('/api/chat')).body.messages.at(-1);
  assert.equal(last.content.match(/bền vững/g).length, 8);
  assert.ok(!last.stopped && !last.error);
  await fetch(`${BASE}/api/chat/clear`, { method: 'POST', headers: { cookie } });
  // bấm Dừng (API) khi AI đang trả lời chậm: ngắt thật, giữ phần đã có
  const slow = fetch(`${BASE}/api/chat`, { method: 'POST', headers: { cookie }, body: JSON.stringify({ message: 'trả lời chậm' }) }).then((x) => x.text());
  for (let i = 0; i < 50 && !(await get('/api/chat')).body.busy; i++) await new Promise((ok) => setTimeout(ok, 100));
  await new Promise((ok) => setTimeout(ok, 800));
  await fetch(`${BASE}/api/chat/stop`, { method: 'POST', headers: { cookie } });
  assert.match(await slow, /"stopped":true/);
  assert.equal((await get('/api/chat')).body.messages.at(-1).stopped, true);
  await fetch(`${BASE}/api/chat/clear`, { method: 'POST', headers: { cookie } });
}));

test('Chat AI nổi: nút ở mọi trang (trừ /chat), mở cửa sổ nhỏ chat được, đổi trang vẫn mở và giữ hội thoại; 390px không tràn', () => withGatewayAi(async () => {
  const page = await newPage();
  await page.goto(BASE + '/chat');
  await page.waitForSelector('#chips');
  assert.equal(await page.locator('.qc-fab').count(), 0); // trang Chat AI không cần nút nổi
  await page.goto(BASE + '/results');
  await page.waitForSelector('.qc-fab');
  assert.equal(await page.locator('.qc-pop').isVisible(), false);
  await page.click('.qc-fab');
  const f = page.frameLocator('.qc-pop iframe');
  await f.locator('#q').fill('Có bao nhiêu file?');
  await f.locator('#send').click();
  await f.locator('.msg.assistant b').waitFor();
  await f.locator('.msg.assistant', { hasText: 'Có 2 file kịch bản' }).waitFor(); // câu trả lời stream từng đoạn: chờ đủ chữ, không đọc ngay khi <b> đầu tiên xuất hiện
  assert.equal(await f.locator('.qc-nav').count(), 0); // khung nhúng không có thanh điều hướng
  if (process.env.QC_SHOT_DIR) await page.screenshot({ path: join(process.env.QC_SHOT_DIR, 'pop-desktop.png') });
  await f.locator('#q').fill('câu đang gõ dở');
  await page.goto(BASE + '/dashboard'); // đổi trang: cửa sổ vẫn mở, hội thoại và câu gõ dở còn
  await page.waitForSelector('.qc-pop iframe');
  const g = page.frameLocator('.qc-pop iframe');
  await g.locator('.msg.assistant b').waitFor();
  assert.equal(await g.locator('#q').inputValue(), 'câu đang gõ dở');
  await page.click('.qc-pop-h button'); // thu nhỏ
  assert.equal(await page.locator('.qc-pop').isVisible(), false);
  assert.equal(await page.locator('.qc-fab').isVisible(), true);
  // điện thoại 390px
  await page.setViewportSize({ width: 390, height: 780 });
  await page.click('.qc-fab');
  await page.frameLocator('.qc-pop iframe').locator('#send').waitFor();
  if (process.env.QC_SHOT_DIR) await page.screenshot({ path: join(process.env.QC_SHOT_DIR, 'pop-390.png') });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await fetch(`${BASE}/api/chat/clear`, { method: 'POST', headers: { cookie } });
}));

test('Chat AI: API từ chối câu hỏi rỗng, kịch bản lạ; điện thoại 390px không tràn ngang', () => withGatewayAi(async () => {
  const post = async (body) => { const r = await fetch(`${BASE}/api/chat`, { method: 'POST', headers: { cookie }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json() }; };
  assert.equal((await post({ message: '  ' })).status, 400);
  assert.match((await post({ message: 'x', file: 'features/default/khong-co.feature' })).body.errors[0], /không còn trong dự án/);
  assert.equal((await post({ message: 'x', file: '../../etc/passwd' })).status, 400);
  const page = await (await (browser ??= await chromium.launch()).newContext({ extraHTTPHeaders: { cookie }, viewport: { width: 390, height: 780 }, hasTouch: true })).newPage();
  await (await fetch(`${BASE}/api/chat`, { method: 'POST', headers: { cookie }, body: JSON.stringify({ message: 'viết giúp kịch bản' }) })).text(); // có khối kịch bản (nội dung rộng) trong lịch sử
  await page.goto(BASE + '/chat');
  await page.waitForSelector('.tools button');
  assert.equal(await page.evaluate(() => Math.max(...[...document.querySelectorAll('.msg')].map((e) => e.getBoundingClientRect().right)) <= innerWidth && document.documentElement.scrollWidth <= innerWidth), true);
  assert.equal(await page.isVisible('#send'), true);
}));
