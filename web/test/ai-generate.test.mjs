// npm run test:web
import { test } from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { createServer } from 'node:http';
import { aiGenerate, onlySkipped, readSource } from '../lib/ai-generate.mjs';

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
