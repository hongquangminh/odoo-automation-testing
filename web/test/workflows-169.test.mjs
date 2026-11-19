// npm run test:web — #169: dedupe PR-Agent theo marker (lệnh + head SHA + model), kiểm tĩnh vì không chạy được Actions ở đây
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const src = readFileSync(new URL('../../.github/workflows/pr-agent.yml', import.meta.url), 'utf8');
const steps = src.slice(src.indexOf('\n    steps:')).split(/\n      - /).slice(1).map((chunk) => {
  const run = chunk.match(/\n( +)run: \|\n([\s\S]*?)(?=\n {8}\S|\n {6}- |$)/);
  const indent = run ? run[1].length + 2 : 0;
  return { name: /name: (.*)/.exec(chunk.split('\n')[0])?.[1] ?? '', text: chunk, script: run ? run[2].split('\n').map((l) => l.slice(indent)).join('\n') : '' };
});
const by = (re) => steps.find((s) => re.test(s.name));

test('dedupe theo marker lệnh+SHA+model, không còn so thời gian comment với commit', () => {
  const d = by(/Skip a repeated/);
  assert.ok(d, 'thiếu bước dedupe');
  assert.doesNotMatch(d.script, /updated_at|committer\.date/);
  assert.match(d.script, /pr-agent:done cmd=\$name sha=\$sha rev=\$MODEL/);
  assert.match(d.script, /select\(\.user\.login == \\"github-actions\[bot\]\\"/, 'chỉ tin marker do chính workflow ghi');
  assert.match(d.script, /marker=/);
  assert.match(d.text, /MODEL: \$\{\{ vars\.PR_AGENT_MODEL/);
});

test('marker chỉ ghi sau khi PR-Agent chạy thành công, và chỉ cho lệnh trần', () => {
  const order = steps.map((s) => s.name);
  const agent = order.findIndex((n) => /^PR-Agent$/.test(n)), mark = order.findIndex((n) => /Ghi marker/.test(n)), fail = order.findIndex((n) => /failed/.test(n));
  assert.ok(agent >= 0 && mark > agent && fail > mark, `thứ tự sai: ${order.join(' | ')}`);
  const m = steps[mark];
  assert.match(m.text, /if: success\(\) && steps\.dedupe\.outputs\.marker != ''/);
  assert.match(m.script, /\$MARKER/);
});

test('script các bước PR-Agent đúng cú pháp bash', () => {
  for (const s of steps.filter((x) => x.script)) {
    const r = spawnSync('bash', ['-n'], { input: s.script, encoding: 'utf8' });
    assert.equal(r.status, 0, `${s.name}: ${r.stderr}`);
  }
});

// Chạy chính script dedupe với `gh` giả: lệnh trần ra marker đúng, trúng marker thì skip, lệnh có tham số không dedupe
import { chmodSync, mkdtempSync, readFileSync as read, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const GH = `#!/bin/sh
echo "$@" >> "$FAKE_LOG"
case "$*" in
  *pulls/*) echo "abc1234def" ;;
  *"-X POST"*) ;;
  *--paginate*) [ -n "$FAKE_HIT" ] && echo "https://github.com/x/y/issues/1#issuecomment-9" ;;
esac
`;
const runDedupe = (body, hit = '') => {
  const dir = mkdtempSync(join(tmpdir(), 'dedupe-'));
  try {
    writeFileSync(join(dir, 'gh'), GH); chmodSync(join(dir, 'gh'), 0o755);
    const out = join(dir, 'out'), log = join(dir, 'log'); writeFileSync(out, ''); writeFileSync(log, '');
    const r = spawnSync('bash', ['-e'], { input: by(/Skip a repeated/).script, encoding: 'utf8', env: { PATH: `${dir}:${process.env.PATH}`, GITHUB_REPOSITORY: 'o/r', GITHUB_OUTPUT: out, GH_TOKEN: 't', PR: '7', BODY: body, MODEL: 'm/x-1', FAKE_LOG: log, FAKE_HIT: hit } });
    return { status: r.status, out: read(out, 'utf8'), log: read(log, 'utf8') };
  } finally { rmSync(dir, { recursive: true, force: true }); }
};

test('lệnh /review trần: ghi marker theo lệnh+SHA+model, chưa có marker thì chạy tiếp', () => {
  const r = runDedupe('/review\r\n');
  assert.equal(r.status, 0);
  assert.match(r.out, /marker=<!-- pr-agent:done cmd=review sha=abc1234def rev=m\/x-1 -->/);
  assert.doesNotMatch(r.out, /skip=true/);
  assert.ok(r.log.includes('sha=abc1234def'), 'tìm marker đúng SHA');
  assert.doesNotMatch(r.log, /-X POST/);
});

test('đã có marker của commit này: skip và báo bằng một comment', () => {
  const r = runDedupe('/improve', '1');
  assert.match(r.out, /skip=true/);
  assert.match(r.log, /-X POST/);
  assert.match(r.log, /cmd=improve sha=abc1234def/);
});

test('lệnh có tham số hoặc lệnh khác không dedupe và không ghi marker', () => {
  for (const body of ['/review --pr_reviewer.extra_instructions="x"', '/describe', '/ask "gì đó"', '/improve  extra']) {
    const r = runDedupe(body, '1');
    assert.equal(r.status, 0);
    assert.equal(r.out, '', body);
    assert.equal(r.log, '', body);
  }
});

// Chống hai lệnh trần gõ sát nhau cùng chạy: nhóm concurrency theo PR + lệnh trần (GitHub huỷ lượt chờ cũ hơn trong nhóm, đúng ý với lệnh trùng).
// Lệnh có tham số và lệnh khác giữ nhóm riêng theo comment.id nên không bao giờ bị huỷ nhầm.
test('concurrency: lệnh trần cùng PR chung nhóm, lệnh khác mỗi comment một nhóm, không huỷ lượt đang chạy', () => {
  const g = /concurrency:\n(?:[^\n]*\n)*?  group: (.*)\n  cancel-in-progress: (\w+)/.exec(src);
  assert.ok(g, 'thiếu khối concurrency');
  assert.equal(g[2], 'false', 'không huỷ lượt đang chạy');
  const expr = g[1];
  assert.match(expr, /github\.event\.issue\.number/);
  assert.match(expr, /github\.event\.comment\.body == '\/review'/);
  assert.match(expr, /github\.event\.comment\.body == '\/improve'/);
  assert.match(expr, /\|\| github\.event\.comment\.id/);
  // mô phỏng biểu thức: a && b || c, với b là chuỗi lệnh (luôn truthy) nên trả b khi trần, c khi không
  const group = (body, id, n = 7) => ((body === '/review' || body === '/improve') && body || id) && `pr-agent-${n}-${(body === '/review' || body === '/improve') ? body : id}`;
  assert.equal(group('/review', 1), group('/review', 2), 'hai /review trần cùng nhóm');
  assert.notEqual(group('/review', 1), group('/improve', 2), 'khác lệnh khác nhóm');
  assert.notEqual(group('/review --x=1', 3), group('/review --x=1', 4), 'lệnh có tham số mỗi comment một nhóm');
  assert.notEqual(group('/review', 1, 7), group('/review', 1, 8), 'khác PR khác nhóm');
});
