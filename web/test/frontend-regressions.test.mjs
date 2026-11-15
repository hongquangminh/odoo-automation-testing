// Real browser pages with controlled API boundaries; no Odoo, AI, or notification calls.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

let browser;
const ICONS = `<script>${readFileSync(new URL('../public/icons.js', import.meta.url), 'utf8')}</script>`; // server chèn icons.js vào <head> (withUi); trang tĩnh ở đây phải có như vậy
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });

const state = {
  role: 'admin', user: 'admin', aiEnabled: true, running: null, canConfig: true,
  projects: [{ id: 'default', name: 'Test' }], project: { id: 'default', name: 'Test' },
  envs: [{ id: 'dev', name: 'Dev', url: 'https://odoo.example', roles: [] }], env: 'dev',
  tickets: [], cases: [], runs: [], hist: {}, owners: {},
};
const feature = (name) => `# language: vi\nTính năng: ${name}\n\n  Kịch bản: ${name}\n    * mở menu "Sales > Orders"\n`;
const projectView = () => ({
  id: 'default', name: 'Test', owner: null,
  providers: { anthropic: { name: 'Anthropic' }, custom: { name: 'Custom' } }, ai: { provider: 'anthropic', hasKey: false },
  envs: [{ id: 'dev', name: 'Dev', url: 'https://odoo.example', db: '', user: 'qc', data: {}, hasPassword: true, roles: [] }],
  schedules: [{ id: 'nightly', name: 'Nightly', envId: 'dev', tag: 'removed-tag', time: '02:00', days: [1], enabled: true, onlyFail: false }],
  tags: ['unrelated-tag'], users: [], channels: [], notify: { values: {} },
});

async function openPage(path, handle) {
  const page = await browser.newPage();
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (await handle(route, url)) return;
    if (url.pathname === '/api/state') return route.fulfill({ json: state });
    if (url.pathname === '/api/keywords') return route.fulfill({ json: {} });
    if (url.pathname === '/api/ai/last') return route.fulfill({ json: {} });
    if (url.pathname === '/api/templates') return route.fulfill({ json: { modules: [], data: [] } });
    const name = url.pathname.slice(1);
    if (['', 'editor', 'ai-jobs', 'settings'].includes(name)) return route.fulfill({ contentType: 'text/html', body: readFileSync(new URL(`../public/${name || 'index'}.html`, import.meta.url), 'utf8').replace('</head>', () => ICONS + '</head>') });
    if (['nav.js', 'ai.js'].includes(name)) return route.fulfill({ contentType: 'text/javascript', body: readFileSync(new URL(`../public/${name}`, import.meta.url), 'utf8') });
    return route.abort();
  });
  await page.goto('http://frontend.test/' + path);
  return page;
}

test('AI jobs: a deep link to a running review waits for its final result', async () => {
  let polls = 0;
  const job = { id: 'review-1', kind: 'review', status: 'running', path: 'features/default/a.feature', file: 'a.feature', by: 'admin', startedAt: '2026-11-14T00:00:00Z', done: 0, total: 2 };
  const page = await openPage('ai-jobs?job=review-1', async (route, url) => {
    if (url.pathname === '/api/jobs') { await route.fulfill({ json: { jobs: [job] } }); return true; }
    if (url.pathname === '/api/job') {
      await route.fulfill({ json: ++polls === 1 ? { pending: 'review-1', done: 1, total: 2 } : { summary: 'Review completed', issues: [] } });
      return true;
    }
  });
  try {
    await page.waitForFunction(() => document.querySelector('#rows').textContent.includes('Review completed'), null, { timeout: 2000 });
    assert.equal(await page.locator('#r-review-1 .ai').count(), 1);
  } finally { await page.close(); }
});

