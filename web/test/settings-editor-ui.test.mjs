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

async function serveSettings(page, { view: initial } = {}) {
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
      return route.fulfill({ json: view });
    }
    return route.abort();
  });
  return {
    getView: () => view,
    setView: (v) => { view = v; },
  };
}

const SAMPLE_KW = { step: 'bấm nút "{string}"' };

async function serveEditor(page, { fileBody, delayFile, aiApply, onSave, aiEnabled = false } = {}) {
  let pendingFile;
  const apiState = { ...state, aiEnabled };
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (path === '/editor') return route.fulfill({ contentType: 'text/html', body: EDITOR_HTML });
    if (path === '/nav.js') return route.fulfill({ contentType: 'text/javascript', body: NAV_JS });
    if (path === '/ai.js') return route.fulfill({ contentType: 'text/javascript', body: AI_JS });
    if (path === '/api/state') return route.fulfill({ json: apiState });
    if (path === '/api/keywords') return route.fulfill({ json: SAMPLE_KW });
    if (path === '/api/ai/last') return route.fulfill({ json: {} });
    if (path === '/api/file' && route.request().method() === 'GET') {
      if (delayFile) {
        pendingFile = route;
        return;
      }
      return route.fulfill({ contentType: 'text/plain', body: fileBody ?? '# server\n' });
    }
    if (path === '/api/save' && route.request().method() === 'POST') {
      onSave?.(route.request().postData());
      return route.fulfill({ json: { path: url.searchParams.get('path'), errors: [], warnings: [] } });
    }
    return route.abort();
  });
  if (aiApply) {
    await page.addInitScript((payload) => {
      sessionStorage.setItem('qc-ai-apply', JSON.stringify(payload));
    }, aiApply);
  }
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

test('Settings: lưu A rồi xoá B — hộp xác nhận phải nêu lịch mới gắn B sau phản hồi lưu', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const ctx = await serveSettings(page, { view: projectView() });
    await page.route('**/api/admin/env', async (route) => {
      if (route.request().method() !== 'POST') return route.abort();
      const body = route.request().postDataJSON();
      const saved = {
        ...ctx.getView().envs.find((e) => e.id === 'env-a'),
        ...body,
        id: 'env-a',
        hasPassword: true,
        roles: body.roles || [],
      };
      const schedules = [{
        id: 'sch-new', name: 'Lịch mới gắn B', envId: 'env-b', tag: '', time: '03:00', days: [1], enabled: true, onlyFail: false,
      }];
      ctx.setView({ ...ctx.getView(), envs: ctx.getView().envs.map((e) => (e.id === 'env-a' ? saved : e)), schedules });
      await route.fulfill({ json: ctx.getView() });
    });
    await page.goto('http://settings.test/settings#env');
    await page.waitForSelector('#page:not([hidden])');
    await page.locator('.card[data-id="env-a"] [data-act=edit]').click();
    await page.fill('#eUrl', 'https://a-saved.example');
    await page.locator('.card[data-id="env-b"] [data-act=del]').click();
    await page.waitForSelector('dialog.qc-dlg');
    await page.locator('dialog.qc-dlg button[value=save]').click();
    await page.waitForFunction(() => document.querySelector('#toast')?.textContent?.includes('Đã lưu'));
    await page.waitForSelector('#dlg[open]');
    const dlgText = await page.locator('#dlgText').textContent();
    assert.match(dlgText, /Lịch mới gắn B/);
    assert.match(dlgText, /1 lịch chạy/);
    await page.locator('#dlgNo').click();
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

test('Editor: khoá textarea đến khi nạp xong; sau đó hiện bản gốc từ máy chủ', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const filePath = 'features/default/slow.feature';
    const serverBody = '# language: vi\nTính năng: Từ máy chủ\n';
    const { fulfillFile } = await serveEditor(page, { delayFile: true });
    await page.goto(`http://editor.test/editor?path=${encodeURIComponent(filePath)}`);
    assert.match(await page.locator('#state').textContent(), /Đang nạp file/);
    assert.equal(await page.locator('#text').isDisabled(), true, 'phải khoá trước khi nạp xong');
    await page.locator('#text').click({ force: true });
    assert.equal(await page.inputValue('#text'), '');
    let fillRejected = false;
    try {
      await page.fill('#text', 'không gõ được', { timeout: 2000 });
    } catch {
      fillRejected = true;
    }
    assert.ok(fillRejected || (await page.inputValue('#text')) === '', 'không nhận input sớm');
    const aiLast = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/ai/last');
    await fulfillFile(serverBody);
    await aiLast;
    await page.waitForFunction(() => !document.querySelector('#text').disabled);
    assert.equal(await page.inputValue('#text'), serverBody);
  } finally {
    await browser.close();
  }
});

