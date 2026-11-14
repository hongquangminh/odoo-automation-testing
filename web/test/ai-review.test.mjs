// npm run test:web — AI giả lập bằng cách thay fetch
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aiReview, diffScenarios } from '../lib/ai-review.mjs';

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

const BIG = (n) => `# language: vi\nTính năng: Dài\n\n${Array.from({ length: n }, (_, i) => `  # gốc ${i}\n  @tc-${i}\n  Kịch bản: TC ${i}\n    Biết mở menu "Sales > Orders"\n    Thì kiểm tra trạng thái là "${'x'.repeat(900)}"\n`).join('\n')}`;

test('splitFeature: file ngắn giữ nguyên; file dài cắt theo kịch bản (kèm tag/ghi chú), mỗi phần có phần đầu file', async () => {
  const { splitFeature } = await import('../lib/ai-review.mjs');
  assert.equal(splitFeature(FEATURE).length, 1);
  const parts = splitFeature(BIG(40));
  assert.ok(parts.length >= 3 && parts.every((p) => p.text.length <= 20_000 && p.text.startsWith('# language: vi\nTính năng: Dài')));
  assert.equal(parts.map((p) => p.text.match(/^\s*Kịch bản:/gm).length).reduce((a, b) => a + b), 40);
  assert.ok(parts.every((p) => /^\s*# gốc/m.test(p.text.split('\n')[p.head])), 'phần bắt đầu từ dòng ghi chú/tag của kịch bản đầu');
});

test('aiReviewParts: gộp góp ý của các phần, quy dòng về file gốc, phần lỗi thành cảnh báo', async () => {
  const { aiReviewParts, splitFeature } = await import('../lib/ai-review.mjs');
  const text = BIG(40);
  const parts = splitFeature(text);
  const lines = text.split('\n');
  const review = async (t) => {
    if (t === parts[1].text) throw new Error('hỏng');
    const i = parts.findIndex((p) => p.text === t);
    // góp ý ở dòng "Kịch bản:" đầu tiên của phần (số dòng tính trong phần)
    const line = t.split('\n').findIndex((l) => /Kịch bản:/.test(l)) + 1;
    return { summary: `ok ${i}`, issues: [{ line, level: 'gợi ý', message: `m${i}` }], suggestion: 'sửa' }; // đề xuất không phải kịch bản → bỏ
  };
  const r = await aiReviewParts(text, review);
  assert.equal(r.suggestion, '');
  assert.match(r.summary, /theo \d+ phần/);
  const hit = r.issues.find((x) => x.message === 'm2');
  assert.match(lines[hit.line - 1], /Kịch bản:/); // dòng quy về file gốc vẫn trỏ đúng kịch bản
  assert.ok(r.issues.some((x) => /AI chưa kiểm tra được: hỏng/.test(x.message) && x.line === parts[1].start + 1));
  await assert.rejects(aiReviewParts(text, async () => { throw new Error('x'); }), /x/);
});

test('aiReviewParts: ghép bản đề xuất từng phần; phần làm mất kịch bản hoặc sai cú pháp thì giữ nguyên phần gốc', async () => {
  const { aiReviewParts, splitFeature } = await import('../lib/ai-review.mjs');
  const text = BIG(40);
  const parts = splitFeature(text);
  const review = async (t) => {
    const i = parts.findIndex((p) => p.text === t);
    if (i === 0) return { summary: 'a', issues: [], suggestion: t.replace('  @tc-0\n', '  @tc-0 @smoke\n') }; // sửa hợp lệ
    if (i === 1) return { summary: 'b', issues: [], suggestion: t.split('\n').slice(0, -6).join('\n') }; // làm mất 1 kịch bản
    return { summary: 'c', issues: [], suggestion: '' };
  };
  const r = await aiReviewParts(text, review);
  assert.match(r.suggestion, /@tc-0 @smoke/);
  assert.equal(r.suggestion.match(/^\s*Kịch bản:/gm).length, 40);
  assert.equal(r.suggestion.replace('@tc-0 @smoke', '@tc-0').trimEnd(), text.trimEnd()); // ngoài chỗ sửa hợp lệ, mọi thứ giữ nguyên
  assert.match(r.summary, /đề xuất sửa ở 1\//);
  const none = await aiReviewParts(text, async () => ({ summary: 'x', issues: [], suggestion: '' }));
  assert.equal(none.suggestion, '');
});

test('aiReviewParts: giữ bản sửa Bối cảnh dùng chung khi ghép các phần', async () => {
  const { aiReviewParts, splitFeature } = await import('../lib/ai-review.mjs');
  const text = BIG(40).replace('Tính năng: Dài\n', 'Tính năng: Dài\nBối cảnh:\n  Biết mở menu "Sales > Old"\n');
  assert.ok(splitFeature(text).length > 1);
  const r = await aiReviewParts(text, async (t) => ({
    summary: 'Đã sửa menu trong Bối cảnh', issues: [], suggestion: t.replace('Sales > Old', 'Sales > Orders'),
  }));
  assert.equal(r.suggestion, text.replace('Sales > Old', 'Sales > Orders'));
  assert.match(r.summary, /AI đề xuất sửa/);
});

test('aiReviewParts: lấy bản sửa đầu file từ phần sau khi phần đầu lỗi', async () => {
  const { aiReviewParts, splitFeature } = await import('../lib/ai-review.mjs');
  const text = BIG(40), parts = splitFeature(text);
  const r = await aiReviewParts(text, async (t) => {
    if (t === parts[0].text) throw new Error('phần đầu lỗi');
    return { summary: 'Đổi tên tính năng', issues: [], suggestion: t.replace('Tính năng: Dài', 'Tính năng: Đã sửa') };
  });
  assert.equal(r.suggestion, text.replace('Tính năng: Dài', 'Tính năng: Đã sửa'));
});

test('aiReviewParts: báo xung đột thay vì ghép các Bối cảnh đề xuất khác nhau', async () => {
  const { aiReviewParts, splitFeature } = await import('../lib/ai-review.mjs');
  const text = BIG(40), parts = splitFeature(text);
  const r = await aiReviewParts(text, async (t) => ({
    summary: 'Đổi tên tính năng', issues: [], suggestion: t.replace('Tính năng: Dài', `Tính năng: Phần ${parts.findIndex((p) => p.text === t)}`),
  }));
  assert.equal(r.suggestion, '');
  assert.ok(r.issues.some((i) => i.line === 0 && /phần đầu file.*khác nhau/.test(i.message)));
});

test('diffScenarios: chia phần đầu + từng kịch bản, ghép lại đúng bản gốc; chỉ chỗ AI sửa có after', () => {
  const sc = (n, step) => `  @tc-${n}\n  Kịch bản: TC ${n}\n    Khi ${step}\n`;
  const head = '# language: vi\nTính năng: A\n\n';
  const orig = head + sc(1, 'lưu') + '\n' + sc(2, 'mở') + '\n' + sc(3, 'xóa');
  const sug = orig.replace('Khi mở', 'Khi bấm nút "New"');
  const d = diffScenarios(orig, sug);
  assert.deepEqual(d.map((x) => x.after !== undefined), [false, false, true, false]);
  assert.equal(d.map((x) => x.before).join(''), orig);
  assert.equal(d.map((x) => x.after ?? x.before).join(''), sug);
  // bỏ chỗ sửa duy nhất thì ghép ra bản gốc; đổi cả phần đầu cũng được tính là một chỗ
  assert.equal(diffScenarios(orig, orig.replace('Tính năng: A', 'Tính năng: B'))[0].after.includes('Tính năng: B'), true);
  // không khác gì, khác số kịch bản, hoặc không có kịch bản: không chia
  assert.equal(diffScenarios(orig, orig), undefined);
  assert.equal(diffScenarios(orig, head + sc(1, 'lưu')), undefined);
  assert.equal(diffScenarios('Tính năng: A', sug), undefined);
  // file không có phần đầu (bắt đầu ngay bằng kịch bản) vẫn ghép lại đúng
  const noHead = sc(1, 'a') + '\n' + sc(2, 'b');
  assert.equal(diffScenarios(noHead, noHead.replace('Khi b', 'Khi c')).map((x) => x.after ?? x.before).join(''), noHead.replace('Khi b', 'Khi c'));
});

const TWO = 'Tính năng: A\n\n  Kịch bản: B1\n    Biết mở menu "Sales > Orders > Quotations"\n    Và lưu\n\n  Kịch bản: B2\n    Biết mở menu "Sales > Orders > Quotations"\n    Khi bấm nút "New"\n';

test('bản đề xuất có 1 kịch bản hỏng: chỉ bỏ kịch bản đó, kịch bản sửa tốt vẫn giữ', async () => {
  prompts = [];
  // B1 sửa tốt (thêm bước), B2 đổi sang menu Odoo không có
  const sug = TWO.replace('    Và lưu', '    Và lưu\n    Thì kiểm tra thấy chữ "Quotation"').replace(/(B2\n    Biết mở menu ")[^"]*/, '$1Sales > Nope');
  reply({ summary: 's', issues: [], suggestion: sug });
  const v = async (t) => [...t.matchAll(/^.*Sales > Nope.*$/gm)].map((m) => `a.feature (${t.slice(0, m.index).split('\n').length + 1}): không thấy menu "Sales > Nope" trên Odoo.`).slice(0, 1);
  const r = await aiReview(TWO, 'a.feature', ai, { warnings: [], verify: v });
  assert.match(r.suggestion, /kiểm tra thấy chữ "Quotation"/);
  assert.doesNotMatch(r.suggestion, /Nope/);
  assert.match(r.issues.at(-1).message, /1 kịch bản khác.*Sales > Nope/);
});

test('mọi chỗ AI sửa đều hỏng thì bỏ cả bản; lỗi sẵn có ở kịch bản AI không đụng tới không làm mất bản sửa', async () => {
  reply({ summary: 's', issues: [], suggestion: TWO.replace('Và lưu', 'Và lưu\n    Và nhảy múa') });
  const bad = await aiReview(TWO, 'a.feature', ai, { warnings: [], verify: async () => [] });
  assert.equal(bad.suggestion, '');
  assert.match(bad.issues.at(-1).message, /sai cú pháp/);
  // cảnh báo ở B2 (dòng 9) có sẵn ở bản gốc và AI chỉ sửa B1: giữ
  const pre = 'a.feature (9): form sale.order không có nút "New"';
  reply({ summary: 's', issues: [], suggestion: TWO.replace('Và lưu', 'Và lưu\n    Thì kiểm tra thấy chữ "Q"') });
  const keep = await aiReview(TWO, 'a.feature', ai, { warnings: [pre], verify: async () => [pre.replace('(9)', '(10)').replace('New', 'New2')] });
  assert.match(keep.suggestion, /kiểm tra thấy chữ "Q"/);
});

test('máy đã thấy cảnh báo thì prompt yêu cầu AI kèm bản sửa; QC bấm "Nhờ AI sửa" cũng vậy', async () => {
  prompts = [];
  reply({ summary: 's', issues: [], suggestion: '' });
  await aiReview(FEATURE, 'a.feature', ai, { warnings: [] });
  await aiReview(FEATURE, 'a.feature', ai, { warnings: ['a.feature (6): Odoo chưa có "X"'] });
  await aiReview(FEATURE, 'a.feature', ai, { warnings: [], fix: true });
  assert.deepEqual(prompts.map((p) => p.includes('CHẾ ĐỘ SỬA')), [false, true, true]);
});
