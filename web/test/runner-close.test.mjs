import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const SRC = resolve(import.meta.dirname, '..', '..');
// Lệnh giả: thay meta.json bằng 1 thư mục để writeMeta trong handler close ném EISDIR (giống ổ đầy/lỗi ghi thật)
const BREAK_META = 'd="$(dirname "$QC_PROGRESS_FILE")"; rm -f "$d/meta.json" && mkdir "$d/meta.json"';

function runFixture(script, env = {}) {
  const root = mkdtempSync(join(tmpdir(), 'qc-runner-close-'));
  try {
    for (const d of ['web', 'scripts', 'src/bdd']) cpSync(join(SRC, d), join(root, d), { recursive: true });
    cpSync(join(SRC, 'package.json'), join(root, 'package.json'));
    symlinkSync(join(SRC, 'node_modules'), join(root, 'node_modules'));
    mkdirSync(join(root, 'runs'), { recursive: true });
    writeFileSync(join(root, 'fixture.mjs'), script);
    return JSON.parse(execFileSync(process.execPath, ['fixture.mjs'], {
      cwd: root, env: { ...process.env, WEB_PASSWORD: randomBytes(24).toString('hex'), SECRET_KEY: randomBytes(32).toString('hex'), ...env }, encoding: 'utf8', timeout: 15_000,
    }));
  } finally { rmSync(root, { recursive: true, force: true }); }
}

test('lỗi ghi meta.json trong handler close không giữ trạng thái bận', () => {
  const result = runFixture(`
const { startRun, current } = await import('./web/lib/runner.mjs');
const project = { id: 'default', name: 'Default' }, target = { id: 'dev', name: 'Dev' };
const errors = [], calls = [];
let uncaught = null;
process.on('uncaughtException', (e) => { uncaught = e; });
const log = console.error;
console.error = (...args) => errors.push(args.map((a) => (a instanceof Error ? a.message : String(a))).join(' '));
const id = startRun([], undefined, project, target, { onDone: (m) => { calls.push(m); } });
const deadline = Date.now() + 5000;
while (!calls.length && !uncaught && Date.now() < deadline) await new Promise((r) => setTimeout(r, 25));
console.error = log;
console.log(JSON.stringify({ id, running: current.id, calls, errors, uncaught: uncaught ? String(uncaught) : null }));
`, { QC_RUN_CMD: BREAK_META });
  assert.equal(result.running, null, 'lần chạy sau vẫn bị báo bận');
  assert.equal(result.calls.length, 1, 'onDone phải được gọi đúng 1 lần để AI/lịch không treo');
  assert.equal(result.calls[0].id, result.id);
  assert.equal(result.calls[0].status, 'failed');
  assert.match(result.calls[0].note, /^Không ghi được kết quả lần chạy \(EISDIR\)/);
  assert.equal(result.uncaught, null);
  assert.match(result.errors.join('\n'), /EISDIR/);
});

test('onDone ném lỗi (ghi lịch ENOSPC) không làm sập server', () => {
  const result = runFixture(`
const { startRun, current } = await import('./web/lib/runner.mjs');
const project = { id: 'default', name: 'Default' }, target = { id: 'dev', name: 'Dev' };
const errors = [];
let uncaught = null, called = 0, busyAtCall;
process.on('uncaughtException', (e) => { uncaught = e; });
const log = console.error;
console.error = (...args) => errors.push(args.map((a) => (a instanceof Error ? a.message : String(a))).join(' '));
const id = startRun([], undefined, project, target, { onDone: () => { called++; busyAtCall = current.id; throw new Error('ENOSPC: no space left on device, write'); } });
const deadline = Date.now() + 5000;
while (!called && !uncaught && Date.now() < deadline) await new Promise((r) => setTimeout(r, 25));
console.error = log;
console.log(JSON.stringify({ id, running: current.id, called, busyAtCall: busyAtCall ?? null, errors, uncaught: uncaught ? String(uncaught) : null }));
`, { QC_RUN_CMD: 'exit 0' });
  assert.equal(result.called, 1);
  assert.equal(result.busyAtCall, null, 'phải nhả bận trước khi gọi onDone');
  assert.equal(result.running, null);
  assert.equal(result.uncaught, null, 'lỗi của onDone không được thành uncaught làm sập server');
  assert.match(result.errors.join('\n'), /Xử lý kết quả lần chạy \S+ lỗi:.*ENOSPC/);
});
