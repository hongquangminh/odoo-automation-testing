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

test('Excel: giữ giá trị rỗng và số 0, giữ quy ước 0/1 đối số, vẫn từ chối thừa đối số', async () => {
  const empty = await convert([['Nhập', 'Customer', ''], ['Kiểm tra trường', 'Reference', '']]);
  assert.match(empty, /\* nhập "Customer" là ""\n/);
  assert.match(empty, /\* kiểm tra trường "Reference" là ""\n/);

  const feature = await convert([['Lưu', '', ''], ['Bấm nút', 'New', ''], ['Kiểm tra trạng thái', '', 'Draft'], ['Sửa dòng', 'Item > Quantity', 0]]);
  assert.match(feature, /\* lưu\n/);
  assert.match(feature, /\* bấm nút "New"\n/);
  assert.match(feature, /\* kiểm tra trạng thái là "Draft"\n/);
  assert.match(feature, /\* sửa dòng "Item > Quantity" là "0"\n/);

  await assert.rejects(convert([['Bấm nút', 'New', 'unexpected']]), (error) => {
    assert.match(error.stderr, /cần 1 giá trị.*nhưng có 2/);
    return true;
  });
});

test('#194: mẫu KhoHang.xlsx, sheet "Xuất kho giao hàng" kiểm số lượng cuối như bản template', () => {
  const out = execFileSync(process.execPath, ['scripts/excel-to-feature.mjs', 'examples/testcases/KhoHang.xlsx'], { cwd: root, encoding: 'utf8', stdio: 'pipe' });
  const block = /Kịch bản: Xuất kho giao hàng[^\n]*\n([\s\S]*?)(?=\n\s*Kịch bản:|$)/.exec(out)?.[1] ?? '';
  assert.match(block, /kiểm tra trạng thái là "Done"\n[\s\S]*kiểm tra dòng "Mực in \(hộp\) > Quantity" là "2"/);
});
