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
