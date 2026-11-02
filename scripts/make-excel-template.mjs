// Tạo file Excel mẫu cho QC: cột Hành động có dropdown lấy từ src/bdd/keywords.json.
// Chạy: npm run excel:template  →  examples/testcases/BanHang.xlsx, MuaHang.xlsx, KhoHang.xlsx
import ExcelJS from 'exceljs';
import { readFileSync } from 'node:fs';

const actions = [...Object.keys(JSON.parse(readFileSync('src/bdd/keywords.json', 'utf8'))), 'Tag'];

// file → sheet (kịch bản) → các bước [Hành động, Đối tượng, Giá trị]
const books = {
  BanHang: {
    'Tạo đơn bán hàng và xác nhận': [
      ['Tag', 'smoke', ''],
      ['Mở menu', 'Sales > Orders > Quotations', ''],
      ['Bấm nút', 'New', ''],
      ['Nhập', 'Customer', 'Công ty TNHH Demo An Phát'],
      ['Thêm dòng sản phẩm', 'Dịch vụ tư vấn triển khai', '3'],
      ['Lưu', '', ''],
      ['Kiểm tra trạng thái', '', 'Quotation'],
      ['Bấm nút', 'Confirm', ''],
      ['Kiểm tra trạng thái', '', 'Sales Order'],
      ['Kiểm tra trường', 'Customer', 'Công ty TNHH Demo An Phát'],
    ],
  },
  MuaHang: {
    'Tạo đơn mua và nhận hàng': [
      ['Mở menu', 'Purchase > Orders > Requests for Quotation', ''],
      ['Bấm nút', 'New', ''],
      ['Nhập', 'Vendor', 'Nhà cung cấp Demo HN'],
      ['Thêm dòng sản phẩm', 'Mực in (hộp)', '5'],
      ['Lưu', '', ''],
      ['Kiểm tra trạng thái', '', 'RFQ'],
      ['Bấm nút', 'Confirm Order', ''],
      ['Kiểm tra trạng thái', '', 'Purchase Order'],
      ['Bấm nút', 'Receive', ''],
      ['Kiểm tra trạng thái', '', 'Ready'],
      ['Bấm nút', 'Validate', ''],
      ['Kiểm tra trạng thái', '', 'Done'],
      ['Kiểm tra dòng', 'Mực in (hộp) > Quantity', '5'],
    ],
  },
  KhoHang: {
    'Nhập kho một phần': [
      ['Mở menu', 'Inventory > Operations > Receipts', ''],
      ['Bấm nút', 'New', ''],
      ['Nhập', 'Receive From', 'Nhà cung cấp Demo HN'],
      ['Thêm dòng sản phẩm', 'Mực in (hộp)', '10'],
      ['Lưu', '', ''],
      ['Kiểm tra trạng thái', '', 'Draft'],
      ['Bấm nút', 'Mark as Todo', ''],
      ['Kiểm tra trạng thái', '', 'Ready'],
      ['Sửa dòng', 'Mực in (hộp) > Quantity', '6'],
      ['Bấm nút', 'Validate', ''],
      ['Bấm nút', 'No Backorder', ''],
      ['Kiểm tra trạng thái', '', 'Done'],
      ['Kiểm tra dòng', 'Mực in (hộp) > Quantity', '6'],
    ],
    'Xuất kho giao hàng': [
      ['Mở menu', 'Inventory > Operations > Deliveries', ''],
      ['Bấm nút', 'New', ''],
      ['Nhập', 'Delivery Address', 'Công ty TNHH Demo An Phát'],
      ['Thêm dòng sản phẩm', 'Mực in (hộp)', '2'],
      ['Lưu', '', ''],
      ['Bấm nút', 'Mark as Todo', ''],
      ['Kiểm tra trạng thái', '', 'Ready'],
      ['Bấm nút', 'Validate', ''],
      ['Kiểm tra trạng thái', '', 'Done'],
    ],
  },
};

function addSheet(wb, name, rows) {
  const ws = wb.addWorksheet(name);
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
  rows.forEach((r, i) => ws.addRow([i + 1, ...r]));
  for (let r = 2; r <= 200; r++) {
    ws.getCell(r, 2).dataValidation = {
      type: 'list', allowBlank: true, formulae: [`_TuKhoa!$A$1:$A$${actions.length}`],
      showErrorMessage: true, errorTitle: 'Hành động không hợp lệ', error: 'Chọn hành động trong danh sách thả xuống',
    };
  }
}

async function write(path, sheets) {
  const wb = new ExcelJS.Workbook();
  for (const [name, rows] of Object.entries(sheets)) addSheet(wb, name, rows);
  const list = wb.addWorksheet('_TuKhoa', { state: 'hidden' });
  actions.forEach((a, i) => (list.getCell(i + 1, 1).value = a));
  await wb.xlsx.writeFile(path);
}

// Có đường dẫn: 1 file mẫu gồm mọi kịch bản (trang web tải về). Không có: ghi lại từng file trong examples/testcases/
if (process.argv[2]) await write(process.argv[2], Object.assign({}, ...Object.values(books)));
else for (const [file, sheets] of Object.entries(books)) await write(`examples/testcases/${file}.xlsx`, sheets);
