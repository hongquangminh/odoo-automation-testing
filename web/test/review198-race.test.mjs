// review #198: race blocker (runner, save, mau, asGherkin, Odoo session)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as cp from 'node:child_process';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.WEB_PASSWORD ??= 'x';
process.env.QC_RUN_CMD ??= 'true';
const root = fileURLToPath(new URL('../..', import.meta.url));
const SRC = resolve(import.meta.dirname, '..', '..');

const { startRun, current, stopRun, __setSpawnForTest } = await import('../lib/runner.mjs');
const project = { id: 'default', name: 'Default' };
const target = { id: 'dev', name: 'Dev', url: 'https://odoo.test', db: 'd', user: 'u', password: 'p' };

test('startRun song song chỉ một lượt', async () => {
  const ids = await Promise.all([0, 1].map(async (i) => {
    await new Promise((r) => setTimeout(r, i * 5));
    return startRun([], undefined, project, target);
  }));
  assert.equal(ids.filter(Boolean).length, 1);
  if (current.id) await new Promise((ok) => { stopRun('test'); const wait = () => (current.id ? setTimeout(wait, 20) : ok()); wait(); });
});

test('startRun spawn đồng bộ: meta.json failed, không để running', async () => {
  const before = new Set(readdirSync(join(root, 'runs')));
  __setSpawnForTest(() => { throw new TypeError('Invalid env'); });
  let created;
  try {
    assert.throws(() => startRun([], undefined, project, target), /Invalid env/);
    assert.equal(current.id, null);
    created = readdirSync(join(root, 'runs')).find((d) => !before.has(d));
    assert.ok(created);
    const meta = JSON.parse(readFileSync(join(root, 'runs', created, 'meta.json'), 'utf8'));
    assert.equal(meta.status, 'failed');
    assert.match(meta.note, /Invalid env/);
  } finally {
    __setSpawnForTest(null);
    await new Promise((r) => setTimeout(r, 30));
    if (created) rmSync(join(root, 'runs', created), { recursive: true, force: true });
  }
});

