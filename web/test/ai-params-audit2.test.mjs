// npm run test:web — tham số gọi Claude (không gọi mạng thật: fetch giả ghi lại request rồi trả lỗi 400)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.WEB_PASSWORD ??= 'x';
process.env.QC_CHAT_DIR ??= mkdtempSync(join(tmpdir(), 'qc-chat-'));
const { complete } = await import('../lib/ai-review.mjs');
const { streamChat } = await import('../lib/ai-chat.mjs');

/** fetch giả: ghi body request Anthropic, trả 400 để SDK ném lỗi ngay (không thử lại) */
function capture(t) {
  const bodies = [];
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    bodies.push(JSON.parse(init.body));
    return new Response(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'offline' } }), { status: 400, headers: { 'content-type': 'application/json' } });
  });
  return bodies;
}

test('complete: Claude đời mới (cả Fable 5.2) bật fallbacks và effort; model cũ thì không', async (t) => {
  const bodies = capture(t);
  for (const model of ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-fable-5-2', 'claude-fable-5-1', 'claude-haiku-4-5']) {
    await assert.rejects(complete({ provider: 'anthropic', apiKey: 'k', model }, 'S', { type: 'object' }, 'u'));
  }
  const modern = bodies.map((b) => [b.model, b.fallbacks === 'default' && b.output_config?.effort === 'medium']);
  assert.deepEqual(modern, [['claude-opus-5-5', true], ['claude-sonnet-5-5', true], ['claude-fable-5-2', true], ['claude-fable-5-1', true], ['claude-haiku-4-5', false]]);
});

test('streamChat: trần token đủ cho cả file đính kèm 15.000 ký tự đã sửa (4096 cắt cụt khối gherkin)', async (t) => {
  const bodies = capture(t);
  await assert.rejects(streamChat({ provider: 'anthropic', apiKey: 'k', model: '' }, 'S', [{ role: 'user', content: 'q' }], () => {}));
  assert.equal(bodies[0].model, 'claude-opus-5-5');
  assert.ok(bodies[0].max_tokens >= 16_000, `max_tokens=${bodies[0].max_tokens}`);
});
