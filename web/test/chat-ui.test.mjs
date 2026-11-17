// Run the real chat page with controlled HTTP responses; no Odoo or AI service is contacted.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

const CHAT_HTML = readFileSync(new URL('../public/chat.html', import.meta.url), 'utf8');
const FILE = 'features/p/a.feature';
const GHERKIN = 'Tính năng: A\n\n  Kịch bản: B\n    Biết mở menu "Sales > Orders"\n';
const REFUSAL = 'AI từ chối trả lời câu hỏi này';
const PROPOSAL = 'Đề xuất:\n```gherkin\n' + GHERKIN + '```\n';
const sse = (o) => `data: ${JSON.stringify(o)}\n\n`;

/** Phục vụ chat.html + API giả; `history` là lịch sử GET /api/chat, `stream` là thân SSE cho POST */
async function serve(page, { history = [], stream = '' }) {
  await page.addInitScript(() => { window.qcIcon = () => ''; });
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url()), path = url.pathname;
    if (path === '/chat') return route.fulfill({ contentType: 'text/html', body: CHAT_HTML });
    if (path === '/nav.js') return route.fulfill({ contentType: 'text/javascript', body: '' });
    if (path === '/api/state') return route.fulfill({ json: { aiEnabled: true, project: { id: 'default', name: 'Test' }, cases: [{ path: FILE }] } });
    if (path === '/api/chat' && route.request().method() === 'GET') return route.fulfill({ json: { messages: history, busy: false } });
    if (path === '/api/chat' && route.request().method() === 'POST') return route.fulfill({ contentType: 'text/event-stream', body: stream });
    return route.abort();
  });
}
const noEditorActions = async (page) => {
  assert.equal(await page.locator('.tools').count(), 0, 'errored reply must not render editor tools');
  assert.equal(await page.locator('.msg.err').textContent().then((t) => t.includes('Mở trong trình soạn thảo')), false);
  assert.equal(await page.evaluate(() => sessionStorage.getItem('qc-ai-apply')), null, 'nothing may be staged for the editor');
};

test('Chat: a refused reply streamed after a closed Gherkin block cannot open it in the editor', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await serve(page, { stream: sse({ t: PROPOSAL }) + sse({ error: REFUSAL }) });
    await page.goto('http://chat.test/chat');
    await page.waitForFunction(() => document.querySelector('#q').disabled === false);
    await page.selectOption('#file', FILE);
    await page.fill('#q', 'Sửa kịch bản này');
    await page.click('#send');
    await page.waitForFunction((e) => document.querySelector('#log').textContent.includes(e), REFUSAL);
    assert.equal(await page.locator('.msg.err').count(), 1);
    assert.match(await page.locator('.msg.err').textContent(), /Kịch bản: B/);
    await noEditorActions(page);
  } finally {
    await browser.close();
  }
});

test('Chat: a refused reply restored from history also cannot open its partial Gherkin in the editor', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await serve(page, { history: [{ role: 'user', content: 'Sửa kịch bản này', file: FILE }, { role: 'assistant', content: PROPOSAL, error: REFUSAL }] });
    await page.goto('http://chat.test/chat');
    await page.waitForFunction((e) => document.querySelector('#log').textContent.includes(e), REFUSAL);
    assert.equal(await page.locator('.msg.err').count(), 1);
    assert.match(await page.locator('.msg.err').textContent(), /Kịch bản: B/);
    await noEditorActions(page);
  } finally {
    await browser.close();
  }
});

test('Chat: a rejected request restores the composer and lets the user retry', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const html = readFileSync(new URL('../public/chat.html', import.meta.url), 'utf8');
    let attempts = 0;
    await page.route('**/*', async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/chat') return route.fulfill({ contentType: 'text/html', body: html });
      if (path === '/nav.js') return route.fulfill({ contentType: 'text/javascript', body: '' });
      if (path === '/api/state') return route.fulfill({ json: { aiEnabled: true, project: { id: 'default', name: 'Test' }, cases: [] } });
      if (path === '/api/chat' && route.request().method() === 'GET') return route.fulfill({ json: { messages: [], busy: false } });
      if (path === '/api/chat' && route.request().method() === 'POST') {
        if (++attempts === 1) return route.fulfill({ status: 409, json: { errors: ['AI đang trả lời câu trước, đợi xong hoặc bấm Dừng'] } });
        return route.fulfill({ contentType: 'text/event-stream', body: 'data: {"t":"Đã trả lời câu hỏi"}\n\ndata: {"done":true,"checks":[]}\n\n' });
      }
      return route.abort();
    });
    await page.goto('http://chat.test/chat');
    await page.waitForFunction(() => document.querySelector('#q').disabled === false);
    await page.fill('#q', 'Vì sao kịch bản lỗi?');
    await page.click('#send');
    await page.waitForFunction(() => document.querySelector('#off').textContent.includes('AI đang trả lời câu trước'));
    assert.equal(await page.inputValue('#q'), 'Vì sao kịch bản lỗi?');
    assert.equal(await page.locator('#send').isVisible(), true, 'a rejected request must restore Send');
    assert.equal(await page.locator('#stop').isHidden(), true);
    assert.equal(await page.locator('#file').isEnabled(), true);
    await page.click('#send');
    await page.waitForFunction(() => document.querySelector('#log').textContent.includes('Đã trả lời câu hỏi'));
    assert.equal(await page.locator('.msg.user').count(), 1, 'the rejected question should not be duplicated');
    assert.equal(await page.locator('#send').isVisible(), true);
  } finally {
    await browser.close();
  }
});
