// npm run test:web — #199 mục 4: lỗi fetch phải hiện thông báo và mở lại nút (trang thật, API giả, không gọi Odoo/AI thật)
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

const pub = (f) => readFileSync(new URL(`../public/${f}`, import.meta.url), 'utf8');
const ICONS = `<script>${pub('icons.js')}</script>`;
const page_ = (f) => pub(f).replace('</head>', () => ICONS + '</head>');
const state = {
  role: 'admin', user: 'admin', aiEnabled: true, running: null, canConfig: true,
  projects: [{ id: 'default', name: 'Test' }], project: { id: 'default', name: 'Test' },
  envs: [{ id: 'dev', name: 'Dev', url: 'https://odoo.example', roles: [] }], env: 'dev',
  tickets: [], cases: [], runs: [], hist: {}, owners: {},
};
let browser;
after(async () => { await browser?.close(); });

async function open(path, html, api) {
  browser ??= await chromium.launch();
  const page = await browser.newPage();
  await page.route('**/*', (route) => {
    const p = new URL(route.request().url()).pathname;
    if (p === path) return route.fulfill({ contentType: 'text/html', body: html });
    if (p === '/nav.js' || p === '/ai.js') return route.fulfill({ contentType: 'text/javascript', body: pub(p.slice(1)) });
    if (p === '/api/state') return route.fulfill({ json: state });
    return api(route, p) ?? route.abort();
  });
  await page.goto(`http://qc.test${path}`);
  return page;
}

test('ai-jobs: "Xem nhận xét" gặp lỗi mạng thì báo lỗi và nút trở lại "Xem nhận xét"', async () => {
  const job = { id: 'j1', kind: 'review', status: 'done', startedAt: '2026-11-19T01:00:00Z', finishedAt: '2026-11-19T01:01:00Z', file: 'a.feature', by: 'qc', path: 'features/default/a.feature', summary: '' };
  const page = await open('/ai-jobs', page_('ai-jobs.html'), (route, p) => (p === '/api/jobs' ? route.fulfill({ json: { jobs: [job] } }) : undefined));
  await page.click('[data-view="j1"]');
  await page.waitForFunction(() => document.querySelector('#msg')?.textContent);
  assert.match(await page.locator('#msg').innerText(), /Không/);
  assert.equal(await page.locator('[data-view="j1"]').innerText(), 'Xem nhận xét');
  await page.close();
});

test('settings: lần tải đầu lỗi thì báo lỗi thay vì để trang trống', async () => {
  const page = await open('/settings', page_('settings.html'), (route, p) => {
    if (p === '/api/templates') return route.fulfill({ json: { modules: [], data: [] } });
    if (p === '/api/admin/project') return route.fulfill({ status: 500, body: 'err' });
  });
  await page.waitForFunction(() => document.querySelector('#toast')?.textContent);
  assert.match(await page.locator('#toast').innerText(), /Không tải được/);
  await page.close();
});

test('templates: "Dùng cả N bộ" lỗi giữa chừng cho biết bộ nào đã chép', async () => {
  const modules = [{ id: 'kho', name: 'Kho', needs: '', suites: [{ id: 'kho/a', name: 'A', description: '', scenarios: ['x'] }, { id: 'kho/b', name: 'B', description: '', scenarios: ['y'] }] }];
  const page = await open('/templates', page_('templates.html'), (route, p) => {
    if (p === '/api/templates') return route.fulfill({ json: { modules, data: [] } });
    if (p === '/api/template/use') return route.request().url().includes('kho%2Fa') ? route.fulfill({ json: { path: 'features/default/kho-a.feature', warnings: [] } }) : route.fulfill({ status: 500, json: { errors: ['Hết chỗ'] } });
  });
  await page.click('[data-all="kho"]');
  await page.waitForFunction(() => document.querySelector('#msg')?.textContent);
  const text = await page.locator('#msg').innerText();
  assert.match(text, /Hết chỗ/);
  assert.match(text, /kho-a\.feature/, 'phải nói bộ đã chép trước khi lỗi');
  await page.close();
});

test('ui.css không @import tài nguyên ngoài (chặn render, gọi dịch vụ ngoài ở mọi trang) và còn font hệ thống dự phòng', () => {
  const css = pub('ui.css');
  assert.doesNotMatch(css, /@import\s+url\(\s*['"]?https?:/i);
  assert.match(css, /font:[^;]*system-ui/i);
});
