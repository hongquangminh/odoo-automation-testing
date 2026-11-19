// npm run test:web — Chat AI: câu lệnh hệ thống, lịch sử theo dự án + người dùng, đọc luồng SSE từ gateway giả
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.WEB_PASSWORD ??= 'x';
process.env.QC_CHAT_DIR = mkdtempSync(join(tmpdir(), 'qc-chat-'));
const { checkFeature } = await import('../../scripts/check-feature.mjs');
const { findScenarios, mergeScenarios, chatSystem, checkBlocks, clearChat, readChat, streamChat, toModel, writeChat } = await import('../lib/ai-chat.mjs');

const GOOD = '# language: vi\nTính năng: A\n\n  Kịch bản: B\n    Biết mở menu "Sales > Orders"\n';

test('chatSystem: có tên dự án, bản Odoo, kịch bản, lỗi lần chạy gần nhất và kịch bản đính kèm; chỉ tư vấn', () => {
  const s = chatSystem({
    project: { name: 'ERP ABC' }, envName: 'UAT', version: '18.0 Enterprise',
    cases: [{ path: 'features/p/ban-hang/a.feature', app: 'Sales', suite: 'Báo giá', tags: ['smoke'] }],
    runs: [{ startedAt: '2026-11-14T01:00:00Z', envName: 'UAT', status: 'failed', stats: { passed: 1, failed: 1 }, tests: [{ status: 'failed', title: 'Tạo báo giá', file: 'features/p/ban-hang/a.feature', step: 'bấm nút "Confirm"', error: 'Không thấy "Confirm"', raw: 'Error: timeout' }] }],
    attached: { path: 'features/p/ban-hang/a.feature', text: GOOD, warnings: ['dòng 3 lạ'] },
  });
  for (const x of ['ERP ABC', '18.0 Enterprise', 'ban-hang/a.feature · Sales · Báo giá · @smoke', '✘ "Tạo báo giá"', 'Không thấy "Confirm"', 'dòng 3 lạ', 'Kịch bản: B', 'CHỈ tư vấn']) assert.ok(s.includes(x), x);
  assert.match(chatSystem({ project: { name: 'X' }, cases: [], runs: [] }), /Chưa có lần chạy nào/);
});

/** File dài kiểu Max: n kịch bản @tc-10001.., chia nhóm */
const bigFeature = (n) => '# language: vi\nTính năng: Test case theo nhóm\n\n' + Array.from({ length: n }, (_, i) => {
  const code = 10001 + i;
  return `  # ===== TC-${code} · ghi chú dài ${'x'.repeat(60)}\n  @tc-${code} @nhom-${i % 2 ? 'b' : 'a'}\n  Kịch bản: TC-${code} Tạo mục số ${code}\n    Biết mở menu "Sales > Orders > Orders"\n    Khi bấm nút "New"\n    Thì kiểm tra thấy chữ "Orders"\n`;
}).join('\n');

test('chatSystem: file đính kèm quá dài chỉ gửi mục lục + kịch bản được hỏi, đếm đúng cả file', () => {
  const text = bigFeature(300);
  assert.ok(text.length > 15_000);
  const ctx = { project: { name: 'X' }, cases: [{ path: 'features/p/a.feature', app: 'Sales', suite: 'S', tags: ['tc-10001', 'nhom-a'], count: 300 }], attached: { path: 'features/p/a.feature', text, warnings: [] },
    runs: [{ startedAt: '2026-11-15T01:00:00Z', envName: 'UAT', status: 'failed', stats: { passed: 0, failed: 1 }, tests: [{ status: 'failed', title: 'TC-10250 Tạo mục số 10250', file: 'features/p/a.feature', step: 'bấm nút "New"', error: 'Không thấy "New"' }] }] };
  const s = chatSystem({ ...ctx, question: 'Vì sao kịch bản "TC-10001 Tạo mục số 10001" bị lỗi?' });
  assert.ok(s.length < 40_000, String(s.length));
  assert.match(s, /Tổng số kịch bản trong file: 300/);
  assert.match(s, /tổng cộng 300 kịch bản/);
  assert.match(s, /\n300 · @tc-10300 · TC-10300 Tạo mục số 10300/); // mục lục đủ cả file
  assert.match(s, /nhom-a \(150\)/);
  assert.ok(s.includes('Kịch bản: TC-10001 Tạo mục số 10001'), 'kịch bản được hỏi có nội dung đầy đủ');
  assert.ok(s.includes('Kịch bản: TC-10250 Tạo mục số 10250'), 'kịch bản lỗi ở lần chạy gần nhất cũng được kèm');
  assert.ok(!s.includes('Kịch bản: TC-10100 Tạo mục số 10100'), 'kịch bản không liên quan không gửi');
  assert.match(s, /10250 Tạo mục số 10250 · ✘ lỗi ở lần chạy gần nhất/);
  assert.match(s, /chỉ trả lại các kịch bản cần sửa/);
  assert.ok(!chatSystem({ ...ctx, question: 'hỏi chung', runs: [] }).includes('Kịch bản: TC-10001 Tạo mục số 10001'));
  assert.match(chatSystem({ ...ctx, question: 'hỏi chung', runs: [] }), /nhờ QC nêu mã/);
  assert.match(chatSystem({ ...ctx, question: 'tc10002 sai gì' }), /Kịch bản: TC-10002 Tạo mục số 10002/); // mã viết liền cũng khớp
});

