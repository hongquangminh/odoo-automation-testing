// issue #198 mục 3–4: không chặn event loop, cache chuyển đổi/mtime, single-flight Odoo, cache parse job
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { finished } from 'node:stream/promises';
import { Writable } from 'node:stream';
import { readFile } from 'node:fs/promises';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ExcelJS from 'exceljs';

process.env.WEB_PASSWORD ??= 'x';
const root = fileURLToPath(new URL('../..', import.meta.url));
const casesSrc = await readFile(new URL('../lib/cases.mjs', import.meta.url), 'utf8');
const staticSrc = await readFile(new URL('../routes/static.mjs', import.meta.url), 'utf8');
const { handle: staticRoute } = await import('../routes/static.mjs');
const { convert, asGherkin, __getSpawnCount, __resetSpawnCount } = await import('../lib/cases.mjs');
const { client, menuPaths } = await import('../lib/odoo-labels.mjs');

async function fetchMau() {
  const req = { method: 'GET' };
  const chunks = [];
  const res = Object.assign(new Writable({ write(c, _, cb) { chunks.push(c); cb(); } }), { headers: {} });
  res.writeHead = (code, h) => { res.statusCode = code; res.headers = h; };
  const on = {};
  res.on = (ev, fn) => { (on[ev] ||= []).push(fn); return res; };
  res.emit = (ev, ...a) => on[ev]?.forEach((fn) => fn(...a));
  await staticRoute({ req, res, p: '/mau.xlsx' });
  await finished(res);
  return { status: res.statusCode, buf: Buffer.concat(chunks) };
}

async function makeXlsx() {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Scenario');
  sheet.addRow(['Bước', 'Hành động', 'Đối tượng', 'Giá trị']);
  sheet.addRow([1, 'Lưu', '', '']);
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

test('mau.xlsx: không execFileSync, tải được trong lúc timer chạy', async () => {
  assert.doesNotMatch(staticSrc, /execFileSync/);
  let ticks = 0;
  let t;
  try {
    t = setInterval(() => { ticks++; }, 10);
    const t0 = Date.now();
    const { status, buf } = await fetchMau();
    const elapsed = Date.now() - t0;
    assert.equal(status, 200);
    assert.ok(ticks >= Math.max(3, Math.floor(elapsed / 15) - 3));
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf);
    assert.ok(wb.worksheets.length > 0);
  } finally { clearInterval(t); }
});

test('cases: convert bất đồng bộ, không còn execFileSync', async () => {
  assert.doesNotMatch(casesSrc, /execFileSync/);
  await convert('testcases/p198/minimal.xlsx', await makeXlsx());
});

test('cases: asGherkin cùng file chỉ spawn một tiến trình; đổi mtime thì chuyển lại', async () => {
  const rel = 'testcases/p198/cache.xlsx';
  const full = join(root, rel);
  mkdirSync(join(root, 'testcases/p198'), { recursive: true });
  writeFileSync(full, await makeXlsx());
  __resetSpawnCount();
  const a = await asGherkin(rel);
  const n1 = __getSpawnCount();
  assert.equal(await asGherkin(rel), a);
  assert.equal(__getSpawnCount(), n1);
  const now = Date.now() / 1000;
  utimesSync(full, now + 60, now + 60);
  await asGherkin(rel);
  assert.equal(__getSpawnCount(), n1 + 1);
  rmSync(full, { force: true });
});

test('odoo-labels cached: single-flight và TTL qua đếm authenticate/load_menus', async () => {
  const s = { odooUrl: 'odoo.test', odooDb: 'db', odooUser: 'u', odooPassword: 'p' };
  const menus = { root: { children: [1] }, 1: { name: 'Sales', children: [], actionID: 0 } };
  let auth = 0, menuCalls = 0;
  globalThis.fetch = async (url) => {
    const path = new URL(url, 'https://odoo.test').pathname;
    if (path === '/web/session/authenticate') { auth++; return { headers: new Headers([['set-cookie', 'session_id=x; Path=/']]), json: async () => ({ result: { uid: 1, user_context: { lang: 'vi_VN' } } }) }; }
    if (path === '/web/webclient/load_menus') { menuCalls++; return { headers: new Headers(), json: async () => menus }; }
    return { headers: new Headers(), json: async () => ({ result: {} }) };
  };
  await Promise.all([...Array(5)].map(() => client(s).lang()));
  assert.equal(auth, 1);
  const t0 = Date.now();
  await menuPaths(s);
  assert.equal(menuCalls, 1);
  const realNow = Date.now;
  Date.now = () => t0 + 11 * 60e3;
  try {
    await menuPaths(s);
    assert.equal(menuCalls, 2);
  } finally { Date.now = realNow; }
});

test('ai-jobs: listJobs/lastReview không parse lại file không đổi', async () => {
  process.env.QC_AI_JOBS_DIR = mkdtempSync(join(tmpdir(), 'qc-jobs-198-'));
  const { startJob, listJobs, lastReview, __getReadCount, __resetReadCount } = await import(`../lib/ai-jobs.mjs?fresh-${Date.now()}`);
  const j = startJob({
    kind: 'review', projectId: 'p198', by: 'u', file: 'a.feature', path: 'features/p198/a.feature',
    work: async () => ({ summary: 'ổn', suggestion: 'x' }),
  });
  await j.done;
  __resetReadCount();
  const l1 = listJobs('p198');
  const r1 = lastReview('p198', 'features/p198/a.feature');
  const reads1 = __getReadCount();
  assert.deepEqual(listJobs('p198'), l1);
  assert.equal(lastReview('p198', 'features/p198/a.feature')?.id, r1?.id);
  assert.equal(__getReadCount(), reads1);
});