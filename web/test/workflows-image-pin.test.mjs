// npm run test:web — repo đổi chủ (m4x-solutions → hongquangminh) làm bước ghim image trong deploy đỏ: compose ghi cứng tên cũ, IMAGE lấy từ github.repository
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = new URL('../../', import.meta.url);
const deploy = readFileSync(new URL('.github/workflows/deploy.yml', root), 'utf8');
// hai dòng đầu của bước "Chép docker-compose.yml…": sed ghim + grep kiểm tra (trước các lệnh ssh)
const pin = /\n( +)run: \|\n( +sed [^\n]*\n +grep [^\n]*)\n/.exec(deploy.slice(deploy.indexOf('Chép docker-compose.yml')))[2].replace(/^ +/gm, '');

test('deploy: ghim image theo mã commit dù docker-compose.yml ghi tên repo khác với repo hiện tại', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pin-'));
  try {
    mkdirSync(join(dir, 'tmp'));
    const sha = 'a'.repeat(40);
    for (const image of ['ghcr.io/hongquangminh/odoo-automation-testing', 'ghcr.io/m4x-solutions/odoo-automation-testing', 'ghcr.io/ai-do/ten-khac']) {
      writeFileSync(join(dir, 'docker-compose.yml'), readFileSync(new URL('docker-compose.yml', root)));
      const r = spawnSync('bash', ['-e', '-c', pin], { cwd: dir, encoding: 'utf8', env: { ...process.env, IMAGE: image, GITHUB_SHA: sha, RUNNER_TEMP: join(dir, 'tmp') } });
      assert.equal(r.status, 0, `${image}: ${r.stdout}${r.stderr}`);
      const out = readFileSync(join(dir, 'tmp', 'docker-compose.yml'), 'utf8');
      assert.match(out, new RegExp(`^    image: ${image}:${sha}$`, 'm'), `${image}: compose phải trỏ đúng image vừa build`);
      assert.doesNotMatch(out, /:latest/);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
