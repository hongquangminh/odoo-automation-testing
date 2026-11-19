// npm run test:web
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { checkFeature } from '../../scripts/check-feature.mjs';
import { loadTemplates, pickTemplate } from '../lib/templates.mjs';

const ROOT = resolve(import.meta.dirname, '..', '..');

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

test('dữ liệu môi trường thay đúng tên demo trong chuỗi "...", kể cả vế trước " > ", và bỏ qua phần còn lại', () => {
  const { data } = JSON.parse(readFileSync(join(ROOT, 'templates/manifest.json'), 'utf8'));
  const [kh, , , , , , , , sp] = data.map((d) => d.demo);
  const r = pickTemplate(ROOT, 'ban-hang/bao-gia', 'p1', () => false, { [kh]: 'ACME', [sp]: 'Bút bi' });
  assert.ok(r.replaced > 0 && !r.text.includes(`"${kh}"`) && !r.text.includes(`"${sp}`));
  assert.match(r.text, /nhập "Customer" là "ACME"/);
  assert.match(r.text, /"Bút bi > Quantity"/);
  assert.deepEqual(checkFeature(r.text, 'x'), []);
  const same = pickTemplate(ROOT, 'ban-hang/bao-gia', 'p1', () => false, {});
  assert.equal(same.replaced, 0);
  assert.equal(same.text, readFileSync(join(ROOT, 'templates/ban-hang/bao-gia.feature'), 'utf8'));
});

test('mọi dữ liệu demo trong manifest xuất hiện trong ít nhất 1 bộ mẫu (không khai báo thừa)', () => {
  const { data } = JSON.parse(readFileSync(join(ROOT, 'templates/manifest.json'), 'utf8'));
  const all = loadTemplates(ROOT).flatMap((m) => m.suites).map((s) => readFileSync(join(ROOT, 'templates', `${s.id}.feature`), 'utf8')).join('\n');
  for (const d of data) assert.ok(all.includes(`"${d.demo}`), d.demo);
});

test('#200: ba bộ mẫu từng gọi khác tên manifest nay dùng đúng tên trong manifest', () => {
  const diff = [];
  for (const m of loadTemplates(ROOT)) for (const s of m.suites) {
    if (!['ban-hang/bao-gia', 'mua-hang/yeu-cau-bao-gia', 'ke-toan/hoa-don-khach-hang'].includes(s.id)) continue;
    const title = /^Tính năng:\s*(.+?)\s*$/m.exec(readFileSync(join(ROOT, 'templates', `${s.id}.feature`), 'utf8'))?.[1];
    if (title !== s.name) diff.push(`${s.id}: feature "${title}" ≠ manifest "${s.name}"`);
  }
  assert.deepEqual(diff, []);
});
