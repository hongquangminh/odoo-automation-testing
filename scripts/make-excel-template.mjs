// Tạo file Excel mẫu cho QC: cột Hành động có dropdown lấy từ src/bdd/keywords.json.
// Chạy: npm run excel:template  →  testcases/BanHang.xlsx
import ExcelJS from 'exceljs';
import { readFileSync } from 'node:fs';

const actions = Object.keys(JSON.parse(readFileSync('src/bdd/keywords.json', 'utf8')));

const example = [
  ['Mở menu', 'Sales > Orders > Quotations', ''],
  ['Bấm nút', 'New', ''],
  ['Nhập', 'Customer', 'Công ty TNHH Demo An Phát'],
  ['Thêm dòng sản phẩm', 'Dịch vụ tư vấn triển khai', '3'],
  ['Lưu', '', ''],
  ['Kiểm tra trạng thái', '', 'Quotation'],
  ['Bấm nút', 'Confirm', ''],
  ['Kiểm tra trạng thái', '', 'Sales Order'],
  ['Kiểm tra trường', 'Customer', 'Công ty TNHH Demo An Phát'],
];

const wb = new ExcelJS.Workbook();
const ws = wb.addWorksheet('Tạo đơn bán hàng và xác nhận');
const list = wb.addWorksheet('_TuKhoa', { state: 'hidden' });
actions.forEach((a, i) => (list.getCell(i + 1, 1).value = a));

ws.columns = [
  { header: 'Bước', width: 7 },
  { header: 'Hành động', width: 24 },
  { header: 'Đối tượng (chữ trên màn hình)', width: 36 },
  { header: 'Giá trị', width: 32 },
  { header: 'Ghi chú', width: 30 },
];
ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF714B67' } };
ws.views = [{ state: 'frozen', ySplit: 1 }];
example.forEach((r, i) => ws.addRow([i + 1, ...r]));
for (let r = 2; r <= 200; r++) {
  ws.getCell(r, 2).dataValidation = {
    type: 'list', allowBlank: true, formulae: [`_TuKhoa!$A$1:$A$${actions.length}`],
    showErrorMessage: true, errorTitle: 'Hành động không hợp lệ', error: 'Chọn hành động trong danh sách thả xuống',
  };
}

await wb.xlsx.writeFile(process.argv[2] || 'testcases/BanHang.xlsx');
