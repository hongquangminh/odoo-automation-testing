// Audit 2026-11-15 (backend): JSON hỏng → 400, AI khi tài khoản chưa có dự án, tải Excel mẫu song song, xoá việc AI khi xoá dự án.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const SRC = resolve(import.meta.dirname, '..', '..');
const adminUser = 'adm-' + randomBytes(4).toString('hex'), adminPassword = randomBytes(24).toString('hex');
let root, server, base;

const post = (path, body, headers = {}) => fetch(base + path, { method: 'POST', headers, body });
const cookieOf = async (user, password) => {
  const r = await post('/api/login', JSON.stringify({ user, password }));
  assert.equal(r.status, 200);
  return r.headers.get('set-cookie').split(';')[0];
};

before(async () => {
  root = mkdtempSync(join(tmpdir(), 'qc-backend-audit2-'));
  for (const d of ['web', 'scripts', 'src/bdd']) cpSync(join(SRC, d), join(root, d), { recursive: true });
  cpSync(join(SRC, 'package.json'), join(root, 'package.json'));
  symlinkSync(join(SRC, 'node_modules'), join(root, 'node_modules'));
  mkdirSync(join(root, 'runs'), { recursive: true });
  writeFileSync(join(root, 'runs/projects.json'), JSON.stringify({ projects: [{ id: 'default', name: 'Default', envs: [], ai: {} }], users: {} }));
  const port = 34000 + process.pid % 10000;
  base = `http://127.0.0.1:${port}`;
  // AI_API_KEY của hệ thống: aiReady(aiOf(null)) đúng nên tài khoản chưa có dự án vẫn qua được kiểm tra AI
  server = spawn(process.execPath, ['web/server.mjs'], { cwd: root, env: { ...process.env, PORT: String(port), WEB_PASSWORD: randomBytes(24).toString('hex'), ADMIN_USER: adminUser, ADMIN_PASSWORD: adminPassword, AI_API_KEY: 'sk-test', AI_PROVIDER: '', AI_BASE_URL: '' } });
  await new Promise((ok, fail) => {
    server.stdout.on('data', (d) => { if (String(d).includes('Web QC:')) ok(); });
    server.once('exit', () => fail(new Error('Server exited')));
  });
});
after(async () => {
  if (server && server.exitCode === null) { server.kill(); await new Promise((r) => server.once('exit', r)); }
  if (root) rmSync(root, { recursive: true, force: true });
});

test('JSON hỏng hoặc không phải object trả 400 (lỗi người gọi), không phải 500', async () => {
  for (const body of ['{not json', 'null', '[]', '"x"']) assert.equal((await post('/api/login', body)).status, 400, body);
  const cookie = await cookieOf(adminUser, adminPassword);
  for (const path of ['/api/admin/users', '/api/admin/projects', '/api/ticket', '/api/chat']) {
    const r = await post(path, 'null', { cookie });
    assert.equal(r.status, 400, path);
    assert.deepEqual((await r.json()).errors, ['Yêu cầu không đọc được']);
  }
  assert.equal((await post('/api/login', JSON.stringify({ user: adminUser, password: adminPassword }))).status, 200); // body hợp lệ vẫn chạy
});

test('AI kiểm tra/sinh kịch bản khi tài khoản chưa được giao dự án: 400 rõ lý do, không phải lỗi máy chủ', async () => {
  const admin = await cookieOf(adminUser, adminPassword);
  const user = 'np-' + randomBytes(3).toString('hex'), password = randomBytes(12).toString('hex');
  assert.equal((await post('/api/admin/users', JSON.stringify({ user, password }), { cookie: admin })).status, 200);
  const cookie = await cookieOf(user, password);
  for (const path of ['/api/generate?name=a.txt', '/api/ai']) {
    const r = await post(path, 'Kiểm tra đăng nhập', { cookie });
    assert.equal(r.status, 400, path);
    assert.match((await r.json()).errors[0], /chưa được giao dự án/);
  }
});

test('tải Excel mẫu cùng lúc: mỗi lượt nhận đủ file, không để lại file tạm', async () => {
  const cookie = await cookieOf(adminUser, adminPassword);
  const got = await Promise.all([1, 2, 3].map(async () => {
    const r = await fetch(base + '/mau.xlsx', { headers: { cookie } });
    const buf = Buffer.from(await r.arrayBuffer());
    return { status: r.status, len: Number(r.headers.get('content-length')), buf };
  }));
  for (const g of got) {
    assert.equal(g.status, 200);
    assert.equal(g.buf.length, g.len);
    assert.equal(g.buf.subarray(0, 2).toString(), 'PK'); // file zip (.xlsx) đầy đủ
  }
  await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual(readdirSync(join(root, 'runs')).filter((f) => f.startsWith('.mau')), []);
});

test('xoá dự án xoá luôn việc AI của dự án: id được dùng lại thì không thấy kết quả cũ', async () => {
  process.env.WEB_PASSWORD ??= 'x';
  process.env.QC_AI_JOBS_DIR = mkdtempSync(join(tmpdir(), 'qc-jobs-purge-'));
  const { startJob, getJob, listJobs, purgeJobs } = await import('../lib/ai-jobs.mjs');
  const done = startJob({ kind: 'review', projectId: 'sales', by: 'an', file: 'a', path: 'features/sales/a.feature', work: async () => ({ summary: 'bí mật cũ' }) });
  await done.done;
  const other = startJob({ kind: 'review', projectId: 'other', by: 'an', file: 'b', work: async () => ({ summary: 'giữ' }) });
  await other.done;
  let release, sawStop = false;
  const running = startJob({ kind: 'generate', projectId: 'sales', by: 'an', file: 'c', work: async ({ stopped }) => { await new Promise((r) => { release = r; }); sawStop = stopped(); return { summary: 'xong muộn' }; } });
  purgeJobs('sales');
  assert.deepEqual(listJobs('sales'), []);
  assert.equal(getJob(done.id, 'sales'), undefined);
  assert.equal(getJob(running.id, 'sales'), undefined);
  release();
  await running.done;
  assert.equal(sawStop, true);
  assert.equal(existsSync(join(process.env.QC_AI_JOBS_DIR, `${running.id}.json`)), false); // việc chạy dở xong sau khi xoá không ghi lại file
  assert.deepEqual(listJobs('other').map((j) => j.id), [other.id]);
});
