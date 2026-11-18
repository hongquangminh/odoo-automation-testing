// review #198: race blocker (runner, save, mau, asGherkin, Odoo session)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as cp from 'node:child_process';
import { finished } from 'node:stream/promises';
import { Writable } from 'node:stream';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.WEB_PASSWORD ??= 'x';
process.env.QC_RUN_CMD ??= 'true';
const root = fileURLToPath(new URL('../..', import.meta.url));

const { startRun, current, stopRun } = await import('../lib/runner.mjs');
const project = { id: 'default', name: 'Default' };
const target = { id: 'dev', name: 'Dev', url: 'https://odoo.test', db: 'd', user: 'u', password: 'p' };

test('startRun song song chỉ một lượt', async () => {
  const ids = await Promise.all([0, 1].map(async (i) => {
    await new Promise((r) => setTimeout(r, i * 5));
    return startRun([], undefined, project, target);
  }));
  assert.equal(ids.filter(Boolean).length, 1);
  if (current.id) stopRun('test');
  await new Promise((r) => setTimeout(r, 50));
});

test('tickSchedules: lỗi async không unhandledRejection', async () => {
  const bad = [];
  const onUR = (e) => bad.push(e);
  process.on('unhandledRejection', onUR);
  const { store } = await import('../lib/store.mjs');
  const { dueSlot } = await import('../lib/schedule.mjs');
  const { tickSchedules } = await import('../lib/runner.mjs');
  const orig = store.markSchedule;
  const snap = store.db.projects;
  const VN_MS = 7 * 3600_000;
  const now = Date.now();
  const vt = new Date(now + VN_MS);
  const time = `${vt.getUTCHours()}:${String(vt.getUTCMinutes()).padStart(2, '0')}`;
  const sch = { id: 's', name: 'L', enabled: true, time, days: [vt.getUTCDay()], envId: 'e1' };
  assert.ok(dueSlot(sch, now));
  store.db.projects = [{ id: 'race', name: 'Race', envs: [{ id: 'e1', name: 'E' }], schedules: [sch], ai: {}, tickets: [] }];
  store.markSchedule = () => { throw new Error('disk full'); };
  tickSchedules();
  await new Promise((r) => setTimeout(r, 50));
  store.markSchedule = orig;
  store.db.projects = snap;
  process.off('unhandledRejection', onUR);
  assert.equal(bad.length, 0);
});

test('save đồng thời: @id trùng chỉ một file được lưu', async () => {
  const pid = 'r198save';
  const dir = join(root, 'features', pid);
  mkdirSync(dir, { recursive: true });
  const text = (n) => `Tính năng: ${n}\n  @id:SAVE198\n  Kịch bản: ${n}\n    Biết lưu\n`;
  const { save } = await import('../lib/cases.mjs');
  const conn = { odooUrl: 'https://o', odooDb: 'd', odooUser: 'u', odooPassword: 'p' };
  const [a, b] = await Promise.all([
    save(`features/${pid}/a.feature`, Buffer.from(text('A')), conn),
    save(`features/${pid}/b.feature`, Buffer.from(text('B')), conn),
  ]);
  const ok = [a, b].filter((r) => !r.errors.length);
  const bad = [a, b].filter((r) => r.errors.length);
  assert.equal(ok.length, 1);
  assert.ok(bad.some((r) => r.errors.some((e) => e.includes('@id:SAVE198'))));
  rmSync(dir, { recursive: true, force: true });
});

test('mau.xlsx lỗi sinh → ném (handler trả JSON 500)', async () => {
  const { readFile } = await import('node:fs/promises');
  const src = await readFile(new URL('../routes/static.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /Không tạo được file mẫu/);
  assert.match(src, /throw e/);
  const { json } = await import('../lib/http.mjs');
  let body = '';
  const res = { end(b) { body = b; }, writeHead() { return res; } };
  try { throw new Error('sinh lỗi'); } catch (e) { json(res, { errors: [e.expose ? e.message : 'Lỗi máy chủ, nhờ admin xem log'] }, 500); }
  assert.deepEqual(JSON.parse(body), { errors: ['Lỗi máy chủ, nhờ admin xem log'] });
});

test('asGherkin đồng thời: một tiến trình', async () => {
  const rel = 'testcases/r198dup/t.xlsx';
  const full = join(root, rel);
  mkdirSync(join(root, 'testcases/r198dup'), { recursive: true });
  const { default: ExcelJS } = await import('exceljs');
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet('Scenario');
  sheet.addRow(['Bước', 'Hành động', 'Đối tượng', 'Giá trị']);
  sheet.addRow([1, 'Lưu', '', '']);
  writeFileSync(full, Buffer.from(await wb.xlsx.writeBuffer()));
  const { asGherkin, __getSpawnCount, __resetSpawnCount } = await import('../lib/cases.mjs');
  __resetSpawnCount();
  await Promise.all([asGherkin(rel), asGherkin(rel)]);
  assert.equal(__getSpawnCount(), 1);
  rmSync(join(root, 'testcases/r198dup'), { recursive: true, force: true });
});

test('Odoo hết phiên đồng thời: một lần đăng nhập lại', async () => {
  const s = { odooUrl: 'odoo.test', odooDb: 'db', odooUser: 'u', odooPassword: 'p' };
  let auth = 0, calls = 0;
  globalThis.fetch = async (url, opts = {}) => {
    const path = new URL(url, 'https://odoo.test').pathname;
    if (path === '/web/session/authenticate') {
      auth++;
      return { headers: new Headers([['set-cookie', `session_id=s${auth}; Path=/`]]), json: async () => ({ result: { uid: 1, user_context: { lang: 'vi_VN' } } }) };
    }
    if (path.includes('/web/dataset/call_kw/')) {
      calls++;
      if (calls <= 2) return { headers: new Headers(), json: async () => ({ error: { code: 100 } }) };
      return { headers: new Headers(), json: async () => ({ result: [] }) };
    }
    const p = opts.body && JSON.parse(opts.body).params;
    return { headers: new Headers(), json: async () => ({ result: p ? [] : {} }) };
  };
  const { client } = await import(`../lib/odoo-labels.mjs?sess-${Date.now()}`);
  const odoo = client(s);
  await Promise.all([odoo.kw('product.product', 'name_search', { name: '', limit: 1 }), odoo.kw('product.product', 'name_search', { name: '', limit: 1 })]);
  assert.equal(auth, 2);
});