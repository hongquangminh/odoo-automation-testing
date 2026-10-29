// Xuất kết quả chạy ra Excel: 1 lần chạy hoặc nhiều lần chạy trong khoảng ngày (cùng một hàm, danh sách 1 phần tử).
import ExcelJS from 'exceljs';
import { fmtTime } from './stats.mjs';

const RESULT = { passed: 'Đạt', flaky: 'Đạt ở lần chạy lại', failed: 'Lỗi', skipped: 'Bỏ qua' };
const RUN = { passed: 'Đạt', failed: 'Lỗi', running: 'Đang chạy', stopped: 'Đã dừng' };

const link = (u) => (u ? { text: u, hyperlink: u } : ''); // link ticket bấm được trong Excel; server đã chỉ nhận http/https

function sheet(wb, name, cols, rows) {
  const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = cols.map(([header, width]) => ({ header, width }));
  ws.addRows(rows);
  ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF714B67' } };
  ws.autoFilter = { from: 'A1', to: { row: 1, column: cols.length } };
  ws.eachRow((r) => r.eachCell((c) => { c.alignment = { vertical: 'top', wrapText: true }; }));
  return ws;
}

/** @param {object[]} runs lần chạy (mới nhất trước) @param {(file: string) => string} appOf phân hệ Odoo của file kịch bản @param {(envId: string, file: string, title: string) => string|undefined} ticketOf link ticket đã gắn (cột Ticket) → Buffer .xlsx */
export async function exportRuns(runs, appOf, ticketOf = () => undefined) {
  const wb = new ExcelJS.Workbook();
  const count = (m, k) => m.tests?.filter((t) => t.status === k).length ?? '';
  sheet(wb, 'Các lần chạy', [['Mã lần chạy', 18], ['Bắt đầu', 20], ['Kết thúc', 20], ['Môi trường', 18], ['Tag', 14], ['Số file', 9], ['Kết quả', 11], ['Đạt', 7], ['Lỗi', 7], ['Bỏ qua', 9], ['Chập chờn', 11], ['Ghi chú', 50]],
    runs.map((m) => [m.id, fmtTime(m.startedAt), fmtTime(m.finishedAt), m.envName || '', m.tag ? `@${m.tag}` : '', m.files?.length ?? '', RUN[m.status] || m.status,
      m.stats?.passed ?? '', m.stats?.failed ?? '', m.stats?.skipped ?? '', count(m, 'flaky'), m.stats?.loginFailed ? 'Không đăng nhập được Odoo' : m.note || '']));
  const ws = sheet(wb, 'Kịch bản', [['Lần chạy', 18], ['Bắt đầu', 20], ['Môi trường', 18], ['Phân hệ', 16], ['File', 36], ['Kịch bản', 40], ['Tag', 18], ['Kết quả', 18], ['Bước lỗi', 40], ['Lỗi', 60], ['Ticket', 40]],
    runs.flatMap((m) => (m.tests || []).map((t) => [m.id, fmtTime(m.startedAt), m.envName || '', appOf(t.file), t.file, t.title, t.tags?.map((x) => `@${x}`).join(' ') || '', RESULT[t.status] || t.status, t.step || '', t.error || '', link(ticketOf(m.envId, t.file, t.title))])));
  ws.eachRow((r, i) => { if (i > 1 && r.getCell(8).value === RESULT.failed) r.getCell(8).font = { bold: true, color: { argb: 'FFC0392B' } }; });
  return Buffer.from(await wb.xlsx.writeBuffer());
}
