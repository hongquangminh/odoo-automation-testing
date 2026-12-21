// npm run test:web — exceljs kéo theo unzipper <= 0.12.4 dính Zip Slip (GHSA-2756-j7rr-9464).
// package.json ghim unzipper đã vá qua overrides; test này giữ bản vá và kiểm exceljs vẫn đọc được Excel với unzipper mới.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import ExcelJS from 'exceljs';

const require = createRequire(import.meta.url);

test('unzipper dùng bởi exceljs đã vá Zip Slip (>= 0.12.5)', () => {
  const { version } = require(require.resolve('unzipper/package.json', { paths: [require.resolve('exceljs')] }));
  const [maj, min, patch] = version.split('.').map(Number);
  assert.ok(maj > 0 || min > 12 || (min === 12 && patch >= 5), `unzipper ${version} còn lỗ Zip Slip, cần >= 0.12.5`);
});

test('exceljs đọc Excel được với unzipper mới (load và stream reader)', async () => {
  const wb = new ExcelJS.Workbook();
  wb.addWorksheet('Kịch bản').addRow(['Bước', 'Mong đợi']);
  const buf = await wb.xlsx.writeBuffer();

  const loaded = new ExcelJS.Workbook();
  await loaded.xlsx.load(buf);
  assert.equal(loaded.getWorksheet('Kịch bản').getCell('A1').value, 'Bước');

  // WorkbookReader là chỗ duy nhất exceljs dùng unzipper
  const { Readable } = await import('node:stream');
  const reader = new ExcelJS.stream.xlsx.WorkbookReader(Readable.from([Buffer.from(buf)]), { sharedStrings: 'cache' });
  const rows = [];
  for await (const ws of reader) for await (const row of ws) rows.push(row.values.slice(1));
  assert.deepEqual(rows, [['Bước', 'Mong đợi']]);
});
