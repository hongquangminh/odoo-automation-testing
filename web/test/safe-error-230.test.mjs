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

const aiCfg = { provider: 'custom', baseUrl: 'http://ai.test/v1', model: 'm', apiKey: 'k' };
const stubFetch = (f) => { const real = globalThis.fetch; globalThis.fetch = f; return () => { globalThis.fetch = real; }; };

test('sinh theo phần: lỗi của nhà cung cấp không lọt vào lỗi tổng hợp', async () => {
  const { aiGenerateAll, MAX_SOURCE } = await import('../lib/ai-generate.mjs');
  const restore = stubFetch(async () => { throw bad(); });
  try {
    const source = Array.from({ length: 4000 }, (_, i) => `Test case ${i}: mở menu Sales và bấm nút New rồi lưu lại đơn hàng số ${i}`).join('\n');
    assert.ok(source.length > MAX_SOURCE);
    const err = await aiGenerateAll({ source, name: 'a.feature', ai: aiCfg, menus: [], roles: [], labels: async () => ({ warnings: [] }) }).then(() => null, (e) => e);
    assert.ok(err, 'mọi phần lỗi thì phải ném lỗi');
    assert.ok(!err.message.includes(LEAK));
  } finally { restore(); }
});

test('thử kết nối Odoo: lỗi RPC từ xa không lọt vào message trả cho trình duyệt', async () => {
  const { testOdoo } = await import('../routes/admin.mjs');
  const env = { odooUrl: 'https://odoo.example.com', odooDb: 'd', odooUser: 'u', odooPassword: 'p' };
  for (const error of [{ data: { message: `psycopg2 ${LEAK}` } }, { message: `database "x" ${LEAK}` }]) {
    const restore = stubFetch(async () => new Response(JSON.stringify({ error }), { status: 200 }));
    try {
      const r = await testOdoo(env);
      assert.equal(r.ok, false);
      assert.ok(!r.message.includes(LEAK), r.message);
    } finally { restore(); }
  }
});
