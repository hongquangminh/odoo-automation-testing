// #127: entrypoint phải sửa quyền volume bind mount do image cũ (chạy root) để lại rồi hạ xuống pwuser, không chạy server bằng root.
// Giả lập container bằng lệnh giả trong PATH: không cần Docker hay quyền root.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const SCRIPT = resolve(import.meta.dirname, '..', '..', 'docker-entrypoint.sh');

/** Chạy entrypoint với id/chown/find/mkdir/runuser giả; trả về dòng chạy cuối và log các lệnh đã gọi */
const run = (uid, override = {}) => {
  const bin = mkdtempSync(join(tmpdir(), 'entrypoint-fakes-'));
  const log = join(bin, 'calls.log');
  for (const [name, body] of [
    ['id', `echo ${uid}`],
    ['find', `echo "find $*" >> "${log}"`],
    ['chown', `echo "chown $*" >> "${log}"`],
    ['mkdir', `echo "mkdir $*" >> "${log}"`],
    ['runuser', 'echo "runuser $*"'],
    ['node', 'echo "node $*"'],
  ]) {
    writeFileSync(join(bin, name), `#!/bin/sh\n${override[name] ?? body}\n`);
    chmodSync(join(bin, name), 0o755);
  }
  try {
    const r = spawnSync('sh', [SCRIPT, 'node', 'web/server.mjs'], { env: { ...process.env, PATH: `${bin}:${process.env.PATH}` }, encoding: 'utf8' });
    return { ...r, calls: (() => { try { return readFileSync(log, 'utf8'); } catch { return ''; } })() };
  } finally {
    rmSync(bin, { recursive: true, force: true });
  }
};

test('#127 container (root) chown dữ liệu cũ rồi chạy server bằng pwuser', () => {
  const r = run(0);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /runuser -u pwuser -- node web\/server\.mjs/);
  for (const d of ['/app/runs', '/app/testcases', '/app/features']) assert.match(r.calls, new RegExp(`find ${d} ! -user pwuser`));
  assert.match(r.calls, /chown -h pwuser:pwuser/);
  assert.match(r.calls, /chown pwuser:pwuser \/app /);
  for (const d of ['.auth', 'test-results', 'playwright-report', 'blob-report', '.features-gen']) assert.match(r.calls, new RegExp(`/app/${d}`));
});

test('#127 không phải root (chạy tay ngoài container) thì exec thẳng, không chown', () => {
  const r = run(1000);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.calls, '');
  assert.match(r.stdout, /node web\/server\.mjs/);
  assert.doesNotMatch(r.stdout, /runuser/);
});

test('#127 chown lỗi (file biến mất, volume lạ...) chỉ cảnh báo, container vẫn chạy pwuser', () => {
  const r = run(0, { chown: 'exit 1' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /cảnh báo: /);
  assert.match(r.stdout, /runuser -u pwuser -- node web\/server\.mjs/);
});