test('tickSchedules: subprocess độc lập, mock ghi lịch được gọi, chờ child tắt', () => {
  const fxRoot = mkdtempSync(join(tmpdir(), 'qc-198-sched-'));
  try {
    for (const d of ['web', 'scripts', 'src/bdd']) cpSync(join(SRC, d), join(fxRoot, d), { recursive: true });
    cpSync(join(SRC, 'package.json'), join(fxRoot, 'package.json'));
    symlinkSync(join(SRC, 'node_modules'), join(fxRoot, 'node_modules'));
    mkdirSync(join(fxRoot, 'runs'), { recursive: true });
    mkdirSync(join(fxRoot, 'features', 'race'), { recursive: true });
    writeFileSync(join(fxRoot, 'features/race/a.feature'), 'Tính năng: T\n  Kịch bản: A\n    Biết lưu\n');
    writeFileSync(join(fxRoot, 'fixture.mjs'), `import assert from 'node:assert/strict';
const { store } = await import('./web/lib/store.mjs');
const { dueSlot } = await import('./web/lib/schedule.mjs');
const { tickSchedules, current, stopRun } = await import('./web/lib/runner.mjs');
const VN_MS = 7 * 3600_000;
const now = Date.now();
const vt = new Date(now + VN_MS);
const time = \`\${vt.getUTCHours()}:\${String(vt.getUTCMinutes()).padStart(2, '0')}\`;
const sch = { id: 's', name: 'L', enabled: true, time, days: [vt.getUTCDay()], envId: 'e1' };
assert.ok(dueSlot(sch, now));
store.db.projects = [{ id: 'race', name: 'Race', envs: [{ id: 'e1', name: 'E', url: 'u', db: 'd', user: 'u', password: 'p' }], schedules: [sch], ai: {}, tickets: [] }];
let marks = 0;
const orig = store.markSchedule;
store.markSchedule = (...a) => { marks++; return orig(...a); };
let childGone = false;
try {
  tickSchedules();
  const wait = () => new Promise((r) => setTimeout(r, 30));
  (async () => {
    for (let i = 0; i < 80 && current.id; i++) await wait();
    if (current.id) stopRun('test');
    for (let i = 0; i < 80 && current.id; i++) await wait();
    childGone = !current.id;
  })();
  await new Promise((r) => setTimeout(r, 2500));
  assert.ok(marks > 0, 'markSchedule phải được gọi');
  assert.ok(childGone || !current.id);
} finally {
  store.markSchedule = orig;
}
console.log(JSON.stringify({ marks, childGone }));`);
    const out = JSON.parse(execFileSync(process.execPath, ['fixture.mjs'], {
      cwd: fxRoot,
      env: { ...process.env, WEB_PASSWORD: randomBytes(24).toString('hex'), SECRET_KEY: randomBytes(32).toString('hex'), QC_RUN_CMD: 'true' },
      encoding: 'utf8',
      timeout: 20_000,
    }).trim().split('\n').pop());
    assert.ok(out.marks > 0);
  } finally {
    rmSync(fxRoot, { recursive: true, force: true });
  }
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

test('bộ mẫu đồng thời: hai file đích khác nhau', async () => {
  const pid = 'r198tpl';
  const dir = join(root, 'features', pid);
  mkdirSync(dir, { recursive: true });
  const { saveTemplate } = await import('../lib/cases.mjs');
  const conn = { odooUrl: '', odooDb: '', odooUser: '', odooPassword: '' };
  const [a, b] = await Promise.all([
    saveTemplate(root, 'kho/nhap-kho', pid, conn),
    saveTemplate(root, 'kho/nhap-kho', pid, conn),
  ]);
  assert.equal(a.errors.length, 0);
  assert.equal(b.errors.length, 0);
  assert.notEqual(a.path, b.path);
  assert.ok(existsSync(join(root, a.path)));
  assert.ok(existsSync(join(root, b.path)));
  rmSync(dir, { recursive: true, force: true });
});

test('save khi runner bận: 409 trong withSave', async () => {
  if (current.id) await new Promise((ok) => { stopRun('test'); const wait = () => (current.id ? setTimeout(wait, 20) : ok()); wait(); });
  const pid = 'r198busy';
  const dir = join(root, 'features', pid);
  mkdirSync(dir, { recursive: true });
  const { save, SAVE_BUSY } = await import('../lib/cases.mjs');
  const text = 'Tính năng: T\n  Kịch bản: A\n    Biết lưu\n';
  const id = startRun([], undefined, project, target);
  assert.ok(id);
  const r = await save(`features/${pid}/busy.feature`, Buffer.from(text), { odooUrl: '', odooDb: '', odooUser: '', odooPassword: '' });
  assert.deepEqual(r.errors, [SAVE_BUSY]);
  assert.ok(!existsSync(join(root, `features/${pid}/busy.feature`)));
  stopRun('test');
  await new Promise((r) => setTimeout(r, 50));
  rmSync(dir, { recursive: true, force: true });
});

test('lịch xoá sau listCases: không startRun', async () => {
  const { store } = await import('../lib/store.mjs');
  const { dueSlot } = await import('../lib/schedule.mjs');
  const { runSchedule } = await import('../lib/runner.mjs');
  const { __listHook } = await import('../lib/cases.mjs');
  const pid = 'r198sch';
  const dir = join(root, 'features', pid);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'a.feature'), 'Tính năng: T\n  Kịch bản: A\n    Biết lưu\n');
  const snap = store.db.projects;
  const VN_MS = 7 * 3600_000;
  const now = Date.now();
  const vt = new Date(now + VN_MS);
  const time = `${vt.getUTCHours()}:${String(vt.getUTCMinutes()).padStart(2, '0')}`;
  const sch = { id: 's1', name: 'L', enabled: true, time, days: [vt.getUTCDay()], envId: 'e1' };
  const p = { id: pid, name: 'P', envs: [{ id: 'e1', name: 'E', url: 'u', db: 'd', user: 'u', password: 'p' }], schedules: [sch], ai: {}, tickets: [] };
  store.db.projects = [p];
  const due = dueSlot(sch, now);
  assert.ok(due);
  const busyBefore = current.id;
  __listHook(async () => {
    store.db.projects = [{ ...p, schedules: [] }];
    await new Promise((r) => setTimeout(r, 20));
  });
  await runSchedule(p, sch, due.key);
  __listHook(null);
  store.db.projects = snap;
  assert.equal(current.id, busyBefore);
  rmSync(dir, { recursive: true, force: true });
});

test('mau.xlsx lỗi sinh → handler thật ném', async () => {
  const prev = process.env.QC_TEST_MAU_FAIL;
  process.env.QC_TEST_MAU_FAIL = '1';
  const { handle } = await import(`../routes/static.mjs?mauerr-${Date.now()}`);
  const res = { destroyed: false, on() { return res; }, writeHead() { return res; }, end() {} };
  let err;
  try {
    await handle({ req: { method: 'GET' }, res, p: '/mau.xlsx' });
  } catch (e) {
    err = e;
  } finally {
    if (prev == null) delete process.env.QC_TEST_MAU_FAIL;
    else process.env.QC_TEST_MAU_FAIL = prev;
  }
  assert.equal(err?.message, 'sinh lỗi');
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