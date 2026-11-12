// npm run test:web — iPad Air đời đầu (iOS 12.5.7, Safari 12) không chạy được `?.`, `??`, `catch {}`: một chỗ dùng là cả <script> báo lỗi, trang trắng
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { COMPAT, lowerHtml, lowerJs } from '../lib/legacy.mjs';

const PUB = join(import.meta.dirname, '..', 'public');
const NEW_SYNTAX = /\?\.[A-Za-z_$([]|\?\?|catch\s*\{/;

test('hạ cú pháp: ?. ?? catch {} thành ES2018', () => {
  const out = lowerJs('const a = x?.y ?? 1; try { f(); } catch { g(); }');
  assert.doesNotMatch(out, NEW_SYNTAX);
  assert.match(out, /catch \(/);
});

test('hạ cú pháp: bỏ qua script có src và JSON, giữ nguyên phần HTML còn lại', () => {
  const html = '<script src="a.js"></script><script type="application/json">{"a":"x?.y"}</script><p>a ?? b</p><script>f(x?.y)</script>';
  const out = lowerHtml(html);
  assert.match(out, /<script type="application\/json">\{"a":"x\?\.y"\}<\/script>/);
  assert.match(out, /<p>a \?\? b<\/p>/);
  assert.doesNotMatch(out.slice(out.lastIndexOf('<script>')), /\?\./);
});

test('mọi trang và nav.js/ai.js sau khi hạ cú pháp không còn ?. ?? catch {}', () => {
  for (const f of readdirSync(PUB).filter((n) => /\.(html|js)$/.test(n) && n !== 'compat.js')) {
    const raw = readFileSync(join(PUB, f), 'utf8');
    const out = f.endsWith('.js') ? lowerJs(raw) : lowerHtml(raw);
    assert.doesNotMatch(out, NEW_SYNTAX, f);
  }
});

test('compat.js chỉ dùng cú pháp cũ (chạy trước mọi thứ, Safari 12 phải đọc được)', () => {
  assert.doesNotMatch(COMPAT, NEW_SYNTAX);
  assert.doesNotMatch(COMPAT, /=>|`|\blet\b|\bconst\b/);
});