test('Editor: đổi tên trước khi nạp xong vẫn áp dụng nội dung và qc-ai-apply đúng path', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const filePath = 'features/default/handoff.feature';
    const serverBody = '# language: vi\nTính năng: Gốc\n';
    const aiText = '# language: vi\nTính năng: Từ AI\n';
    const { fulfillFile } = await serveEditor(page, {
      delayFile: true,
      aiApply: { path: filePath, text: aiText },
    });
    await page.goto(`http://editor.test/editor?path=${encodeURIComponent(filePath)}`);
    assert.equal(await page.locator('#text').isDisabled(), true);
    await page.fill('#name', 'doi-ten.feature');
    const aiLast = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/ai/last');
    await fulfillFile(serverBody);
    await aiLast;
    await page.waitForFunction(() => !document.querySelector('#text').disabled);
    assert.equal(await page.inputValue('#text'), aiText);
    assert.match(await page.locator('#applied').textContent(), /AI đã sửa/);
    assert.equal(await page.inputValue('#name'), 'doi-ten.feature');
    await page.click('#undoAi');
    assert.equal(await page.inputValue('#text'), serverBody);
    assert.match(await page.locator('#state').textContent(), /Chưa lưu/, 'Hoàn tác phải giữ đổi tên chưa lưu');
    assert.equal(await page.locator('#state').isVisible(), true);
  } finally {
    await browser.close();
  }
});

test('Editor: GET treo — chèn bước/Kiểm tra/AI bị chặn, không đổi textarea', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const filePath = 'features/default/locked.feature';
    let checkPosts = 0;
    let aiPosts = 0;
    await serveEditor(page, { delayFile: true, aiEnabled: true });
    await page.route('**/api/check', async (route) => {
      checkPosts++;
      await route.fulfill({ json: { errors: [] } });
    });
    await page.route('**/api/ai', async (route) => {
      aiPosts++;
      await route.fulfill({ json: { summary: 'x' } });
    });
    await page.goto(`http://editor.test/editor?path=${encodeURIComponent(filePath)}`);
    await page.waitForFunction(() => document.querySelector('#state')?.textContent?.includes('Đang nạp file'));
    await page.waitForFunction(() => document.querySelector('#steps button'));
    await page.click('#steps button');
    await page.fill('#add', 'bấm nút "Lưu"');
    await page.press('#add', 'Enter');
    assert.equal(await page.inputValue('#text'), '');
    assert.equal(await page.inputValue('#add'), 'bấm nút "Lưu"', 'chỉ xoá ô Thêm bước khi thực sự chèn');
    assert.match(await page.locator('#state').textContent(), /Đang nạp file/);
    assert.equal(checkPosts, 0);
    assert.equal(await page.locator('#check').isDisabled(), true);
    await page.locator('#check').click({ force: true });
    assert.equal(checkPosts, 0);
    assert.equal(await page.locator('#aibtn').isDisabled(), true);
    await page.locator('#aibtn').click({ force: true });
    await page.waitForTimeout(200);
    assert.equal(aiPosts, 0);
  } finally {
    await browser.close();
  }
});

test('Editor: GET 500 — chèn bước và Kiểm tra vẫn bị chặn', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const filePath = 'features/default/err.feature';
    let checkPosts = 0;
    await page.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      const path = url.pathname;
      if (path === '/editor') return route.fulfill({ contentType: 'text/html', body: EDITOR_HTML });
      if (path === '/nav.js') return route.fulfill({ contentType: 'text/javascript', body: NAV_JS });
      if (path === '/ai.js') return route.fulfill({ contentType: 'text/javascript', body: AI_JS });
      if (path === '/api/state') return route.fulfill({ json: { ...state, aiEnabled: true } });
      if (path === '/api/keywords') return route.fulfill({ json: SAMPLE_KW });
      if (path === '/api/ai/last') return route.fulfill({ json: {} });
      if (path === '/api/file') return route.fulfill({ status: 500, body: 'err' });
      if (path === '/api/check') {
        checkPosts++;
        return route.fulfill({ json: { errors: [] } });
      }
      return route.abort();
    });
    await page.goto(`http://editor.test/editor?path=${encodeURIComponent(filePath)}`);
    await page.waitForFunction(() => document.querySelector('#msg')?.textContent?.includes('Không mở được file'));
    await page.waitForFunction(() => document.querySelector('#steps button'));
    await page.click('#steps button');
    assert.equal(await page.inputValue('#text'), '');
    assert.equal(await page.locator('#check').isDisabled(), true);
    await page.evaluate(() => document.querySelector('#check').click());
    assert.equal(checkPosts, 0);
    assert.equal(await page.locator('#text').isDisabled(), true);
  } finally {
    await browser.close();
  }
});

test('Editor: GET 500 — textarea vẫn khoá, không ghi đè file gốc khi bấm Lưu', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const filePath = 'features/default/missing.feature';
    let savePosted = false;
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
      if (path === '/api/save') {
        savePosted = true;
        return route.fulfill({ json: { path: filePath, errors: [], warnings: [] } });
      }
      return route.abort();
    });
    await page.goto(`http://editor.test/editor?path=${encodeURIComponent(filePath)}`);
    await page.waitForFunction(() => document.querySelector('#msg')?.textContent?.includes('Không mở được file'));
    assert.equal(await page.locator('#text').isDisabled(), true);
    const badge = await page.locator('#state').innerText();
    assert.doesNotMatch(badge, /Đã lưu|Đang nạp/, 'GET lỗi: không được báo "Đã lưu" cho file chưa nạp, cũng không còn "Đang nạp"');
    await page.click('#save');
    await page.waitForFunction(() => document.querySelector('#msg')?.classList.contains('err'));
    assert.equal(savePosted, false, 'chưa nạp thành công thì không POST lưu đè đường dẫn gốc');
  } finally {
    await browser.close();
  }
});