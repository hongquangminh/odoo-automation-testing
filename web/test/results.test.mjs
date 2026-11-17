// npm run test:web
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { caseInfo, summarize, viError } from '../lib/results.mjs';

test('lỗi Playwright → tiếng Việt', () => {
  assert.equal(viError("Error: locator.click: Test timeout of 60000ms exceeded.\nCall log:\n\u001b[2m  - waiting for getByRole('button', { name: 'Confirm', exact: true })\u001b[22m"),
    'Không thấy hoặc không bấm được "Confirm" trên màn hình (hết thời gian chờ)');
  assert.equal(viError('Error: expect(locator).toHaveText(expected) failed\n\nExpected: "Done"\nReceived: "Ready"'), 'Giá trị không khớp: mong đợi "Done", thực tế "Ready"');
  assert.equal(viError('Error: Không thấy dòng có chữ "Mực in"\n\nexpect(locator).toBeVisible() failed\nTimeout 10000ms'), 'Không thấy dòng có chữ "Mực in"');
});

test('kết quả theo kịch bản, map Excel về file gốc, bỏ bước đăng nhập', () => {
  const t = (projectName, status, results = [{}]) => ({ projectName, status, results });
  const report = { suites: [
    { specs: [{ file: 'auth.setup.ts', title: 'login', tests: [t('setup', 'expected')] }] },
    { suites: [{ specs: [
      { file: '../.features-gen/features/_excel/BanHang.feature.spec.js', title: 'A', tags: ['smoke'], tests: [t('qc', 'flaky')] },
      { file: '../.features-gen/features/_excel/khach-a/KhoHang.feature.spec.js', title: 'C', tags: [], tests: [t('qc', 'expected')] },
      { file: '../.features-gen/features/kho/phieu-kho.feature.spec.js', title: 'B', tags: [], tests: [t('qc', 'unexpected', [{ steps: [{ title: 'Khi lưu' }, { title: 'Thì bấm nút "X"', error: { message: 'Error: boom' } }] }])] },
    ] }] },
  ] };
  const { stats, tests } = summarize(report);
  assert.deepEqual(stats, { passed: 2, failed: 1, skipped: 0, flaky: 1, loginFailed: false });
  assert.deepEqual(tests.map((x) => [x.file, x.status, x.step]), [['testcases/BanHang.xlsx', 'flaky', undefined], ['testcases/khach-a/KhoHang.xlsx', 'passed', undefined], ['features/kho/phieu-kho.feature', 'failed', 'Thì bấm nút "X"']]);
  assert.equal(tests[2].error, 'boom');
});

test('kịch bản bị ngắt khi Dừng không tính là lỗi', () => {
  const report = { suites: [{ specs: [
    { file: '../.features-gen/features/a.feature.spec.js', title: 'Xong', tests: [{ projectName: 'qc', status: 'expected', results: [{ status: 'passed' }] }] },
    { file: '../.features-gen/features/a.feature.spec.js', title: 'Dang chay', tests: [{ projectName: 'qc', status: 'unexpected', results: [{ status: 'interrupted', errors: [{ message: 'Test was interrupted' }] }] }] },
  ] }] };
  const { stats, tests } = summarize(report);
  assert.deepEqual(tests.map((t) => t.status), ['passed', 'skipped']);
  assert.equal(stats.failed, 0);
});

test('tag và phân hệ của kịch bản', () => {
  assert.deepEqual(caseInfo('@smoke\nTính năng: A\n  @hoi-quy @smoke\n  Kịch bản: B\n    * mở menu "Sales > Orders"\n    * nhập "Email" là "a@b.vn"\n'), { tags: ['smoke', 'hoi-quy'], app: 'Sales', suite: 'A', count: 1 });
  assert.deepEqual(caseInfo('Tính năng: A\n'), { tags: [], app: 'Khác', suite: 'A', count: 0 });
  assert.deepEqual(caseInfo('Feature:  Báo giá  \n'), { tags: [], app: 'Khác', suite: 'Báo giá', count: 0 });
  assert.equal(caseInfo('# language: vi\nKịch bản: B\n').suite, '');
});
