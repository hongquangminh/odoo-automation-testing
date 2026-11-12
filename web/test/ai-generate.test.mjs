// npm run test:web
import { test } from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { createServer } from 'node:http';
import { aiGenerate, onlySkipped, readSource, splitSource } from '../lib/ai-generate.mjs';

test('đọc Excel: mỗi sheet một đoạn, ô cách nhau " | ", bỏ sheet ẩn', async () => {
  const wb = new ExcelJS.Workbook();
  wb.addWorksheet('Case').addRows([['Mã', 'Bước'], ['TC-1', 'Mở đơn\nBấm Confirm']]);
  wb.addWorksheet('Ẩn', { state: 'hidden' }).addRow(['bí mật']);
  const text = await readSource('a.xlsx', Buffer.from(await wb.xlsx.writeBuffer()));
  assert.equal(text, '## Sheet: Case\nMã | Bước\nTC-1 | Mở đơn / Bấm Confirm');
});

test('đọc file: văn bản thì lấy nguyên, định dạng lạ hoặc rỗng thì báo lỗi', async () => {
  assert.equal(await readSource('a.csv', Buffer.from(' x,y ')), 'x,y');
  await assert.rejects(readSource('a.docx', Buffer.from('x')), /\.xlsx, \.csv/);
  await assert.rejects(readSource('a.txt', Buffer.from('  ')), /không có nội dung/);
});

test('onlySkipped: chỉ true khi có kịch bản và mọi kịch bản đều @fixme/@skip', () => {
  const sc = (tags) => `  ${tags}\n  Kịch bản: A\n    Biết lưu\n`;
  assert.equal(onlySkipped('Tính năng: X\n' + sc('@fixme') + sc('@uat @skip')), true);
  assert.equal(onlySkipped('Tính năng: X\n' + sc('@fixme') + sc('@smoke')), false);
  assert.equal(onlySkipped('Tính năng: X\n'), false);
});

test('aiGenerate: bản nháp sai cú pháp được gửi lại một lần kèm lỗi, nhận bản sửa', async () => {
  const bad = '# language: vi\nTính năng: X\n\n  Kịch bản: TC-1 A\n    Biết nhảy múa\n';
  const good = '# language: vi\nTính năng: X\n\n  Kịch bản: TC-1 A\n    Biết mở menu "Sales > Orders > Orders"\n';
  const prompts = [];
  const answers = [bad, good];
  const srv = createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    prompts.push(JSON.parse(body).messages.at(-1).content);
    res.setHeader('content-type', 'application/json').end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ summary: 's', notes: ['n'], feature: answers.shift() }) } }] }));
  }).listen(0);
  try {
    const ai = { provider: 'custom', baseUrl: `http://127.0.0.1:${srv.address().port}`, model: 'm' };
    const r = await aiGenerate({ source: 'TC-1 mở đơn', name: 'a.xlsx', ai, menus: ['Sales > Orders > Orders'], labels: async () => ({ hint: 'NHÃN THẬT', warnings: [] }) });
    assert.equal(r.feature, good);
    assert.deepEqual(r.warnings, []);
    assert.equal(prompts.length, 2);
    assert.match(prompts[0], /Sales > Orders > Orders/);
    assert.match(prompts[1], /nhảy múa[\s\S]*NHÃN THẬT/);
  } finally {
    srv.close();
  }
});

test('đọc Excel test case: chỉ lấy sheet bảng test case, bỏ cột kết quả/người test và hàng trên tiêu đề', async () => {
  const wb = new ExcelJS.Workbook();
  wb.addWorksheet('Dashboard').addRows([['Tổng', 'Đạt'], [2, 1]]);
  wb.addWorksheet('Case').addRows([
    ['Kết quả', 'Tổng'],
    ['ID', 'Bước thực hiện*', 'Kết quả mong muốn*', 'Người kiểm thử*', 'Kết quả kiểm thử*', 'Ngày kiểm thử*', 'Ghi chú'],
    ['TC-1', 'Mở đơn\nBấm Confirm', 'Đơn xác nhận', 'An', 'Passed', '2026-01-01', 'ok'],
  ]);
  const text = await readSource('a.xlsx', Buffer.from(await wb.xlsx.writeBuffer()));
  assert.equal(text, '## Sheet: Case\nID | Bước thực hiện* | Kết quả mong muốn*\nTC-1 | Mở đơn / Bấm Confirm | Đơn xác nhận');
});

test('splitSource: cắt theo hàng, mỗi phần lặp lại tên sheet + tiêu đề, nhãn là mã đầu → mã cuối', () => {
  const rows = Array.from({ length: 45 }, (_, i) => `TC-${i + 1} | x`);
  const text = ['## Sheet: S', 'ID | Bước', 'A | Nhóm', ...rows].join('\n');
  const parts = splitSource('a.xlsx', text);
  assert.deepEqual(parts.map((p) => p.label), ['TC-1 → TC-19', 'TC-20 → TC-39', 'TC-40 → TC-45']);
  for (const p of parts) assert.match(p.text, /^## Sheet: S\nID \| Bước\n/);
  assert.equal(parts.flatMap((p) => p.text.match(/^TC-\d+/gm)).length, 45);
});

test('splitSource: văn bản thường cắt ở dòng trống, không cắt đôi test case; đoạn quá dài bị cắt cứng', () => {
  const tc = (i) => `TC-${i}\nBước 1\n${'x'.repeat(9000)}`;
  const parts = splitSource('a.txt', [1, 2, 3, 4, 5].map(tc).join('\n\n'));
  assert.equal(parts.length, 3);
  assert.ok(parts.every((p) => p.label === '' && /^TC-\d\nBước 1/.test(p.text)));
  assert.ok(splitSource('a.txt', 'y'.repeat(50_000)).every((p) => p.text.length <= 20_000));
});

test('đọc Excel: sheet Tổng hợp chép lại các sheet nhóm thì bỏ dòng trùng, sheet chỉ toàn trùng bị bỏ hẳn', async () => {
  const wb = new ExcelJS.Workbook();
  const head = ['ID', 'Bước', 'Kết quả mong muốn'];
  wb.addWorksheet('A').addRows([head, ['TC-1', 'a', 'x']]);
  wb.addWorksheet('B').addRows([head, ['TC-2', 'b', 'y']]);
  wb.addWorksheet('Tổng hợp').addRows([head, ['TC-1', 'a', 'x'], ['TC-2', 'b', 'y']]);
  const text = await readSource('a.xlsx', Buffer.from(await wb.xlsx.writeBuffer()));
  assert.equal(text, '## Sheet: A\nID | Bước | Kết quả mong muốn\nTC-1 | a | x\n\n## Sheet: B\nID | Bước | Kết quả mong muốn\nTC-2 | b | y');
});
