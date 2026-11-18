// Trang settings + editor thật, API giả; không gọi Odoo hay AI thật (issue #176 B/C).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

const ICONS = `<script>${readFileSync(new URL('../public/icons.js', import.meta.url), 'utf8')}</script>`;
const SETTINGS_HTML = readFileSync(new URL('../public/settings.html', import.meta.url), 'utf8').replace('</head>', () => ICONS + '</head>');
const EDITOR_HTML = readFileSync(new URL('../public/editor.html', import.meta.url), 'utf8').replace('</head>', () => ICONS + '</head>');
const NAV_JS = readFileSync(new URL('../public/nav.js', import.meta.url), 'utf8');
const AI_JS = readFileSync(new URL('../public/ai.js', import.meta.url), 'utf8');

const state = {
  role: 'admin', user: 'admin', aiEnabled: false, running: null, canConfig: true,
  projects: [{ id: 'default', name: 'Test' }], project: { id: 'default', name: 'Test' },
  envs: [{ id: 'dev', name: 'Dev', url: 'https://odoo.example', roles: [] }], env: 'dev',
  tickets: [], cases: [], runs: [], hist: {}, owners: {},
};

function env(id, name, url) {
  return { id, name, url, db: '', user: 'qc', data: {}, hasPassword: true, roles: [] };
}

function projectView(overrides = {}) {
  return {
    id: 'default', name: 'Test', owner: null,
    providers: { anthropic: { name: 'Anthropic' }, custom: { name: 'Custom' } },
    ai: { provider: 'anthropic', baseUrl: '', model: '', hasKey: false },
    envs: [env('env-a', 'Môi trường A', 'https://a.example'), env('env-b', 'Môi trường B', 'https://b.example')],
    schedules: [],
    tags: [],
    users: [],
    channels: [],
    notify: { values: {} },
    ...overrides,
  };
}

async function serveSettings(page, { view: initial, onPost } = {}) {
  let view = structuredClone(initial);
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (path === '/settings') return route.fulfill({ contentType: 'text/html', body: SETTINGS_HTML });
    if (path === '/nav.js') return route.fulfill({ contentType: 'text/javascript', body: NAV_JS });
    if (path === '/api/state') return route.fulfill({ json: state });
    if (path === '/api/templates') return route.fulfill({ json: { modules: [], data: [] } });
    if (path === '/api/admin/project' && route.request().method() === 'GET') return route.fulfill({ json: view });
    if (path === '/api/admin/env/delete' && route.request().method() === 'POST') {
      const { id } = route.request().postDataJSON();
      view = { ...view, envs: view.envs.filter((e) => e.id !== id) };
      if (onPost?.delete) onPost.delete(id);
      return route.fulfill({ json: view });
    }
    return route.abort();
  });
  return {
    getView: () => view,
    setView: (v) => { view = v; },
  };
}

async function serveEditor(page, { fileBody, delayFile } = {}) {
  let pendingFile;
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (path === '/editor') return route.fulfill({ contentType: 'text/html', body: EDITOR_HTML });
    if (path === '/nav.js') return route.fulfill({ contentType: 'text/javascript', body: NAV_JS });
    if (path === '/ai.js') return route.fulfill({ contentType: 'text/javascript', body: AI_JS });
    if (path === '/api/state') return route.fulfill({ json: state });
    if (path === '/api/keywords') return route.fulfill({ json: {} });
    if (path === '/api/ai/last') return route.fulfill({ json: {} });
    if (path === '/api/file' && route.request().method() === 'GET') {
      if (delayFile) {
        pendingFile = route;
        return;
      }
      return route.fulfill({ contentType: 'text/plain', body: fileBody ?? '# server\n' });
    }
    return route.abort();
  });
  return {
    fulfillFile: async (body) => {
      assert.ok(pendingFile, 'file route should be held');
      await pendingFile.fulfill({ contentType: 'text/plain', body });
      pendingFile = null;
    },
  };
}

test('Settings: xoá môi trường khác khi đang sửa form phải hỏi leaveForm; Ở lại giữ form và không xoá', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const ctx = await serveSettings(page, { view: projectView() });
    await page.goto('http://settings.test/settings#env');
    await page.waitForSelector('#page:not([hidden])');
    await page.locator('.card[data-id="env-a"] [data-act=edit]').click();
    await page.fill('#eUrl', 'https://a-edited.example');
    assert.equal(await page.locator('#dirtyBadge').isVisible(), true);
    let deletePosted = false;
    await page.route('**/api/admin/env/delete', async (route) => {
      deletePosted = true;
      await route.fulfill({ json: ctx.getView() });
    });
    await page.locator('.card[data-id="env-b"] [data-act=del]').click();
    await page.waitForSelector('dialog.qc-dlg');
    assert.match(await page.locator('dialog.qc-dlg p').textContent(), /chưa bấm Lưu/);
    await page.locator('dialog.qc-dlg button[value=stay]').click();
    assert.equal(deletePosted, false, 'Ở lại thì không gọi API xoá');
    assert.equal(await page.inputValue('#eUrl'), 'https://a-edited.example');
    assert.equal(await page.locator('.card[data-id="env-b"]').count(), 1);
  } finally {
    await browser.close();
  }
});

