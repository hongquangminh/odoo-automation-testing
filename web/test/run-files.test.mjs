// Issue #122: trace Playwright (report/data/*.zip) chứa mật khẩu/cookie Odoo — chỉ admin hệ thống được tải.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const SRC = resolve(import.meta.dirname, '..', '..');
const RUN = '20261001-120000';
const ZIP = `report/data/${'a'.repeat(16)}.zip`;
const PNG = 'report/data/screenshot.png';
const HTML = 'report/index.html';
const TRACE_SECRET = 'FAKE_ODOO_PASSWORD_FOR_TRACE'; // giá trị giả, HOA để công cụ quét bí mật không bắt nhầm

const webPassword = randomBytes(24).toString('hex'), adminPassword = randomBytes(24).toString('hex');
const PORT = 26000 + (process.pid % 1000);
const BASE = `http://127.0.0.1:${PORT}`;
let root, server;

const get = (path, cookie, project = 'default') => fetch(BASE + path, { headers: { cookie, 'x-project': project } });
const login = async (user, password) => {
  const r = await fetch(`${BASE}/api/login`, { method: 'POST', body: JSON.stringify({ user, password }) });
  assert.equal(r.status, 200, `đăng nhập ${user}`);
  return r.headers.get('set-cookie').split(';')[0];
};

