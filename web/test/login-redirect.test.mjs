import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { chromium } from '@playwright/test';

const html = readFileSync(new URL('../public/login.html', import.meta.url), 'utf8');
test('login redirects stay on this origin, including slash-backslash URL normalization', async () => {
  const browser = await chromium.launch();
  try {
    for (const [next, expected] of [['/results?id=1', '/results?id=1'], ['/\\evil.example', '/'], ['//evil.example', '/'], ['/\t/evil.example', '/'], ['//[', '/']]) {
      const page = await browser.newPage();
      await page.route('**/*', (route) => route.fulfill({ contentType: route.request().url().includes('/api/login') ? 'application/json' : 'text/html', body: route.request().url().includes('/api/login') ? '{}' : html }));
      await page.goto(`http://qc.test/login?next=${encodeURIComponent(next)}`);
      await page.locator('#user').fill('qc');
      await page.locator('#password').fill(randomBytes(24).toString('hex'));
      await Promise.all([page.waitForURL((url) => url.pathname !== '/login'), page.locator('button').click()]);
      assert.equal(page.url(), `http://qc.test${expected}`, `unsafe next=${JSON.stringify(next)}`);
      await page.close();
    }
  } finally { await browser.close(); }
});
