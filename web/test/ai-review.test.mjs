// npm run test:web — AI giả lập bằng cách thay fetch
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aiReview } from '../lib/ai-review.mjs';

const FEATURE = 'Tính năng: A\n\n  Kịch bản: B\n    Biết mở menu "Sales > Orders > Quotations"\n    Khi bấm nút "New"\n    Và lưu\n';
const ai = { provider: 'custom', baseUrl: 'http://ai.test/v1', model: 'm', apiKey: 'k' };
let prompts;
const reply = (r) => { globalThis.fetch = async (_, opts) => { prompts.push(JSON.parse(opts.body).messages[1].content); return { ok: true, text: async () => JSON.stringify({ choices: [{ message: { content: JSON.stringify(r) } }] }) }; }; };
const SUGGEST = FEATURE.replace('Sales > Orders > Quotations', 'Sales > Nope');
const verify = async (t) => (t.includes('Nope') ? ['a.feature (5): không thấy menu "Sales > Nope" trên Odoo.'] : []);

test('gửi kết quả kiểm tra Odoo cho AI và bỏ ý không có nội dung', async () => {
  prompts = [];
  reply({ summary: 'ok', issues: [{ line: 1, level: 'gợi ý', message: '' }, { line: 2, level: 'gợi ý', message: 'thật' }], suggestion: '' });
  const r = await aiReview(FEATURE, 'a.feature', ai, { warnings: [] });
  assert.deepEqual(r.issues.map((i) => i.message), ['thật']);
  assert.match(prompts[0], /mọi menu, nút, ô, trạng thái và tên khách\/nhà cung cấp\/sản phẩm đều có trên Odoo/);
  await aiReview(FEATURE, 'a.feature', ai, { warnings: ['a.feature (7): Odoo chưa có "X"'] });
  assert.match(prompts[1], /Odoo chưa có "X"/);
  await aiReview(FEATURE, 'a.feature', ai, { warnings: ['Không kiểm tra được nhãn với Odoo: HTTP 502'] });
  assert.match(prompts[2], /chưa kiểm tra được/);
  await aiReview(FEATURE, 'a.feature', ai);
  assert.match(prompts[3], /chưa kiểm tra được, không kết luận/);
});

test('bỏ bản đề xuất dùng menu Odoo không có, giữ bản dùng nhãn đã có sẵn', async () => {
  prompts = [];
  reply({ summary: 's', issues: [], suggestion: SUGGEST });
  const r = await aiReview(FEATURE, 'a.feature', ai, { warnings: [], verify });
  assert.equal(r.suggestion, '');
  assert.match(r.issues.at(-1).message, /Sales > Nope/);
  // cảnh báo đã có ở bản gốc (nút trong cửa sổ bật lên) không làm mất bản đề xuất
  const popup = 'a.feature (6): form sale.order không có nút "X". Nếu nút nằm trong cửa sổ bật lên thì bỏ qua cảnh báo này';
  reply({ summary: 's', issues: [], suggestion: FEATURE.replace('Và lưu', 'Và bấm nút "X"') });
  const keep = await aiReview(FEATURE, 'a.feature', ai, { warnings: [popup], verify: async (t) => (t.includes('"X"') ? [popup.replace('(6)', '(9)')] : []) });
  assert.match(keep.suggestion, /bấm nút "X"/);
  // Odoo không kiểm tra được thì không chặn
  reply({ summary: 's', issues: [], suggestion: SUGGEST });
  const down = await aiReview(FEATURE, 'a.feature', ai, { warnings: [], verify: async () => ['Không kiểm tra được nhãn với Odoo: x'] });
  assert.match(down.suggestion, /Nope/);
});

test('gọi AI bằng stream và ghép các đoạn SSE thành một trả lời', async () => {
  const reqs = [];
  const chunk = (c) => `data: ${JSON.stringify({ choices: [{ delta: { content: c } }] })}\n\n`;
  globalThis.fetch = async (_, opts) => { reqs.push(JSON.parse(opts.body)); return { ok: true, text: async () => chunk('{"summary":"tốt",') + chunk('"issues":[],"suggestion":""}') + 'data: [DONE]\n\n' }; };
  const r = await aiReview(FEATURE, 'a.feature', ai);
  assert.equal(r.summary, 'tốt');
  assert.equal(reqs[0].stream, true);
});