test('Editor: an old syntax check cannot offer line fixes for newer text', async () => {
  let checkRoute;
  const page = await openPage('editor', async (route, url) => {
    if (url.pathname === '/api/check') { checkRoute = route; return true; }
  });
  try {
    await page.fill('#text', feature('Old'));
    await page.click('#check');
    while (!checkRoute) await new Promise((done) => setTimeout(done, 10));
    await page.fill('#text', feature('New'));
    const response = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/check');
    await checkRoute.fulfill({ json: { errors: ['Old syntax error'], fixes: [{ line: 2, old: 'Tính năng: Old', text: 'Tính năng: Fixed old', why: 'old correction' }] } });
    await response;
    await page.evaluate(() => new Promise(requestAnimationFrame));
    assert.equal(await page.locator('#fixes [data-fix]').count(), 0, 'old line numbers must not be applied to edited text');
    assert.equal(await page.inputValue('#text'), feature('New'));
    assert.doesNotMatch(await page.innerText('#msg'), /Old syntax error/);
  } finally { await page.close(); }
});

test('Editor: saving filled placeholders clears Undo for the superseded saved version', async () => {
  const path = 'features/default/a.feature';
  const original = '# language: vi\nTính năng: A\n\n  Kịch bản: A\n    * nhập "Customer" là "<QC điền khách>"\n';
  const group = { label: 'Customer', value: '<QC điền khách>', kind: 'Nhập', lines: [5] };
  let saved;
  const page = await openPage('editor?path=' + encodeURIComponent(path), async (route, url) => {
    if (url.pathname === '/api/file') { await route.fulfill({ body: original }); return true; }
    if (url.pathname === '/api/check') {
      await route.fulfill({ json: { errors: [], warnings: [], fixes: [], placeholders: route.request().postData().includes(group.value) ? [group] : [] } });
      return true;
    }
    if (url.pathname === '/api/autofill') { await route.fulfill({ json: { groups: [{ value: 'Azure Interior', from: 'odoo' }] } }); return true; }
    if (url.pathname === '/api/save') { saved = route.request().postData(); await route.fulfill({ json: { path, errors: [], warnings: [] } }); return true; }
  });
  try {
    await page.waitForFunction(() => document.querySelector('#text').value.includes('<QC điền khách>'));
    await page.click('#check');
    await page.click('[data-af=run]');
    await page.click('[data-af=all]');
    assert.equal(await page.locator('#undo').isVisible(), true);
    await page.click('#save');
    await page.waitForFunction(() => document.querySelector('#state').textContent.trim() === 'Đã lưu');
    assert.match(saved, /Azure Interior/);
    assert.equal(await page.locator('#undo').isHidden(), true, 'Undo must not restore older content while marking it already saved');
    assert.equal(await page.inputValue('#text'), saved);
  } finally { await page.close(); }
});

test('Schedules: editing a schedule preserves a tag absent from current files', async () => {
  const view = projectView();
  let saved;
  const page = await openPage('settings#schedule', async (route, url) => {
    if (url.pathname === '/api/admin/project') { await route.fulfill({ json: view }); return true; }
    if (url.pathname === '/api/admin/schedule') {
      saved = route.request().postDataJSON();
      await route.fulfill({ json: { ...view, schedules: [{ ...view.schedules[0], ...saved }] } });
      return true;
    }
  });
  try {
    await page.click('#schedules [data-act=edit]');
    assert.equal(await page.inputValue('#sTag'), 'removed-tag', 'a missing tag must not silently become all scenarios');
    await page.fill('#sName', 'Renamed schedule');
    await page.click('#fs button[type=submit]');
    await page.waitForFunction(() => document.querySelector('#toast').textContent.includes('Đã lưu lịch'));
    assert.equal(saved.tag, 'removed-tag');
  } finally { await page.close(); }
});

