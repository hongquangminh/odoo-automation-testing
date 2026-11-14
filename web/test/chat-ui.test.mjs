// Run the real chat page with controlled HTTP responses; no Odoo or AI service is contacted.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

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
