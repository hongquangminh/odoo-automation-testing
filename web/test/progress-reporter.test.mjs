// npm run test:web
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Progress from '../lib/progress-reporter.mjs';

// Sự kiện giả của Playwright: reporter chỉ đọc các trường dưới đây
const fakeTest = (title, { project = 'qc', retries = 0 } = {}) => ({ title, retries, parent: { project: () => ({ name: project }) } });
const suiteOf = (...tests) => ({ allTests: () => tests });
// Định dạng file mà web/lib/runs.mjs readProgress() đọc và /api/state trả cho trình duyệt
const readProgress = (file) => JSON.parse(readFileSync(file, 'utf8'));

function withProgressFile(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'qc-progress-'));
  const file = join(dir, 'progress.json');
  const old = process.env.QC_PROGRESS_FILE;
  process.env.QC_PROGRESS_FILE = file;
  try { return fn(file); } finally {
    if (old === undefined) delete process.env.QC_PROGRESS_FILE; else process.env.QC_PROGRESS_FILE = old;
    rmSync(dir, { recursive: true, force: true });
  }
}

test('ghi tiến độ đúng định dạng runner đọc: tổng số kịch bản, kịch bản/bước đang chạy, đã xong, lỗi', () => {
  withProgressFile((file) => {
    const reporter = new Progress();
    assert.equal(reporter.printsToStdio(), false);
    const setup = fakeTest('đăng nhập', { project: 'setup' }); // bước đăng nhập chung không tính là kịch bản
    const [t1, t2, t3] = [fakeTest('Tạo đơn'), fakeTest('Sửa đơn'), fakeTest('Xoá đơn')];

    reporter.onBegin({}, suiteOf(setup, t1, t2, t3));
    assert.deepEqual(readProgress(file), { total: 3, done: 0, failed: 0, current: null, step: null });

    reporter.onTestBegin(t1);
    assert.deepEqual(readProgress(file), { total: 3, done: 0, failed: 0, current: 'Tạo đơn', step: null });

    reporter.onStepBegin(t1, {}, { category: 'test.step', title: 'Khi bấm nút "New"' });
    assert.equal(readProgress(file).step, 'Khi bấm nút "New"');
    reporter.onStepBegin(t1, {}, { category: 'fixture', title: 'không phải bước của kịch bản' });
    assert.equal(readProgress(file).step, 'Khi bấm nút "New"');

    reporter.onTestEnd(t1, { status: 'passed', retry: 0 });
    assert.deepEqual(readProgress(file), { total: 3, done: 1, failed: 0, current: null, step: null });

    // lần chạy lại chưa tính là xong, chỉ tính ở lần cuối
    const retry = fakeTest('Sửa đơn', { retries: 1 });
    reporter.onTestBegin(retry);
    reporter.onTestEnd(retry, { status: 'failed', retry: 0 });
    assert.deepEqual(readProgress(file), { total: 3, done: 1, failed: 0, current: 'Sửa đơn', step: null });
    reporter.onTestEnd(retry, { status: 'failed', retry: 1 });
    assert.deepEqual(readProgress(file), { total: 3, done: 2, failed: 1, current: null, step: null });

    // bước đăng nhập chung không làm đổi tiến độ
    reporter.onTestBegin(setup);
    reporter.onTestEnd(setup, { status: 'passed', retry: 0 });
    assert.deepEqual(readProgress(file), { total: 3, done: 2, failed: 1, current: null, step: null });

    // bỏ qua cũng là đã xong, không tính lỗi
    reporter.onTestEnd(t3, { status: 'skipped', retry: 0 });
    assert.deepEqual(readProgress(file), { total: 3, done: 3, failed: 1, current: null, step: null });
  });
});

test('không đặt QC_PROGRESS_FILE thì không ghi file; không ghi được file cũng không làm hỏng lần chạy', () => {
  const old = process.env.QC_PROGRESS_FILE;
  const dir = mkdtempSync(join(tmpdir(), 'qc-progress-'));
  try {
    delete process.env.QC_PROGRESS_FILE;
    const reporter = new Progress();
    assert.doesNotThrow(() => reporter.onBegin({}, suiteOf(fakeTest('A'))));
    assert.equal(reporter.s.total, 1);

    process.env.QC_PROGRESS_FILE = join(dir, 'khong-co-thu-muc', 'progress.json');
    assert.doesNotThrow(() => reporter.onTestBegin(fakeTest('A')));
  } finally {
    if (old === undefined) delete process.env.QC_PROGRESS_FILE; else process.env.QC_PROGRESS_FILE = old;
    rmSync(dir, { recursive: true, force: true });
  }
});
