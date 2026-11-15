import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ExcelJS from 'exceljs';

const root = fileURLToPath(new URL('../..', import.meta.url));

async function convert(rows) {
  const dir = mkdtempSync(join(tmpdir(), 'qc-excel-'));
  try {
    const path = join(dir, 'cases.xlsx');
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Scenario');
    sheet.addRow(['Bước', 'Hành động', 'Đối tượng', 'Giá trị']);
    rows.forEach((row, i) => sheet.addRow([i + 1, ...row]));
    await workbook.xlsx.writeFile(path);
    return execFileSync(process.execPath, ['scripts/excel-to-feature.mjs', path], { cwd: root, encoding: 'utf8', stdio: 'pipe' });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('Excel retains an empty value for filling or checking a field', async () => {
  const feature = await convert([['Nhập', 'Customer', ''], ['Kiểm tra trường', 'Reference', '']]);
  assert.match(feature, /\* nhập "Customer" là ""\n/);
  assert.match(feature, /\* kiểm tra trường "Reference" là ""\n/);
});

test('Excel keeps zero and existing zero/one argument column conventions', async () => {
  const feature = await convert([['Lưu', '', ''], ['Bấm nút', 'New', ''], ['Kiểm tra trạng thái', '', 'Draft'], ['Sửa dòng', 'Item > Quantity', 0]]);
  assert.match(feature, /\* lưu\n/);
  assert.match(feature, /\* bấm nút "New"\n/);
  assert.match(feature, /\* kiểm tra trạng thái là "Draft"\n/);
  assert.match(feature, /\* sửa dòng "Item > Quantity" là "0"\n/);
});

test('Excel still rejects extra arguments for a one argument action', async () => {
  await assert.rejects(convert([['Bấm nút', 'New', 'unexpected']]), (error) => {
    assert.match(error.stderr, /cần 1 giá trị.*nhưng có 2/);
    return true;
  });
});
