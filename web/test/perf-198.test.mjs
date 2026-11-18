// issue #198 mục 3–4: không chặn event loop, cache chuyển đổi/mtime, single-flight Odoo, cache parse job
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ExcelJS from 'exceljs';

process.env.WEB_PASSWORD ??= 'x';
const root = fileURLToPath(new URL('../..', import.meta.url));
const casesSrc = await readFile(new URL('../lib/cases.mjs', import.meta.url), 'utf8');
const { convert, asGherkin, __getSpawnCount, __resetSpawnCount } = await import('../lib/cases.mjs');
const { cachedTestable } = await import('../lib/odoo-labels.mjs');

async function makeXlsx(bufOnly = false) {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Scenario');
  sheet.addRow(['Bước', 'Hành động', 'Đối tượng', 'Giá trị']);
  sheet.addRow([1, 'Lưu', '', '']);
  const buf = Buffer.from(await workbook.xlsx.writeBuffer());
  if (bufOnly) return { buf };
  const dir = mkdtempSync(join(tmpdir(), 'qc-xlsx-'));
  const path = join(dir, 't.xlsx');
  writeFileSync(path, buf);
  return { dir, path, buf };
}

test('cases: convert/asGherkin không chặn event loop (timer 10ms)', async () => {
  assert.doesNotMatch(casesSrc, /execFileSync/);
  const { buf } = await makeXlsx(true);
  const path = 'testcases/p198/minimal.xlsx';
  let ticks = 0;
  const t = setInterval(() => { ticks++; }, 10);
  const start = Date.now();
  await convert(path, buf);
  const elapsed = Date.now() - start;
  clearInterval(t);
  assert.ok(ticks >= Math.max(3, Math.floor(elapsed / 15) - 3), `timer bị trễ: ${ticks} tick trong ${elapsed}ms`);
  __resetSpawnCount();
});

test('cases: asGherkin cùng file chỉ spawn một tiến trình; đổi mtime thì chuyển lại', async () => {
  const rel = 'testcases/p198/cache.xlsx';
  const full = join(root, rel);
  mkdirSync(join(root, 'testcases/p198'), { recursive: true });
  const { buf } = await makeXlsx(true);
  writeFileSync(full, buf);
  __resetSpawnCount();
  const a = await asGherkin(rel);
  const n1 = __getSpawnCount();
  const b = await asGherkin(rel);
  assert.equal(__getSpawnCount(), n1);
  assert.equal(a, b);
  const now = Date.now() / 1000;
  utimesSync(full, now + 60, now + 60);
  await asGherkin(rel);
  assert.equal(__getSpawnCount(), n1 + 1);
  __resetSpawnCount();
  rmSync(full, { force: true });
});

test('odoo-labels cached: single-flight, lỗi không cache, hết TTL chạy lại', async () => {
  let n = 0;
  const fn = async () => { n++; await new Promise((r) => setTimeout(r, 30)); return 'ok'; };
  const p = Promise.all([cachedTestable('k', fn), cachedTestable('k', fn), cachedTestable('k', fn), cachedTestable('k', fn), cachedTestable('k', fn)]);
  assert.deepEqual(await p, ['ok', 'ok', 'ok', 'ok', 'ok']);
  assert.equal(n, 1);
  let bad = 0;
  await assert.rejects(cachedTestable('err', async () => { bad++; throw new Error('x'); }), /x/);
  assert.equal(bad, 1);
  await assert.rejects(cachedTestable('err', async () => { bad++; throw new Error('y'); }), /y/);
  assert.equal(bad, 2);
  const t0 = Date.now();
  await cachedTestable('ttl', fn);
  assert.equal(n, 2);
  const realNow = Date.now;
  Date.now = () => t0 + 11 * 60e3;
  try {
    await cachedTestable('ttl', fn);
    assert.equal(n, 3);
  } finally {
    Date.now = realNow;
  }
});

test('ai-jobs: listJobs/lastReview không parse lại file không đổi', async () => {
  process.env.QC_AI_JOBS_DIR = mkdtempSync(join(tmpdir(), 'qc-jobs-198-'));
  const { startJob, listJobs, lastReview, __getReadCount, __resetReadCount } = await import(`../lib/ai-jobs.mjs?fresh-${Date.now()}`);
  __resetReadCount();
  const j = startJob({
    kind: 'review', projectId: 'p198', by: 'u', file: 'a.feature', path: 'features/p198/a.feature',
    work: async () => ({ summary: 'ổn', suggestion: 'x' }),
  });
  await j.done;
  __resetReadCount();
  const l1 = listJobs('p198');
  const r1 = lastReview('p198', 'features/p198/a.feature');
  const reads1 = __getReadCount();
  const l2 = listJobs('p198');
  const r2 = lastReview('p198', 'features/p198/a.feature');
  assert.deepEqual(l2, l1);
  assert.equal(r2?.id, r1?.id);
  assert.equal(__getReadCount(), reads1);
});