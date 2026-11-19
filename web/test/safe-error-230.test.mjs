// npm run test:web — #230: lỗi thô từ nhà cung cấp AI/Odoo không được lọt vào note, kết quả, response
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.WEB_PASSWORD ??= 'x';
const { safeMsg } = await import('../lib/safe-error.mjs');
const { aiFixLoop } = await import('../lib/ai-fix.mjs');
const { chatError } = await import('../lib/ai-chat.mjs');
const { aiReviewParts } = await import('../lib/ai-review.mjs');

const LEAK = 'Bearer ABCDEFGH12345678';
const bad = () => new Error(`gateway từ chối ${LEAK}`);

test('safeMsg giữ lỗi ngắn, sạch; bỏ lỗi có bí mật, quá dài, hoặc ký tự điều khiển', () => {
  assert.equal(safeMsg(new Error('Admin chưa chọn model'), 'dự phòng'), 'Admin chưa chọn model');
  assert.equal(safeMsg(bad(), 'dự phòng'), 'dự phòng');
  assert.equal(safeMsg(new Error('x'.repeat(200)), 'dự phòng'), 'dự phòng');
  assert.equal(safeMsg(new Error('a\0b'), 'dự phòng'), 'dự phòng');
  assert.equal(safeMsg(new Error('db PASSWORD=abc'), 'dự phòng'), 'dự phòng');
  assert.equal(safeMsg(undefined, 'dự phòng'), 'dự phòng');
});

test('AI sửa lỗi: note của vòng lặp không mang lỗi thô của nhà cung cấp', async () => {
  const feature = 'Tính năng: A\n\n  Kịch bản: B\n    * bấm nút "Nope"\n';
  const r = await aiFixLoop({
    original: feature, start: feature.replace('Nope', 'New'),
    run: async (_t, names) => ({ tests: names.map((n) => ({ title: n, status: 'failed', error: 'lỗi', raw: 'lỗi', step: 'bấm nút "New"' })) }),
    fixer: async () => { throw bad(); },
  });
  assert.ok(r.note, 'phải có note báo lỗi');
  assert.ok(!JSON.stringify(r).includes(LEAK));
});

test('chat: lỗi trả cho trình duyệt không mang lỗi thô', () => {
  assert.ok(!chatError(bad()).includes(LEAK));
});

test('review theo phần: lỗi một phần không mang lỗi thô vào kết quả', async () => {
  // đủ dài (> 20k ký tự) để bị cắt thành nhiều phần; file ngắn đi nhánh một phần, lỗi ném thẳng cho startJob lọc
  const text = `Tính năng: A\n\n${Array.from({ length: 40 }, (_, i) => `  Kịch bản: S${i}\n    * bấm nút "${'N'.repeat(600)}"\n`).join('\n')}`;
  const err = await aiReviewParts(text, async () => { throw bad(); }).then(() => null, (e) => e);
  assert.ok(err);
  assert.ok(!err.message.includes(LEAK));
});
