// Việc nhỏ từ issue #197/#198: dọn chat theo người dùng khi xoá tài khoản.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'qc-easy-'));
process.env.QC_CHAT_DIR = dir;
process.env.WEB_PASSWORD ??= 'test';
const { readChat, writeChat, purgeUserChats } = await import('../lib/ai-chat.mjs');

test('purgeUserChats: xoá hội thoại của đúng người đó ở mọi dự án, giữ của người khác', () => {
  const msg = [{ role: 'user', text: 'xin chào' }];
  writeChat('du-an-a', 'an', msg); writeChat('du-an-b', 'an', msg); writeChat('du-an-a', 'binh', msg);
  purgeUserChats('an');
  assert.deepEqual(readChat('du-an-a', 'an'), []);
  assert.deepEqual(readChat('du-an-b', 'an'), []);
  assert.equal(readChat('du-an-a', 'binh').length, 1);
  assert.doesNotThrow(() => purgeUserChats('khong-ton-tai'));
});
after(() => rmSync(dir, { recursive: true, force: true }));
