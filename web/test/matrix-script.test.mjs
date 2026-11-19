// #168: the Odoo matrix script must not report success when it could not start, authenticate against, or seed a requested version (fake docker/curl, no Odoo needed).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const SCRIPT = resolve(import.meta.dirname, '..', '..', 'scripts', 'odoo-matrix.sh');

// Fake docker that refuses to start or inspect anything.
const run = (env) => {
  const bin = mkdtempSync(join(tmpdir(), 'fake-docker-'));
  writeFileSync(join(bin, 'docker'), '#!/bin/sh\nexit 1\n');
  chmodSync(join(bin, 'docker'), 0o755);
  try { return spawnSync('bash', [SCRIPT, '17', '20'], { env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, ...env }, encoding: 'utf8', timeout: 60_000 }); }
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

// Fake docker/curl/npx/sleep so the whole run completes without Docker or Odoo.
// The readiness loop's `sleep 5` becomes a no-op, so "never ready" runs the 120
// attempts instantly instead of waiting 10 minutes.
const DOCKER_OK = `#!/bin/sh
case "$1" in
  inspect) exit 1 ;;
  port) echo 127.0.0.1:32768 ;;
  *) exit 0 ;;
esac
`;
const CURL_FAKE = `#!/bin/sh
url=""
for a in "$@"; do case "$a" in http*) url=$a ;; esac; done
case "$url" in
  */web/webclient/version_info) [ -n "\${FAKE_NOT_READY:-}" ] && exit 22; exit 0 ;;
  */web/session/authenticate) printf '%s' "\${FAKE_AUTH:-}" ;;
  */web/session/get_session_info) printf '%s' "\${FAKE_SESSION-\${FAKE_AUTH:-}}" ;;
  */web/dataset/call_kw) printf '%s' "\${FAKE_CALL:-}" ;;
esac
exit 0
`;
const NOOP = '#!/bin/sh\nexit 0\n';

const runWithFakes = (env = {}) => {
  const bin = mkdtempSync(join(tmpdir(), 'matrix-fakes-'));
  for (const [name, body] of [['docker', DOCKER_OK], ['curl', CURL_FAKE], ['npx', NOOP], ['sleep', NOOP]]) {
    writeFileSync(join(bin, name), body);
    chmodSync(join(bin, name), 0o755);
  }
  try {
    return spawnSync('bash', [SCRIPT, '17'], { cwd: resolve(import.meta.dirname, '..', '..'), env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, ...env }, encoding: 'utf8', timeout: 60_000 });
  } finally { rmSync(bin, { recursive: true, force: true }); }
};

const AUTH_OK = '{"jsonrpc": "2.0", "id": 1, "result": {"uid": 2, "db": "q17"}}'; // Odoo trả JSON có dấu cách sau dấu hai chấm
const CALL_OK = '{"jsonrpc":"2.0","id":1,"result":1}';

test('#168 a version that never becomes ready fails the run instead of continuing', () => {
  const r = runWithFakes({ FAKE_NOT_READY: '1', FAKE_AUTH: AUTH_OK, FAKE_CALL: CALL_OK });
  assert.notEqual(r.status, 0);
  assert.match(r.stdout, /Odoo 17: không lên sau 10 phút/);
  assert.match(r.stdout, /yêu cầu 1 bản, đã chạy 0/);
});

test('#168 authenticate without a uid fails the run instead of continuing', () => {
  const r = runWithFakes({ FAKE_AUTH: '{"jsonrpc":"2.0","id":1,"result":{}}', FAKE_CALL: CALL_OK });
  assert.notEqual(r.status, 0);
  assert.match(r.stdout, /Odoo 17: đăng nhập thất bại/);
});

test('#195 a version whose get_session_info returns no uid fails the run', () => {
  const r = runWithFakes({ FAKE_AUTH: AUTH_OK, FAKE_SESSION: '{"jsonrpc":"2.0","id":1,"error":{"code":404}}', FAKE_CALL: CALL_OK });
  assert.notEqual(r.status, 0);
  assert.match(r.stdout, /Odoo 17: get_session_info không trả uid/);
});

test('#168 a create call returning a JSON-RPC error fails the run instead of continuing', () => {
  const r = runWithFakes({ FAKE_AUTH: AUTH_OK, FAKE_CALL: '{"jsonrpc":"2.0","id":1,"result":null,"error":{"code":1,"message":"boom"}}' });
  assert.notEqual(r.status, 0);
  assert.match(r.stdout, /Odoo 17: tạo (khách|sản phẩm) thất bại/);
});

test('#168 the success path still exits 0 and counts the version as run', () => {
  const r = runWithFakes({ FAKE_AUTH: AUTH_OK, FAKE_CALL: CALL_OK });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  assert.match(r.stdout, /yêu cầu 1 bản, đã chạy 1/);
});

// #168: một số bản chạy được, một bản không dựng được → cả lần chạy vẫn đỏ và coverage ghi rõ chạy/yêu cầu
const MIXED_DOCKER = `#!/bin/sh
case "$1" in
  inspect) exit 1 ;;
  port) echo 127.0.0.1:32768 ;;
  run) case "$*" in *ci-o18*) exit 1 ;; esac; exit 0 ;;
  *) exit 0 ;;
esac
`;
const runMixed = (summary) => {
  const bin = mkdtempSync(join(tmpdir(), 'matrix-mixed-'));
  for (const [name, body] of [['docker', MIXED_DOCKER], ['curl', CURL_FAKE], ['npx', NOOP], ['sleep', NOOP]]) {
    writeFileSync(join(bin, name), body);
    chmodSync(join(bin, name), 0o755);
  }
  try {
    return spawnSync('bash', [SCRIPT, '17', '18'], { cwd: resolve(import.meta.dirname, '..', '..'), env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, FAKE_AUTH: AUTH_OK, FAKE_CALL: CALL_OK, GITHUB_STEP_SUMMARY: summary }, encoding: 'utf8', timeout: 60_000 });
  } finally { rmSync(bin, { recursive: true, force: true }); }
};

test('#168 một bản chạy được, một bản không dựng được: vẫn đỏ, coverage ghi vào GITHUB_STEP_SUMMARY', () => {
  const dir = mkdtempSync(join(tmpdir(), 'matrix-summary-'));
  const summary = join(dir, 'summary.md');
  try {
    const r = runMixed(summary);
    assert.notEqual(r.status, 0);
    assert.match(r.stdout, /Odoo 18: KHÔNG dựng được/);
    assert.match(r.stdout, /yêu cầu 2 bản, đã chạy 1/);
    assert.match(readFileSync(summary, 'utf8'), /yêu cầu 2 bản, đã chạy 1/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