test('Upload: AI reviews of multiple imported files retain both results', async () => {
  const reviews = [];
  const page = await openPage('', async (route, url) => {
    if (url.pathname === '/api/upload') {
      const name = url.searchParams.get('name');
      await route.fulfill({ json: { errors: [], path: 'features/default/' + name, warnings: [], exists: false, scenarios: [name] } });
      return true;
    }
    if (url.pathname === '/api/ai') { reviews.push(route); return true; }
  });
  try {
    await page.waitForFunction(() => document.querySelector('#ctx').textContent.includes('Chọn kịch bản'));
    await page.setInputFiles('#up', [
      { name: 'first.feature', mimeType: 'text/plain', buffer: Buffer.from(feature('First')) },
      { name: 'second.feature', mimeType: 'text/plain', buffer: Buffer.from(feature('Second')) },
    ]);
    await page.click('#upYes');
    while (reviews.length < 2) await new Promise((done) => setTimeout(done, 10));
    await reviews[1].fulfill({ json: { summary: 'Second review', issues: [], file: 'second.feature' } });
    await page.waitForFunction(() => document.querySelector('#ai').textContent.includes('Second review'));
    await reviews[0].fulfill({ json: { summary: 'First review', issues: [], file: 'first.feature' } });
    await page.waitForFunction(() => document.querySelector('#ai').textContent.includes('First review'));
    assert.match(await page.innerText('#ai'), /Second review/, 'the slower review must not overwrite the other result');
  } finally { await page.close(); }
});

test('Settings: a slow AI connection check leaves unrelated settings editable', async () => {
  let checking;
  const page = await openPage('settings#ai', async (route, url) => {
    if (url.pathname === '/api/admin/project') { await route.fulfill({ json: projectView() }); return true; }
    if (url.pathname === '/api/admin/ai-models') { checking = route; return true; }
  });
  try {
    await page.click('#testAi');
    while (!checking) await new Promise((done) => setTimeout(done, 10));
    assert.equal(await page.locator('#page').evaluate((el) => el.inert), false, 'connection tests must not lock all settings');
    await page.click('#tab-project');
    await page.fill('#name', 'Unsaved project name');
    const response = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/admin/ai-models');
    await checking.fulfill({ json: { ok: true, models: ['test-model'], message: 'Connected' } });
    await response;
    assert.equal(await page.inputValue('#name'), 'Unsaved project name');
    assert.equal(await page.locator('#dirtyBadge').isVisible(), true);
  } finally { await page.close(); }
});

test('Settings: changing AI provider during a check discards the old provider models', async () => {
  let checking;
  const page = await openPage('settings#ai', async (route, url) => {
    if (url.pathname === '/api/admin/project') { await route.fulfill({ json: projectView() }); return true; }
    if (url.pathname === '/api/admin/ai-models') { checking = route; return true; }
  });
  try {
    await page.click('#testAi');
    while (!checking) await new Promise((done) => setTimeout(done, 10));
    await page.selectOption('#aiProvider', 'custom');
    const response = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/admin/ai-models');
    await checking.fulfill({ json: { ok: true, models: ['old-provider-model'], message: 'Connected' } });
    await response;
    await page.evaluate(() => new Promise(requestAnimationFrame));
    assert.equal(await page.locator('#modelList [data-m]').count(), 0, 'models from the previous provider must not populate the new provider');
    assert.equal(await page.inputValue('#aiProvider'), 'custom');
  } finally { await page.close(); }
});

test('Settings: leaving an environment form during its check does not break the callback', async () => {
  let checking;
  const errors = [];
  const page = await openPage('settings#env', async (route, url) => {
    if (url.pathname === '/api/admin/project') { await route.fulfill({ json: projectView() }); return true; }
    if (url.pathname === '/api/admin/env/test') { checking = route; return true; }
  });
  page.on('pageerror', (e) => errors.push(e.message));
  try {
    await page.click('#envs [data-act=edit]');
    await page.click('#envs [data-act=testForm]');
    while (!checking) await new Promise((done) => setTimeout(done, 10));
    await page.click('#envs [data-act=cancel]');
    const response = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/admin/env/test');
    await checking.fulfill({ json: { ok: true, message: 'Connected' } });
    await response;
    await page.evaluate(() => new Promise(requestAnimationFrame));
    assert.deepEqual(errors, []);
    assert.equal(await page.locator('#fe').count(), 0);
  } finally { await page.close(); }
});
