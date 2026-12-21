// npm run test:web — #199 mục 2: biến :root trong <style> của trang bị ui.css (chèn sau) ghi đè nên là mã chết, lại lệch giá trị (vd --brand #714b67 vs #ffb700)
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { chromium } from '@playwright/test';

const pub = (f) => readFileSync(new URL(`../public/${f}`, import.meta.url), 'utf8');
const uiRoot = /:root\s*\{([^}]*)\}/.exec(pub('ui.css'))[1];
const uiVars = Object.fromEntries([...uiRoot.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map(([, k, v]) => [k, v.trim()]));
const pages = readdirSync(new URL('../public/', import.meta.url)).filter((f) => f.endsWith('.html'));

test('trang không khai báo lại biến :root mà ui.css đã có', () => {
  const dup = [];
  for (const f of pages) for (const [, style] of pub(f).matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)) {
    for (const [, blk] of style.matchAll(/:root\s*\{([^}]*)\}/g)) for (const [, k] of blk.matchAll(/(--[\w-]+)\s*:/g)) if (k in uiVars) dup.push(`${f}:${k}`);
  }
  assert.deepEqual(dup, []);
});

let browser;
after(async () => { await browser?.close(); });
test('trên trình duyệt: biến màu của mọi trang (đã chèn ui.css sau <style>) đúng bằng giá trị trong ui.css', async () => {
  browser ??= await chromium.launch();
  const bad = [];
  for (const f of pages) {
    // Tắt JavaScript thay vì lọc thẻ <script> bằng regex (CodeQL: lọc HTML bằng regex không đủ); test chỉ cần CSS
    const page = await browser.newPage({ javaScriptEnabled: false });
    const html = pub(f).replace('</head>', () => `<style>${pub('ui.css')}</style></head>`);
    await page.setContent(html);
    const got = await page.evaluate((names) => Object.fromEntries(names.map((n) => [n, getComputedStyle(document.documentElement).getPropertyValue(n).trim()])), Object.keys(uiVars));
    for (const [k, v] of Object.entries(uiVars)) if (got[k] !== v) bad.push(`${f}:${k} ${got[k]} ≠ ${v}`);
    await page.close();
  }
  assert.deepEqual(bad, []);
});
