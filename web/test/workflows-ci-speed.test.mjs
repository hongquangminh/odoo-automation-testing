// npm run test:web — tối ưu CI/CD: merge sau không kẹt sau deploy chờ duyệt, test chạy trong image Playwright, Playwright song song,
// deploy cũ không ghi đè bản mới. Kiểm tĩnh workflow vì không chạy được Actions ở đây.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const src = read('.github/workflows/deploy.yml');
const job = (name) => { const a = src.indexOf(`\n  ${name}:\n`); assert.ok(a >= 0, `thiếu job ${name}`); const rest = src.slice(a + 1); const m = /\n  [a-z-]+:\n/.exec(rest.slice(name.length + 3)); return m ? rest.slice(0, name.length + 3 + m.index) : rest; };
const steps = (name) => job(name).split(/\n      - /).slice(1).map((chunk) => {
  const run = chunk.match(/\n( +)run: \|\n([\s\S]*?)(?=\n {8}\S|\n {6}- |$)/);
  const indent = run ? run[1].length + 2 : 0;
  return { name: /name: (.*)/.exec(chunk.split('\n')[0])?.[1] ?? chunk.split('\n')[0], text: chunk, script: run ? run[2].split('\n').map((l) => l.slice(indent)).join('\n') : '' };
});

test('concurrency: PR theo nhánh (huỷ lần cũ), push/chạy tay mỗi lần một nhóm để merge sau không chờ deploy trước được duyệt', () => {
  const m = /\nconcurrency:\n(?:\s*#[^\n]*\n)*\s+group: (.*)\n\s+cancel-in-progress: (.*)\n/.exec(src);
  assert.ok(m, 'thiếu concurrency cấp workflow');
  assert.match(m[1], /github\.event_name == 'pull_request' && github\.ref \|\| github\.run_id/);
  assert.match(m[2], /github\.event_name == 'pull_request'/);
  assert.match(job('deploy'), /concurrency:[\s\S]*?group: deploy-production[\s\S]*?cancel-in-progress: false/, 'mỗi lúc chỉ một deploy');
});

test('job test chạy trong đúng image Playwright của Dockerfile, khớp phiên bản trong lockfile, không cài Chromium', () => {
  const t = job('test');
  const img = /container:\n\s+image: (mcr\.microsoft\.com\/playwright:v([\d.]+)-noble)/.exec(t);
  assert.ok(img, 'job test phải chạy trong container Playwright');
  const from = /^FROM (\S+)/m.exec(read('Dockerfile'))[1];
  assert.equal(img[1], from, 'image CI phải trùng FROM của Dockerfile');
  const lock = JSON.parse(read('package-lock.json')).packages['node_modules/@playwright/test'].version;
  assert.equal(img[2], lock, 'image phải cùng phiên bản @playwright/test trong package-lock.json');
  assert.doesNotMatch(t, /playwright install/, 'image đã có Chromium và gói OS');
  assert.doesNotMatch(t, /setup-node/, 'dùng Node của image (giống production)');
  assert.match(t, /--ipc=host/);
});

test('job test: regression DOM chạy song song, đủ 3 file, và lưu báo cáo khi đỏ', () => {
  const s = steps('test');
  const pw = s.find((x) => /npx playwright test/.test(x.text));
  assert.ok(pw);
  for (const f of ['tests/form-view.spec.ts', 'tests/bdd-assertions.spec.ts', 'tests/odoo-selection.spec.ts']) assert.ok(pw.text.includes(f), f);
  assert.match(pw.text, /--workers=4 --fully-parallel/);
  assert.match(pw.text, /ODOO_URL: http:\/\/odoo\.invalid/, 'không gọi Odoo thật');
  assert.doesNotMatch(pw.text, /--trace on/);
  const up = s.find((x) => /upload-artifact/.test(x.text));
  assert.ok(up, 'thiếu bước lưu báo cáo');
  assert.match(up.text, /if: failure\(\)/);
  const paths = /path: \|\n([\s\S]*?)\n\s+retention/.exec(up.text)[1].trim().split(/\s+/);
  assert.deepEqual(paths, ['playwright-report/', 'test-results/'], 'chỉ báo cáo test, không đưa bí mật/dữ liệu vào artifact');
  assert.ok(s.indexOf(up) > s.indexOf(pw));
});

test('deploy: mọi bước đụng VPS đều bị bỏ qua khi main đã có commit mới hơn; bước quay về giữ điều kiện cũ', () => {
  const s = steps('deploy');
  assert.match(s[0].name, /Bỏ qua nếu main đã có commit mới hơn/, 'kiểm tra phải chạy đầu tiên');
  assert.match(s[0].text, /id: fresh/);
  assert.match(s[0].text, /if: github\.run_attempt == 1/, 're-run để quay về bản cũ không bị chặn');
  for (const x of s.slice(1)) {
    if (/Quay về/.test(x.name)) { assert.match(x.text, /if: failure\(\) && steps\.health\.outcome == 'failure'/); continue; }
    assert.match(x.text, /if: [^\n]*steps\.fresh\.outputs\.stale != 'true'/, `bước "${x.name}" thiếu điều kiện stale`);
  }
});

// #541/#542: GitHub chỉ giữ một job chờ mỗi nhóm concurrency, job đến sau thay chỗ job đang chờ. Kiểm "đã cũ" chỉ trong job deploy thì deploy
// của commit cũ vào hàng sau, đẩy deploy của commit mới ra rồi tự bỏ qua: không bản nào lên VPS. Phải kiểm ở job riêng, trước khi vào hàng.
test('deploy: commit cũ bị loại ở job fresh, trước khi vào hàng deploy-production', () => {
  const f = job('fresh');
  assert.match(f, /needs: build/);
  assert.doesNotMatch(f, /\n    concurrency:/, 'job fresh không được vào hàng deploy');
  assert.doesNotMatch(f, /\n    environment:/, 'job fresh không chờ duyệt');
  assert.match(f, /stale: \$\{\{ steps\.check\.outputs\.stale \}\}/);
  assert.match(f, /if: github\.run_attempt == 1/, 're-run để quay về bản cũ không bị chặn');
  const head = job('deploy').split('\n    steps:')[0];
  assert.match(head, /needs: \[build, fresh\]/);
  assert.match(head, /\n    if: needs\.fresh\.outputs\.stale != 'true'/, 'deploy của commit cũ phải bị bỏ qua ở cấp job');
  assert.equal(steps('fresh')[0].script.trim(), steps('deploy')[0].script.trim(), 'hai chỗ kiểm phải cùng một logic');
});

const fresh = (head, { fail = false } = {}) => {
  const dir = mkdtempSync(join(tmpdir(), 'fresh-'));
  try {
    writeFileSync(join(dir, 'gh'), `#!/bin/sh\n[ -n "$FAKE_FAIL" ] && exit 1\nprintf '%s\\n' "$FAKE_HEAD"\n`); chmodSync(join(dir, 'gh'), 0o755);
    const out = join(dir, 'out'); writeFileSync(out, '');
    const r = spawnSync('bash', ['-e'], { input: steps('deploy')[0].script, encoding: 'utf8', env: { PATH: `${dir}:${process.env.PATH}`, GITHUB_REPOSITORY: 'o/r', GITHUB_OUTPUT: out, GITHUB_SHA: 'aaaaaaa111', GH_TOKEN: 't', FAKE_HEAD: head, FAKE_FAIL: fail ? '1' : '' } });
    return { status: r.status, out: readFileSync(out, 'utf8').trim(), stdout: r.stdout };
  } finally { rmSync(dir, { recursive: true, force: true }); }
};

test('deploy: commit đang là đầu main thì deploy; main đã đi tiếp thì bỏ qua; gọi API lỗi thì vẫn deploy (fail-open)', () => {
  assert.deepEqual([fresh('aaaaaaa111').status, fresh('aaaaaaa111').out], [0, '']);
  const stale = fresh('bbbbbbb222');
  assert.equal(stale.status, 0, 'bỏ qua không làm đỏ job');
  assert.equal(stale.out, 'stale=true');
  assert.match(stale.stdout, /::notice::/);
  assert.deepEqual([fresh('', { fail: true }).status, fresh('', { fail: true }).out], [0, '']);
});

test('dependabot không tự nâng Playwright (phải nâng cùng Dockerfile và container CI)', () => {
  const d = read('.github/dependabot.yml');
  for (const eco of ['github-actions', 'npm']) assert.match(d, new RegExp(`package-ecosystem: ${eco}`));
  assert.match(d, /dependency-name: '@playwright\/test'/);
});

// Repo public + ruleset bắt buộc check test/build-pr: job bị bỏ qua tính là đạt, nên PR từ fork phải chạy thật, không thì merge được khi chưa test.
// An toàn vì sự kiện là pull_request (không phải pull_request_target): token chỉ đọc, không có secrets, runner GitHub (không còn runner tự host).
test('PR từ fork vẫn chạy test và build-pr (check bắt buộc không được đạt nhờ bị bỏ qua)', () => {
  assert.doesNotMatch(src, /\n  pull_request_target:/, 'không dùng pull_request_target (lộ secrets cho code fork)');
  for (const name of ['test', 'build-pr']) {
    const cond = /\n    if: (.*)/.exec(job(name))[1];
    assert.doesNotMatch(cond, /head\.repo\.full_name/, `job ${name} không được bỏ qua PR từ fork`);
    assert.doesNotMatch(job(name), /secrets\./, `job ${name} chạy cả code fork nên không được đọc secrets`);
    assert.doesNotMatch(job(name), /runs-on: (?!ubuntu-latest)/, `job ${name} chạy code fork trên runner GitHub`);
  }
});
