// issue #198 mục 3–4: không chặn event loop, cache chuyển đổi/mtime, single-flight Odoo, cache parse job
import { test } from 'node:test';
import assert from 'node:assert/strict';
import cp from 'node:child_process';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { promisify } from 'node:util';
import { finished } from 'node:stream/promises';
import { Writable } from 'node:stream';
import { setImmediate as turn } from 'node:timers/promises';
import { readFile } from 'node:fs/promises';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ExcelJS from 'exceljs';

process.env.WEB_PASSWORD ??= 'x';

let convCalls = 0;
const convGh = 'Tính năng: P198\n  Kịch bản: A\n    Biết lưu\n';
const origExecFile = cp.execFile;
const execFileAsync = promisify(origExecFile);
const hooked = Object.assign(() => { throw new Error('unexpected raw execFile'); }, origExecFile);
Object.defineProperty(hooked, promisify.custom, {
  configurable: true,
  writable: true,
  value: (bin, args, opts) => {
    const script = Array.isArray(args) ? args[0] : '';
    if (String(script).includes('excel-to-feature.mjs')) {
      convCalls++;
      return Promise.resolve({ stdout: convGh });
    }
    return execFileAsync(bin, args, opts);
  },
});
cp.execFile = hooked;
syncBuiltinESMExports();

const root = fileURLToPath(new URL('../..', import.meta.url));
const casesSrc = await readFile(new URL('../lib/cases.mjs', import.meta.url), 'utf8');
const staticSrc = await readFile(new URL('../routes/static.mjs', import.meta.url), 'utf8');
const { handle: staticRoute } = await import('../routes/static.mjs');
const { convert, asGherkin } = await import('../lib/cases.mjs');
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

test('mau.xlsx: không execFileSync, tải được mà không chặn event loop', async () => {
  assert.doesNotMatch(staticSrc, /execFileSync/);
  let settled = false;
  const p = fetchMau().finally(() => { settled = true; });
  await turn();
  assert.equal(settled, false, 'event loop chạy được trong lúc tải mau.xlsx');
  const { status, buf } = await p;
  assert.equal(status, 200);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf);
  assert.ok(wb.worksheets.length > 0);
});

test('cases: convert bất đồng bộ, không còn execFileSync', async () => {
  assert.doesNotMatch(casesSrc, /execFileSync/);
  const r = await convert('testcases/p198/minimal.xlsx', await makeXlsx());
  assert.equal(r.errors.length, 0);
});

test('cases: asGherkin cùng file chỉ spawn một tiến trình; đổi mtime thì chuyển lại', async () => {
  const rel = 'testcases/p198/cache.xlsx';
  const full = join(root, rel);
  mkdirSync(join(root, 'testcases/p198'), { recursive: true });
  writeFileSync(full, await makeXlsx());
  const before = convCalls;
  const a = await asGherkin(rel);
  assert.equal(convCalls - before, 1);
  assert.equal(await asGherkin(rel), a);
  assert.equal(convCalls - before, 1);
  const now = Date.now() / 1000;
  utimesSync(full, now + 60, now + 60);
  assert.equal(await asGherkin(rel), a);
  assert.equal(convCalls - before, 2);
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
  const dir = mkdtempSync(join(tmpdir(), 'qc-jobs-198-'));
  process.env.QC_AI_JOBS_DIR = dir;
  let jobReads = 0;
  const origReadFileSync = fs.readFileSync;
  fs.readFileSync = (...args) => {
    if (String(args[0]).startsWith(dir) && String(args[0]).endsWith('.json')) jobReads++;
    return origReadFileSync.apply(fs, args);
  };
  syncBuiltinESMExports();
  try {
    const { startJob, listJobs, lastReview } = await import(`../lib/ai-jobs.mjs?fresh-${Date.now()}`);
    const j = startJob({
      kind: 'review', projectId: 'p198', by: 'u', file: 'a.feature', path: 'features/p198/a.feature',
      work: async () => ({ summary: 'ổn', suggestion: 'x' }),
    });
    await j.done;
    jobReads = 0;
    const l1 = listJobs('p198');
    const r1 = lastReview('p198', 'features/p198/a.feature');
    const reads1 = jobReads;
    assert.ok(reads1 > 0, 'lần đọc đầu phải đọc đĩa');
    assert.deepEqual(listJobs('p198'), l1);
    assert.equal(lastReview('p198', 'features/p198/a.feature')?.id, r1?.id);
    assert.equal(jobReads, reads1, 'cache đĩa: không đọc lại file job');
  } finally {
    fs.readFileSync = origReadFileSync;
    syncBuiltinESMExports();
    rmSync(dir, { recursive: true, force: true });
  }
});