test('chatSystem: danh sách kịch bản của dự án có số kịch bản mỗi file, không liệt kê tag mã từng kịch bản', () => {
  const s = chatSystem({ project: { name: 'X' }, runs: [], cases: [{ path: 'features/p/a.feature', app: 'Sales', suite: 'S', tags: ['tc-10001', 'tc-10002', 'smoke'], count: 284 }, { path: 'features/p/b.feature', app: 'CRM', suite: 'T', tags: [], count: 16 }] });
  assert.match(s, /2 file, tổng cộng 300 kịch bản/);
  assert.match(s, /a\.feature · Sales · S · 284 kịch bản · @smoke\n/);
});

test('chatSystem: lỗi của kịch bản được hỏi luôn được kể, dù nằm ngoài 15 lỗi đầu', () => {
  const tests = Array.from({ length: 40 }, (_, i) => ({ status: 'failed', title: `TC-${10001 + i} Mục ${10001 + i}`, file: 'f', step: 's', error: `lỗi số ${10001 + i}` }));
  const runs = [{ startedAt: '2026-11-15T01:00:00Z', envName: 'UAT', status: 'failed', stats: { passed: 0, failed: 40 }, tests }];
  assert.ok(!chatSystem({ project: { name: 'X' }, cases: [], runs, question: 'sao lỗi?' }).includes('lỗi số 10040'));
  assert.ok(chatSystem({ project: { name: 'X' }, cases: [], runs, question: 'Vì sao TC-10040 lỗi?' }).includes('lỗi số 10040'));
});

test('hỏi theo mã kịch bản mà không đính kèm: tự tìm trong các file; không có thì báo không tìm thấy; lỗi ở lần chạy cũ vẫn được kể', () => {
  const files = [{ path: 'features/p/a.feature', text: bigFeature(3) }, { path: 'features/p/b.feature', text: bigFeature(0) }];
  const base = { project: { name: 'X' }, cases: [], runs: [] };
  assert.equal(findScenarios('có bao nhiêu test case?', files).length, 0);
  const found = findScenarios('Vì sao TC-10002 lỗi?', files);
  assert.deepEqual(found.map((f) => f.path), ['features/p/a.feature']);
  assert.ok(chatSystem({ ...base, question: 'Vì sao TC-10002 lỗi?', found }).includes('Kịch bản: TC-10002 Tạo mục số 10002'));
  assert.match(chatSystem({ ...base, question: 'Vì sao TC-10099 lỗi?', found: findScenarios('Vì sao TC-10099 lỗi?', files) }), /không thấy kịch bản nào có mã hoặc tiêu đề đó/);
  assert.ok(!chatSystem({ ...base, question: 'hỏi chung', found: null }).includes('hệ thống tự tìm'));
  const run = (day, ok) => ({ startedAt: `2026-11-${day}T01:00:00Z`, envName: 'UAT', status: ok ? 'passed' : 'failed', stats: {}, tests: ok ? [] : [{ status: 'failed', title: 'TC-10002 Tạo mục số 10002', file: 'f', step: 'bấm nút "New"', error: 'lỗi cũ xyz' }] });
  const runs = [...Array.from({ length: 5 }, (_, i) => run(20 - i, true)), run(10, false)]; // lỗi nằm ở lần chạy thứ 6
  assert.ok(chatSystem({ ...base, runs, question: 'Vì sao TC-10002 lỗi?' }).includes('lỗi cũ xyz'));
  assert.ok(!chatSystem({ ...base, runs, question: 'hỏi chung' }).includes('lỗi cũ xyz'));
});

