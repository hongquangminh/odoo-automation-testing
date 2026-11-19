// npm run test:web — #199 mục 1: một bản duy nhất của esc/time ở nav.js thay cho ~9 bản sao lệch nhau (có bản không escape dấu ')
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const pub = (f) => readFileSync(new URL(`../public/${f}`, import.meta.url), 'utf8');

test('nav.js có qcEsc/qcTime dùng chung: escape cả dấu nháy đơn, chịu null', () => {
  const nav = pub('nav.js');
  const esc = new Function(`${/const qcEsc = [^\n]+/.exec(nav)?.[0]}; return qcEsc;`)();
  assert.equal(esc(`a'b"<&>`), 'a&#39;b&quot;&lt;&amp;&gt;');
  assert.equal(esc(null), '');
  const time = new Function(`${/const qcTime = [^\n]+/.exec(nav)?.[0]}; return qcTime;`)();
  assert.equal(time(''), '');
  assert.equal(typeof time('2026-11-19T01:00:00Z'), 'string');
});

test('không trang nào tự định nghĩa lại esc/time (dùng qcEsc/qcTime)', () => {
  const own = [];
  for (const f of ['accounts', 'ai-jobs', 'chat', 'dashboard', 'editor', 'generate', 'index', 'results', 'settings', 'templates']) {
    const src = pub(`${f}.html`);
    for (const name of ['esc', 'time']) if (new RegExp(`^const ${name} = \\(`, 'm').test(src)) own.push(`${f}:${name}`);
  }
  assert.deepEqual(own, []);
});