before(async () => {
  root = mkdtempSync(join(tmpdir(), 'qc-run-files-'));
  for (const d of ['web', 'scripts', 'src/bdd']) cpSync(join(SRC, d), join(root, d), { recursive: true });
  cpSync(join(SRC, 'package.json'), join(root, 'package.json'));
  symlinkSync(join(SRC, 'node_modules'), join(root, 'node_modules'));

  mkdirSync(join(root, 'features/default'), { recursive: true });
  writeFileSync(join(root, 'features/default/a.feature'), '# language: vi\nTính năng: A\n\n  Kịch bản: B\n    * mở menu "Sales > Orders"\n');
  mkdirSync(join(root, 'runs'), { recursive: true });
  writeFileSync(join(root, 'runs/projects.json'), JSON.stringify({
    projects: [
      { id: 'default', name: 'Default', envs: [], ai: {} },
      { id: 'other', name: 'Other', envs: [], ai: {} },
    ],
    users: { qc: { projects: ['default'] } },
  }));

  // lần chạy cũ còn trace: report/data/*.zip + báo cáo HTML + ảnh chụp
  mkdirSync(join(root, 'runs', RUN, 'report/data'), { recursive: true });
  writeFileSync(join(root, 'runs', RUN, 'meta.json'), JSON.stringify({ id: RUN, projectId: 'default', envId: 'x', envName: 'Dev', startedAt: '2026-10-01T00:00:00.000Z', status: 'failed', files: [], tests: [], stats: { passed: 0, failed: 0 } }));
  writeFileSync(join(root, 'runs', RUN, ZIP), `PK\u0003\u0004 fill("<input>","${TRACE_SECRET}")`);
  writeFileSync(join(root, 'runs', RUN, PNG), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  writeFileSync(join(root, 'runs', RUN, HTML), '<html><body>Báo cáo</body></html>');

  server = spawn(process.execPath, ['web/server.mjs'], {
    cwd: root,
    env: { ...process.env, PORT: String(PORT), WEB_PASSWORD: webPassword, ADMIN_PASSWORD: adminPassword, SECRET_KEY: randomBytes(32).toString('hex') },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await new Promise((ok, fail) => {
    server.stdout.on('data', (d) => { if (String(d).includes('Web QC:')) ok(); });
    server.once('exit', () => fail(new Error('Server exited')));
  });
});

after(async () => {
  if (server && server.exitCode === null) { server.kill(); await new Promise((r) => server.once('exit', r)); }
  if (root) rmSync(root, { recursive: true, force: true });
});

test('#122 QC thường không tải được trace .zip; báo cáo HTML và ảnh chụp vẫn xem được', async () => {
  const cookie = await login('qc', webPassword);

  const zip = await get(`/runs/${RUN}/${ZIP}`, cookie);
  assert.equal(zip.status, 403, 'QC không được tải trace Playwright');
  assert.match(await zip.text(), /Không được phép/);

  assert.equal((await get(`/runs/${RUN}/${HTML}`, cookie)).status, 200);
  assert.equal((await get(`/runs/${RUN}/${PNG}`, cookie)).status, 200);
  // thư mục báo cáo vẫn mở như trước
  assert.equal((await get(`/runs/${RUN}/report/`, cookie)).status, 200);
});

test('#122 QC không lách được bằng chữ hoa/thường của thư mục report/data', async () => {
  const cookie = await login('qc', webPassword);
  // trên filesystem không phân biệt hoa/thường (macOS) các đường dẫn này vẫn trỏ tới trace thật
  for (const p of [`REPORT/DATA/${ZIP.split('/').at(-1)}`, `report/Data/${ZIP.split('/').at(-1)}`, `Report/Data/${ZIP.split('/').at(-1)}`]) {
    const r = await get(`/runs/${RUN}/${p}`, cookie);
    assert.ok([403, 404].includes(r.status), `${p} phải bị chặn (nhận ${r.status})`);
    assert.doesNotMatch(await r.text(), new RegExp(TRACE_SECRET), `${p} không được trả nội dung trace`);
  }
});

test('#122 admin hệ thống vẫn tải được trace .zip để debug', async () => {
  const cookie = await login('admin', adminPassword);
  const zip = await get(`/runs/${RUN}/${ZIP}`, cookie);
  assert.equal(zip.status, 200);
  assert.equal(await zip.text(), `PK\u0003\u0004 fill("<input>","${TRACE_SECRET}")`);
});

test('#122 tài khoản tự quản lý (admin dự án) vẫn không tải được trace .zip', async () => {
  const adminCookie = await login('admin', adminPassword);
  const ownPassword = randomBytes(12).toString('hex');
  const created = await fetch(`${BASE}/api/admin/users`, { method: 'POST', headers: { cookie: adminCookie }, body: JSON.stringify({ user: 'tu-quan-ly', password: ownPassword, own: true }) });
  assert.equal(created.status, 200);

  // dự án riêng của họ (store tự tạo) có 1 lần chạy còn trace; họ là admin dự án nhưng không phải admin hệ thống
  const project = JSON.parse(readFileSync(join(root, 'runs/projects.json'), 'utf8')).projects.find((p) => p.owner === 'tu-quan-ly');
  assert.ok(project, 'phải có dự án riêng');
  const ownRun = '20261002-090000';
  mkdirSync(join(root, 'runs', ownRun, 'report/data'), { recursive: true });
  writeFileSync(join(root, 'runs', ownRun, 'meta.json'), JSON.stringify({ id: ownRun, projectId: project.id, envId: 'x', envName: 'Dev', startedAt: '2026-10-02T00:00:00.000Z', status: 'failed', files: [], tests: [], stats: { passed: 0, failed: 0 } }));
  writeFileSync(join(root, 'runs', ownRun, ZIP), `PK\u0003\u0004 fill("<input>","${TRACE_SECRET}")`);
  writeFileSync(join(root, 'runs', ownRun, HTML), '<html><body>Báo cáo</body></html>');

  const ownCookie = await login('tu-quan-ly', ownPassword);
  assert.equal((await get(`/runs/${ownRun}/${ZIP}`, ownCookie, project.id)).status, 403, 'admin dự án không được tải trace .zip');
  assert.equal((await get(`/runs/${ownRun}/${HTML}`, ownCookie, project.id)).status, 200);
});

test('#122 playwright.config.ts giữ trace tắt để mật khẩu không quay lại báo cáo', () => {
  const src = readFileSync(join(SRC, 'playwright.config.ts'), 'utf8');
  const values = [...src.matchAll(/\btrace\s*:\s*'([^']*)'/g)].map((m) => m[1]);
  assert.ok(values.length, 'phải có cấu hình trace tường minh');
  assert.deepEqual(values.filter((v) => v !== 'off'), [], `trace phải là 'off' ở mọi project: ${values.join(', ')}`);
  assert.equal((src.match(/\btrace\s*:/g) || []).length, values.length, 'không dùng dạng đối tượng { mode } cho trace');
});