test('mergeScenarios: thay đúng kịch bản theo mã, giữ ghi chú #, thêm kịch bản mới ở cuối, các kịch bản khác nguyên vẹn', () => {
  const full = bigFeature(3);
  const patch = '@tc-10002 @nhom-b\nKịch bản: TC-10002 Tạo mục số 10002\n  Biết mở menu "CRM > Pipeline"\n\n@tc-99999\nKịch bản: Mới hoàn toàn\n  Biết mở menu "Sales > Orders > Orders"\n';
  const r = mergeScenarios(full, patch);
  assert.deepEqual([r.replaced, r.added], [1, 1]);
  assert.ok(r.text.includes('# ===== TC-10002 · ghi chú dài'), 'giữ ghi chú');
  assert.ok(r.text.includes('CRM > Pipeline') && r.text.includes('TC-10001 Tạo mục số 10001') && r.text.includes('TC-10003 Tạo mục số 10003'));
  assert.equal((r.text.match(/Kịch bản:/g) ?? []).length, 4);
  assert.ok(r.text.trimEnd().endsWith('Biết mở menu "Sales > Orders > Orders"'));
  assert.equal(checkFeature(r.text, 'x').length, 0);
  assert.equal(mergeScenarios(full, 'không phải kịch bản').error, 'Đề xuất không có kịch bản nào');
});

test('lịch sử chat: riêng theo dự án và người dùng, xoá được, chỉ giữ 100 tin cuối', () => {
  writeChat('p1', 'an', [{ role: 'user', content: 'hi' }]);
  assert.equal(readChat('p1', 'an').length, 1);
  assert.deepEqual([readChat('p2', 'an'), readChat('p1', 'bình/../x')], [[], []]);
  writeChat('p1', 'an', Array.from({ length: 130 }, (_, i) => ({ role: 'user', content: String(i) })));
  assert.deepEqual([readChat('p1', 'an').length, readChat('p1', 'an')[0].content], [100, '30']);
  clearChat('p1', 'an');
  assert.deepEqual(readChat('p1', 'an'), []);
});

test('toModel: bỏ tin lỗi, gộp tin cùng vai, luôn bắt đầu và kết thúc bằng câu hỏi của người dùng', () => {
  const h = [{ role: 'assistant', content: 'mở đầu lạ' }, { role: 'user', content: 'q1' }, { role: 'assistant', content: '', error: 'AI lỗi' }, { role: 'user', content: 'q2' }, { role: 'assistant', content: 'a2' }];
  assert.deepEqual(toModel(h, 'q3'), [{ role: 'user', content: 'q1\n\nq2' }, { role: 'assistant', content: 'a2' }, { role: 'user', content: 'q3' }]);
  assert.deepEqual(toModel([], 'q'), [{ role: 'user', content: 'q' }]);
});

test('checkBlocks: kiểm tra cú pháp từng khối gherkin đã đóng, khối chưa đóng bị bỏ qua', () => {
  const r = checkBlocks(`đây\n\`\`\`gherkin\n${GOOD}\`\`\`\nvà\n\`\`\`gherkin\n# language: vi\nTính năng: A\n  Kịch bản: B\n    Biết làm bậy bạ\n\`\`\`\n\`\`\`gherkin\nchưa đóng`);
  assert.equal(r.length, 2);
  assert.deepEqual([r[0].errors.length, r[1].errors.length > 0], [0, true]);
});

test('streamChat: ghép từng đoạn SSE của gateway (kể cả đoạn bị cắt đôi, dòng ping, [DONE]); key sai báo status 401', async () => {
  let seen;
  const srv = createServer(async (req, res) => {
    let b = ''; for await (const c of req) b += c;
    seen = { auth: req.headers.authorization, body: JSON.parse(b) };
    if (req.headers.authorization !== 'Bearer ok') return res.writeHead(401, { 'content-type': 'application/json' }).end('{"error":"API key required"}');
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const ev = (t) => `data: ${JSON.stringify({ choices: [{ delta: { content: t } }] })}\n\n`;
    res.write(': ping\n\n' + `data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: 'nghĩ' } }] })}\n\n` + ev('Xin '));
    const x = ev('chào');
    res.write(x.slice(0, 20)); await new Promise((r) => setTimeout(r, 10)); res.write(x.slice(20) + 'data: [DONE]\n\n');
    res.end();
  }).listen(0);
  await new Promise((r) => srv.on('listening', r));
  const ai = { provider: 'custom', baseUrl: `http://127.0.0.1:${srv.address().port}/v1`, apiKey: 'ok', model: 'm' };
  const parts = [];
  assert.equal(await streamChat(ai, 'SYS', [{ role: 'user', content: 'q' }], (t) => parts.push(t)), 'Xin chào');
  assert.deepEqual(parts, ['Xin ', 'chào']);
  assert.deepEqual([seen.body.stream, seen.body.messages[0]], [true, { role: 'system', content: 'SYS' }]);
  await assert.rejects(streamChat({ ...ai, apiKey: 'sai' }, 'S', [{ role: 'user', content: 'q' }], () => {}), (e) => e.status === 401 && /API key/.test(e.message));
  srv.close();
});