test('Settings: bỏ thay đổi rồi xác nhận mới được xoá môi trường khác', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const ctx = await serveSettings(page, { view: projectView() });
    await page.goto('http://settings.test/settings#env');
    await page.waitForSelector('#page:not([hidden])');
    await page.locator('.card[data-id="env-a"] [data-act=edit]').click();
    await page.fill('#eUrl', 'https://throwaway.example');
    let deletedId;
    await page.route('**/api/admin/env/delete', async (route) => {
      deletedId = route.request().postDataJSON().id;
      const view = ctx.getView();
      ctx.setView({ ...view, envs: view.envs.filter((e) => e.id !== deletedId) });
      await route.fulfill({ json: ctx.getView() });
    });
    await page.locator('.card[data-id="env-b"] [data-act=del]').click();
    await page.waitForSelector('dialog.qc-dlg');
    await page.locator('dialog.qc-dlg button[value=discard]').click();
    await page.waitForSelector('#dlg[open]');
    await page.locator('#dlgYes').click();
    await page.waitForFunction(() => document.querySelector('#toast')?.textContent?.includes('Đã xoá'));
    assert.equal(deletedId, 'env-b');
    assert.equal(await page.locator('.card[data-id="env-b"]').count(), 0);
    assert.equal(await page.locator('#fe').count(), 0);
  } finally {
    await browser.close();
  }
});

test('Settings: xoá môi trường cuối cùng và trang không môi trường vẫn dựng được', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const single = projectView({ envs: [env('only', 'Duy nhất', 'https://only.example')] });
    const ctx = await serveSettings(page, { view: single });
    await page.goto('http://settings.test/settings#env');
    await page.waitForSelector('#page:not([hidden])');
    await page.route('**/api/admin/env/delete', async (route) => {
      ctx.setView({ ...ctx.getView(), envs: [] });
      await route.fulfill({ json: ctx.getView() });
    });
    await page.locator('.card[data-id="only"] [data-act=del]').click();
    await page.locator('#dlgYes').click();
    await page.waitForFunction(() => document.querySelector('#envs .empty'));
    assert.match(await page.locator('#envs .empty').textContent(), /Chưa có môi trường/);
    assert.equal(await page.locator('#page').isVisible(), true);

    ctx.setView(projectView({ envs: [] }));
    await page.reload();
    await page.waitForSelector('#page:not([hidden])');
    assert.match(await page.locator('#envs .empty').textContent(), /Chưa có môi trường/);
  } finally {
    await browser.close();
  }
});

test('Editor: nội dung đã gõ trước khi file tải xong không bị ghi đè', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const filePath = 'features/default/slow.feature';
    const serverBody = '# language: vi\nTính năng: Từ máy chủ\n';
    const typed = '# language: vi\nTính năng: Đang gõ sớm\n';
    const { fulfillFile } = await serveEditor(page, { delayFile: true });
    await page.goto(`http://editor.test/editor?path=${encodeURIComponent(filePath)}`);
    await page.fill('#text', typed);
    await fulfillFile(serverBody);
    await page.waitForFunction((t) => document.querySelector('#text').value === t, typed);
    assert.equal(await page.inputValue('#text'), typed);
    assert.equal(await page.locator('#text').isEnabled(), true);
  } finally {
    await browser.close();
  }
});

test('Editor: lỗi tải file vẫn mở được textarea', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const filePath = 'features/default/missing.feature';
    await page.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      const path = url.pathname;
      if (path === '/editor') return route.fulfill({ contentType: 'text/html', body: EDITOR_HTML });
      if (path === '/nav.js') return route.fulfill({ contentType: 'text/javascript', body: NAV_JS });
      if (path === '/ai.js') return route.fulfill({ contentType: 'text/javascript', body: AI_JS });
      if (path === '/api/state') return route.fulfill({ json: state });
      if (path === '/api/keywords') return route.fulfill({ json: {} });
      if (path === '/api/ai/last') return route.fulfill({ json: {} });
      if (path === '/api/file') return route.fulfill({ status: 500, body: 'err' });
      return route.abort();
    });
    await page.goto(`http://editor.test/editor?path=${encodeURIComponent(filePath)}`);
    await page.waitForFunction(() => !document.querySelector('#text').disabled);
    await page.fill('#text', 'vẫn soạn được');
    assert.equal(await page.inputValue('#text'), 'vẫn soạn được');
  } finally {
    await browser.close();
  }
});