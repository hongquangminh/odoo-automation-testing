// npm run test:web — #180: kiểm tĩnh workflow deploy (không chạy được Actions ở đây)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const wf = (f) => readFileSync(new URL(`../../.github/workflows/${f}`, import.meta.url), 'utf8');

// #180: rollback sau deploy lỗi. Tách bước theo tên (không có thư viện YAML), kiểm thứ tự/điều kiện và cú pháp shell của từng script
const steps = (src) => {
  const deploy = src.slice(src.indexOf('\n  deploy:'));
  return deploy.split(/\n      - /).slice(1).map((chunk) => {
    const lines = chunk.split('\n');
    const run = chunk.match(/\n( +)run: \|\n([\s\S]*?)(?=\n {8}\S|\n {6}- |$)/);
    const indent = run ? run[1].length + 2 : 0;
    return { name: /name: (.*)/.exec(lines[0] ?? '')?.[1] ?? lines[0], text: chunk, script: run ? run[2].split('\n').map((l) => l.slice(indent)).join('\n') : '' };
  });
};

test('deploy: giữ compose trước, chỉ xoá image cũ SAU khi /login ổn, và có bước quay về khi kiểm tra đỏ', () => {
  const s = steps(wf('deploy.yml'));
  const at = (re) => s.findIndex((x) => re.test(x.name));
  const copy = at(/Chép docker-compose/), pull = at(/Kéo image mới/), health = at(/Kiểm tra trang web/), back = at(/Quay về/), clean = at(/Dọn image cũ/);
  for (const [n, i] of Object.entries({ copy, pull, health, back, clean })) assert.ok(i >= 0, `thiếu bước ${n}`);
  assert.ok(copy < pull && pull < health && health < back && back < clean, 'thứ tự: chép, kéo, kiểm tra, quay về, dọn');
  assert.match(s[copy].script, /cp -f docker-compose\.yml docker-compose\.prev\.yml[\s\S]*scp /, 'lưu compose trước TRƯỚC khi ghi đè');
  assert.doesNotMatch(s[pull].script, /docker rmi|image prune/, 'chưa xoá image cũ lúc kéo: còn image để quay về');
  assert.match(s[health].text, /id: health/);
  assert.match(s[back].text, /if: failure\(\) && steps\.health\.outcome == 'failure'/);
  assert.match(s[back].script, /docker-compose\.prev\.yml/);
  assert.match(s[back].script, /up -d --no-build/);
  assert.match(s[back].script, /exit 1\s*$/, 'sau khi quay về job vẫn đỏ');
  assert.match(s[clean].text, /if: success\(\)/);
  assert.match(s[clean].script, /docker rmi/);
});

test('deploy: script các bước deploy đúng cú pháp bash', async () => {
  const { spawnSync } = await import('node:child_process');
  for (const x of steps(wf('deploy.yml')).filter((y) => y.script)) {
    const r = spawnSync('bash', ['-n'], { input: x.script, encoding: 'utf8' });
    assert.equal(r.status, 0, `${x.name}: ${r.stderr}`);
  }
});

test('deploy: kiểm tra đăng nhập sau deploy là tuỳ chọn (cần secret), mật khẩu đi qua stdin, lỗi thì thử lại rồi đỏ', () => {
  const health = steps(wf('deploy.yml')).find((x) => /Kiểm tra trang web/.test(x.name));
  assert.match(health.text, /SMOKE_USER: \$\{\{ secrets\.SMOKE_USER \}\}/);
  assert.match(health.text, /SMOKE_PASSWORD: \$\{\{ secrets\.SMOKE_PASSWORD \}\}/);
  assert.match(health.script, /\[ -n "\$\{SMOKE_USER:-\}" \] && \[ -n "\$\{SMOKE_PASSWORD:-\}" \]/, 'chỉ chạy khi có đủ secret');
  assert.match(health.script, /jq -nc --arg u "\$SMOKE_USER" --arg p "\$SMOKE_PASSWORD"/, 'dựng JSON bằng jq để mật khẩu có ký tự đặc biệt vẫn đúng');
  assert.match(health.script, /\| ssh vps .*-d @-/s, 'mật khẩu qua stdin, không nằm trên dòng lệnh của VPS');
  assert.doesNotMatch(health.script, /ssh vps "[^"\n]*\$SMOKE_/, 'không nối secret vào chuỗi lệnh ssh');
  assert.match(health.script, /api\/login/);
  assert.match(health.script, /api\/state/);
  assert.match(health.script, /exit 1\s*$/, 'hết lần thử vẫn đỏ (và kích hoạt bước quay về)');
});

test('deploy: tách mô phỏng nhánh kiểm tra — có secret thì cần cả đăng nhập lẫn /api/state; không secret thì chỉ cần /login 200', async () => {
  const { spawnSync } = await import('node:child_process');
  const { chmodSync, mkdtempSync, rmSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const health = steps(wf('deploy.yml')).find((x) => /Kiểm tra trang web/.test(x.name));
  const run = (env, loginCode = '200', stateOk = true) => {
    const dir = mkdtempSync(join(tmpdir(), 'smoke-'));
    try {
      // ssh giả chạy lệnh cục bộ bằng curl giả: /login → mã, /api/login và /api/state → thành công hoặc lỗi
      writeFileSync(join(dir, 'ssh'), `#!/bin/sh\ncase "$2" in\n  *"docker compose port"*) echo 127.0.0.1:8080 ;;\n  *"/api/login"*) [ -n "$FAKE_STATE_OK" ] && exit 0 || exit 22 ;;\n  *"%{http_code}"*) printf '%s' "$FAKE_LOGIN_CODE" ;;\nesac\n`);
      writeFileSync(join(dir, 'sleep'), '#!/bin/sh\nexit 0\n'); writeFileSync(join(dir, 'seq'), '#!/bin/sh\nprintf "1\\n2\\n"\n');
      for (const f of ['ssh', 'sleep', 'seq']) chmodSync(join(dir, f), 0o755);
      const r = spawnSync('bash', [], { input: health.script, encoding: 'utf8', env: { PATH: `${dir}:${process.env.PATH}`, DEPLOY_PATH: 'qc-web', FAKE_LOGIN_CODE: loginCode, FAKE_STATE_OK: stateOk ? '1' : '', ...env } });
      return r.status;
    } finally { rmSync(dir, { recursive: true, force: true }); }
  };
  assert.equal(run({}), 0, 'không secret: /login 200 là đủ');
  assert.equal(run({ SMOKE_USER: 'u', SMOKE_PASSWORD: 'p' }), 0, 'có secret và đăng nhập ổn');
  assert.equal(run({ SMOKE_USER: 'u', SMOKE_PASSWORD: 'p' }, '200', false), 1, 'trang sống nhưng đăng nhập lỗi thì đỏ');
  assert.equal(run({}, '502'), 1, '/login không 200 thì đỏ');
  assert.equal(run({ SMOKE_USER: 'u' }), 0, 'thiếu một nửa secret thì bỏ qua kiểm tra đăng nhập');
});
