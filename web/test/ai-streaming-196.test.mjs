// npm run test:web — #196: AI kiểm tra/sinh dùng stream với trần 64k; chat xử lý refusal/max_tokens
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.WEB_PASSWORD ??= 'x';
process.env.QC_CHAT_DIR ??= mkdtempSync(join(tmpdir(), 'qc-chat-'));
const { aiReview } = await import('../lib/ai-review.mjs');
const { streamChat } = await import('../lib/ai-chat.mjs');

const FEATURE = 'Tính năng: A\n\n  Kịch bản: B\n    Biết mở menu "Sales > Orders"\n';
const ai = (model = 'claude-opus-5-5') => ({ provider: 'anthropic', apiKey: 'k', model });

/** Chuỗi SSE đúng định dạng Anthropic để SDK ghép thành finalMessage */
function sse(text, stopReason = 'end_turn', outputTokens = 20) {
  const ev = (type, data) => `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
  return [
    ev('message_start', { type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 0 } } }),
    ev('content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }),
    ev('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } }),
    ev('content_block_stop', { type: 'content_block_stop', index: 0 }),
    ev('message_delta', { type: 'message_delta', delta: { stop_reason: stopReason, stop_sequence: null }, usage: { output_tokens: outputTokens } }),
    ev('message_stop', { type: 'message_stop' }),
  ].join('');
}

/** fetch giả: ghi body + header request, trả một luồng SSE cố định */
function reply(t, text, stopReason, outputTokens) {
  const reqs = [];
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    reqs.push({ body: JSON.parse(init.body), headers: init.headers ?? {} });
    return new Response(sse(text, stopReason, outputTokens), { status: 200, headers: { 'content-type': 'text/event-stream' } });
  });
  return reqs;
}
/** betas gửi qua header "anthropic-beta" (SDK bỏ khỏi body); SDK có thể truyền Headers hoặc object */
const betaHeader = (req) => (typeof req.headers.get === 'function' ? req.headers.get('anthropic-beta') : req.headers['anthropic-beta'] ?? req.headers['Anthropic-Beta']) ?? '';

test('aiReview: gọi stream, trần 64.000 token, đọc đủ JSON lớn khi end_turn', async (t) => {
  const summary = 'Tốt: ' + 'kịch bản dài '.repeat(8_000);
  const payload = JSON.stringify({ summary, issues: [], suggestion: '' });
  assert.ok(payload.length > 100_000 && payload.length > 16_000 * 4);
  const reqs = reply(t, payload, 'end_turn', 20_000);
  const r = await aiReview(FEATURE, 'a.feature', ai());
  assert.equal(reqs[0].body.stream, true);
  assert.equal(reqs[0].body.max_tokens, 64_000);
  assert.equal(r.summary, summary);
  assert.deepEqual([r.issues.length, r.suggestion], [0, '']);
});

test('aiReview: model đời mới vẫn gửi fallbacks/effort qua stream', async (t) => {
  const reqs = reply(t, JSON.stringify({ summary: 'ok', issues: [], suggestion: '' }), 'end_turn');
  await aiReview(FEATURE, 'a.feature', ai());
  assert.equal(reqs[0].body.fallbacks, 'default');
  assert.match(betaHeader(reqs[0]), /server-side-fallback-2026-07-01/);
  assert.equal(reqs[0].body.output_config?.effort, 'medium');
});

test('aiReview: bị cắt vì max_tokens vẫn báo nội dung quá dài', async (t) => {
  reply(t, '{"summary":"cụt"', 'max_tokens');
  await assert.rejects(aiReview(FEATURE, 'a.feature', ai()), /Nội dung quá dài/);
});

test('streamChat: model đời mới dùng effort low + fallback phía máy chủ', async (t) => {
  const reqs = reply(t, 'Xin chào', 'end_turn');
  const parts = [];
  const out = await streamChat(ai(), 'S', [{ role: 'user', content: 'q' }], (x) => parts.push(x));
  assert.equal(reqs[0].body.stream, true);
  assert.equal(reqs[0].body.output_config?.effort, 'low');
  assert.equal(reqs[0].body.fallbacks, 'default');
  assert.match(betaHeader(reqs[0]), /server-side-fallback-2026-07-01/);
  assert.equal(out, 'Xin chào');
  assert.deepEqual(parts, ['Xin chào']);
});

test('streamChat: stop_reason max_tokens giữ câu trả lời và báo đã bị cắt', async (t) => {
  reply(t, 'Một nửa câu trả lời', 'max_tokens');
  const parts = [];
  const out = await streamChat(ai(), 'S', [{ role: 'user', content: 'q' }], (x) => parts.push(x));
  assert.ok(out.startsWith('Một nửa câu trả lời'), out);
  assert.match(out, /bị cắt/i);
  assert.equal(parts.join(''), out, 'phần báo cắt cũng phải chảy về trình duyệt');
});

test('streamChat: stop_reason refusal báo AI từ chối trả lời', async (t) => {
  reply(t, '', 'refusal');
  await assert.rejects(streamChat(ai(), 'S', [{ role: 'user', content: 'q' }], () => {}), /AI từ chối trả lời câu hỏi này/);
});

// #196/#170: ghi usage (số token, cache, độ trễ) mỗi lần gọi AI để đo trước khi bật prompt caching; không ghi nội dung prompt
test('aiReview ghi một dòng usage, không kèm nội dung prompt', async (t) => {
  reply(t, JSON.stringify({ summary: 'ok', issues: [], suggestion: '' }), 'end_turn', 20);
  const logs = [];
  t.mock.method(console, 'log', (...a) => logs.push(a.join(' ')));
  await aiReview(FEATURE, 'a.feature', ai());
  const line = logs.find((l) => l.startsWith('AI usage '));
  assert.ok(line, 'phải có dòng "AI usage {...}"');
  const u = JSON.parse(line.slice('AI usage '.length));
  assert.deepEqual([u.model, u.in, u.out], ['claude-opus-5-5', 10, 20]);
  assert.equal(typeof u.ms, 'number');
  assert.ok(!line.includes('Biết mở menu'), 'không ghi nội dung kịch bản');
});

test('streamChat ghi một dòng usage', async (t) => {
  reply(t, 'xin chào', 'end_turn', 7);
  const logs = [];
  t.mock.method(console, 'log', (...a) => logs.push(a.join(' ')));
  await streamChat(ai(), 'system', [{ role: 'user', content: 'hi' }], () => {});
  const u = JSON.parse(logs.find((l) => l.startsWith('AI usage ')).slice('AI usage '.length));
  assert.deepEqual([u.kind, u.out], ['chat', 7]);
});
