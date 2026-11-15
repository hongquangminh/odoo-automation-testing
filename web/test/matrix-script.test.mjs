// #168: the Odoo matrix script must not report success when it could not start a requested version (fake docker, no Odoo needed).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const SCRIPT = resolve(import.meta.dirname, '..', '..', 'scripts', 'odoo-matrix.sh');
const run = (env) => {
  const bin = mkdtempSync(join(tmpdir(), 'fake-docker-'));
  writeFileSync(join(bin, 'docker'), '#!/bin/sh\nexit 1\n'); // refuses to start or inspect anything
  chmodSync(join(bin, 'docker'), 0o755);
  try { return spawnSync('bash', [SCRIPT, '17', '20'], { env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, ...env }, encoding: 'utf8' }); }
  finally { rmSync(bin, { recursive: true, force: true }); }
};

test('#168 a required version that cannot start fails the run, and zero versions run is never green', () => {
  const r = run({});
  assert.notEqual(r.status, 0);
  assert.match(r.stdout, /Odoo 17: KHÔNG dựng được/);
  assert.match(r.stdout, /yêu cầu 2 bản, đã chạy 0/);
});

test('#168 only versions listed in MATRIX_OPTIONAL may be skipped, and skipping everything still fails', () => {
  const r = run({ MATRIX_OPTIONAL: '17 20' });
  assert.match(r.stdout, /Odoo 17: không dựng được .*bỏ qua/);
  assert.match(r.stdout, /Odoo 20: không dựng được .*bỏ qua/);
  assert.notEqual(r.status, 0);
});
