// Icon SVG thay emoji: mọi tên icon dùng trong trang đều có, không còn emoji giao diện, icons.js chạy được trên Safari cũ.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';
import { ICONS } from '../lib/legacy.mjs';

process.env.WEB_PASSWORD ||= 'x'; // http.mjs nạp config.mjs, bắt buộc có biến này
const { withUi } = await import('../lib/http.mjs');
const ROOT = join(import.meta.dirname, '..', '..');
const src = readFileSync(join(ROOT, 'web/public/icons.js'), 'utf8');
const pages = [...readdirSync(join(ROOT, 'web/public')).filter((f) => /\.(html|js)$/.test(f) && f !== 'icons.js').map((f) => join('web/public', f)), 'docs/qc/huong-dan/index.html'];
const win = { document: { readyState: 'complete', querySelectorAll: () => [] } };
win.window = win;
vm.runInNewContext(src, win);

test('mọi icon được dùng (qcIcon / data-ic / qcIcon(cond ? a : b)) đều có trong icons.js', () => {
  const used = new Set();
  for (const f of pages) {
    const t = readFileSync(join(ROOT, f), 'utf8');
    for (const m of t.matchAll(/data-ic="([\w-]+)"/g)) used.add(m[1]);
    for (const m of t.matchAll(/qcIcon\(([^)]*)\)/g)) for (const n of m[1].matchAll(/'([\w-]+)'/g)) used.add(n[1]);
  }
  assert.ok(used.size > 15);
  for (const n of used) assert.match(win.qcIcon(n), /^<svg class="ic ic-[\w-]+" viewBox="0 0 24 24" aria-hidden="true" focusable="false">.+<\/svg>$/, `thiếu icon ${n}`);
});

test('icon đứng một mình có nhãn cho trình đọc màn hình, tên lạ thì không in gì', () => {
  assert.match(win.qcIcon('menu', 'Mở "menu"'), /role="img" aria-label="Mở &quot;menu&quot;"/);
  assert.equal(win.qcIcon('khong-co'), '');
});

test('giao diện không còn emoji làm icon (kể cả trang hướng dẫn)', () => {
  const emoji = /[\u{1F000}-\u{1FAFF}☀-➿⬀-⯿⏩-⏿↩↻■-◿☰️＋]/u;
  for (const f of pages) readFileSync(join(ROOT, f), 'utf8').split('\n').forEach((l, i) => assert.doesNotMatch(l, emoji, `${f}:${i + 1}`));
});

test('icons.js dùng cú pháp cũ và được chèn vào mọi trang', () => {
  assert.doesNotMatch(src, /=>|`|\blet\b|\bconst\b|\?\.|\?\?/);
  assert.ok(withUi('<head></head>').includes(ICONS));
});
