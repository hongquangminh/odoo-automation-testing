// npm run test:web
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const DIR = join(resolve(import.meta.dirname, '..', '..'), 'docs', 'qc', 'huong-dan');
const html = readFileSync(join(DIR, 'index.html'), 'utf8');

test('trang hướng dẫn: mọi ảnh được dẫn tới đều có file và mọi file ảnh đều được dùng', () => {
  const used = [...html.matchAll(/src="huong-dan\/img\/([\w-]+\.png)"/g)].map((m) => m[1]);
  assert.ok(used.length);
  for (const f of used) assert.ok(existsSync(join(DIR, 'img', f)), `thiếu ảnh ${f}`);
  assert.deepEqual(readdirSync(join(DIR, 'img')).sort(), [...new Set(used)].sort());
});

test('trang hướng dẫn: mọi liên kết #mục đều trỏ tới id có thật', () => {
  const ids = new Set([...html.matchAll(/\bid="([\w-]+)"/g)].map((m) => m[1]));
  for (const [, id] of html.matchAll(/href="#([\w-]+)"/g)) assert.ok(ids.has(id), `không có id ${id}`);
});
