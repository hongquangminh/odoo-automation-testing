// npm run test:web — Chat AI: câu lệnh hệ thống, lịch sử theo dự án + người dùng, đọc luồng SSE từ gateway giả
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.WEB_PASSWORD ??= 'x';
process.env.QC_CHAT_DIR = mkdtempSync(join(tmpdir(), 'qc-chat-'));
const { chatSystem, checkBlocks, clearChat, readChat, streamChat, toModel, writeChat } = await import('../lib/ai-chat.mjs');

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

test('chatSystem: kịch bản đính kèm quá dài bị từ chối trước khi gọi AI, không gửi bản cắt mất đuôi', async (t) => {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    calls++;
    return { ok: true, body: (async function* () { yield Buffer.from('data: [DONE]\n\n'); })() };
  });
  const content = GOOD + '#'.repeat(15_000 - GOOD.length - 'TAIL'.length) + 'TAIL';
  const context = { project: { name: 'X' }, cases: [], runs: [], attached: { path: 'a.feature', text: content, warnings: [] } };
  assert.ok(chatSystem(context).includes(content));
  await assert.rejects(async () => streamChat(
    { provider: 'custom', baseUrl: 'http://offline', model: 'fake' },
    chatSystem({ ...context, attached: { ...context.attached, text: content + 'x' } }),
    [{ role: 'user', content: 'Sửa kịch bản này' }], () => {},
  ), /15[.,]?000.*[Tt]ách/);
  assert.equal(calls, 0);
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
