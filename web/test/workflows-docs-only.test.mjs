// npm run test:web — #197 mục 3: PR chỉ sửa .md thì bỏ qua test và build thử image; fail-open (lỗi/không chắc thì vẫn chạy test)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const src = readFileSync(new URL('../../.github/workflows/deploy.yml', import.meta.url), 'utf8');
const job = (name) => { const a = src.indexOf(`\n  ${name}:\n`); const rest = src.slice(a + 1); const m = /\n  [a-z-]+:\n/.exec(rest.slice(name.length + 3)); return m ? rest.slice(0, name.length + 3 + m.index) : rest; };

test('job changes chỉ chạy trên PR, và test/build-pr bị bỏ qua khi docs_only nhưng vẫn chạy nếu changes lỗi', () => {
  const changes = job('changes');
  // Job bị bỏ qua làm MỌI job phía sau nó (kể cả gián tiếp: test → build → deploy) bị bỏ qua nếu dùng điều kiện mặc định success().
  // changes không được có `if:`, nếu không push vào main sẽ không build/deploy (sự cố sau #254).
  assert.doesNotMatch(changes.split('\n    steps:')[0], /\n    if:/, 'changes phải chạy trên mọi sự kiện, nếu không build/deploy trên push bị bỏ qua');
  assert.match(changes, /docs_only: \$\{\{ steps\.diff\.outputs\.docs_only \}\}/);
  for (const name of ['test', 'build-pr']) {
    const j = job(name);
    assert.match(j, /needs: changes/, `${name} thiếu needs: changes`);
    // always(): changes bị bỏ qua (push/chạy tay) hoặc lỗi thì output rỗng ≠ 'true' nên test vẫn chạy: fail-open
    assert.match(j, /if: always\(\) && .*needs\.changes\.outputs\.docs_only != 'true'/, `${name} thiếu điều kiện docs_only`);
  }
  assert.match(job('build'), /needs: test/);
});

const run = (files, { fail = false, pr = '7' } = {}) => {
  const dir = mkdtempSync(join(tmpdir(), 'docs-only-'));
  try {
    writeFileSync(join(dir, 'gh'), `#!/bin/sh\n[ -n "$FAKE_FAIL" ] && exit 1\nprintf '%s\\n' "$FAKE_FILES"\n`); chmodSync(join(dir, 'gh'), 0o755);
    const out = join(dir, 'out'); writeFileSync(out, '');
    const body = job('changes').match(/id: diff\n[\s\S]*?run: \|\n([\s\S]*?)(?=\n {6}- |\n {2}[a-z-]+:\n|$)/)[1].split('\n').map((l) => l.slice(10)).join('\n');
    const r = spawnSync('bash', [], { input: body, encoding: 'utf8', env: { PATH: `${dir}:${process.env.PATH}`, GITHUB_REPOSITORY: 'o/r', GITHUB_OUTPUT: out, GH_TOKEN: 't', PR: pr, FAKE_FILES: files.join('\n'), FAKE_FAIL: fail ? '1' : '' } });
    return { status: r.status, out: readFileSync(out, 'utf8').trim(), stderr: r.stderr };
  } finally { rmSync(dir, { recursive: true, force: true }); }
};

test('docs_only=true chỉ khi mọi file đổi đều là .md', () => {
  assert.equal(run(['README.md', 'docs/qc/HUONG-DAN-QC.md']).out, 'docs_only=true');
  assert.equal(run(['README.md', 'web/lib/runner.mjs']).out, 'docs_only=false');
  assert.equal(run(['docs/qc/huong-dan/index.html']).out, 'docs_only=false', 'trang hướng dẫn là html được server phục vụ, không phải tài liệu thuần');
  assert.equal(run(['templates/kho/nhap-kho.feature']).out, 'docs_only=false');
});

test('fail-open: không có danh sách file hoặc gọi API lỗi thì docs_only=false và job không đỏ', () => {
  const empty = run(['']);
  assert.equal(empty.out, 'docs_only=false');
  const bad = run(['README.md'], { fail: true });
  assert.equal(bad.status, 0, bad.stderr);
  assert.equal(bad.out, 'docs_only=false');
});

test('script job changes đúng cú pháp bash', () => {
  const body = job('changes').match(/id: diff\n[\s\S]*?run: \|\n([\s\S]*?)(?=\n {6}- |\n {2}[a-z-]+:\n|$)/)[1].split('\n').map((l) => l.slice(10)).join('\n');
  assert.equal(spawnSync('bash', ['-n'], { input: body }).status, 0);
});

test('không phải PR (push, chạy tay): docs_only=false, không gọi API, job vẫn thành công để không chặn build/deploy', () => {
  const r = run(['README.md'], { pr: '' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.out, 'docs_only=false');
});

test('chuỗi test → build → deploy không phụ thuộc job nào có thể bị bỏ qua trên push', () => {
  assert.doesNotMatch(job('build').split('\n    steps:')[0], /needs: \[?[^\n]*changes/);
  assert.match(job('build'), /needs: test/);
  assert.match(job('deploy'), /needs: \[build, fresh\]/);
  assert.match(job('fresh'), /needs: build/);
});
