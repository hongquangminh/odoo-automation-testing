// npm run test:web
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { checkFeature } from '../scripts/check-feature.mjs';
import { loadTemplates, pickTemplate } from './templates.mjs';

const ROOT = resolve(import.meta.dirname, '..');

test('mọi bộ mẫu trong manifest có file, đúng cú pháp, và mọi file .feature đều nằm trong manifest', () => {
  const mods = loadTemplates(ROOT);
  const listed = new Set();
  for (const m of mods) for (const s of m.suites) {
    listed.add(`${m.id}/${s.file}.feature`);
    assert.deepEqual(checkFeature(readFileSync(join(ROOT, 'templates', `${s.id}.feature`), 'utf8'), s.id), [], s.id);
    assert.ok(s.scenarios.length, `${s.id} chưa có kịch bản`);
  }
  const files = readdirSync(join(ROOT, 'templates'), { recursive: true }).filter((f) => f.endsWith('.feature')).map((f) => f.replaceAll('\\', '/'));
  assert.deepEqual(files.sort(), [...listed].sort());
});

test('chép bộ mẫu: tên đích không đè file đã có, id lạ bị từ chối', () => {
  const taken = new Set(['features/p1/kho-nhap-kho.feature']);
  assert.equal(pickTemplate(ROOT, 'kho/nhap-kho', 'p1', (f) => taken.has(f)).path, 'features/p1/kho-nhap-kho-2.feature');
  assert.equal(pickTemplate(ROOT, 'kho/nhap-kho', 'p2', () => false).path, 'features/p2/kho-nhap-kho.feature');
  assert.equal(pickTemplate(ROOT, '../package', 'p1', () => false), null);
  assert.ok(!existsSync(join(ROOT, 'features/p2')));
});
