import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ExcelJS from 'exceljs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const requireFromRoot = createRequire(join(root, 'package.json'));

const MIN_UUID = '11.1.1';

function versionGte(version, min) {
  const parts = (v) => v.split('.').map((n) => Number(n));
  const a = parts(version);
  const b = parts(min);
  for (let i = 0; i < 3; i++) {
    if (a[i] > b[i]) return true;
    if (a[i] < b[i]) return false;
  }
  return true;
}

function uuidVersionsInLockfile() {
  const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'));
  const hits = [];
  for (const [pkgPath, meta] of Object.entries(lock.packages)) {
    if (!pkgPath.endsWith('/uuid') && pkgPath !== 'node_modules/uuid') continue;
    if (meta.version) hits.push({ path: pkgPath, version: meta.version });
  }
  return hits;
}

test('lockfile: mọi bản uuid trong package-lock >= 11.1.1 (Dependabot #1)', () => {
  const hits = uuidVersionsInLockfile();
  assert.ok(hits.length > 0, 'phải có ít nhất một mục uuid trong lockfile');
  for (const { path, version } of hits) {
    assert.ok(
      versionGte(version, MIN_UUID),
      `${path}: uuid@${version} < ${MIN_UUID}`,
    );
  }
});

test('uuid CommonJS v4 vẫn require được sau override', () => {
  const { v4 } = requireFromRoot('uuid');
  assert.match(v4(), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
});

test('ExcelJS: workbook round-trip giữ dữ liệu, merge, định dạng và conditional formatting (ext uuid v4)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'qc-xlsx-uuid-'));
  const path = join(dir, 'roundtrip.xlsx');
  const sampleDate = new Date(Date.UTC(2024, 5, 15));

  try {
    const wbOut = new ExcelJS.Workbook();
    const sheet = wbOut.addWorksheet('KiemTra');
    sheet.getColumn(1).width = 18;
    sheet.getColumn(2).width = 12;

    sheet.getCell('A1').value = 'Nhãn';
    sheet.getCell('B1').value = 42;
    sheet.getCell('A2').value = sampleDate;
    sheet.getCell('B2').numFmt = '0.00';
    sheet.getCell('B2').value = 3.14159;
    sheet.mergeCells('A3:B3');
    sheet.getCell('A3').value = 'Đã gộp';

    sheet.addConditionalFormatting({
      ref: 'B1:B10',
      rules: [
        {
          type: 'expression',
          formulae: ['B1>0'],
          style: { fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFF00' } } },
        },
        {
          type: 'iconSet',
          iconSet: '3Stars',
          cfvo: [{ type: 'num', value: 0 }, { type: 'num', value: 50 }, { type: 'num', value: 100 }],
        },
      ],
    });

    sheet.getCell('B4').value = 75;

    await wbOut.xlsx.writeFile(path);

    const wbIn = new ExcelJS.Workbook();
    await wbIn.xlsx.readFile(path);
    const readSheet = wbIn.getWorksheet('KiemTra');

    assert.equal(readSheet.getCell('B1').value, 42);
    assert.equal(readSheet.getCell('B2').numFmt, '0.00');
    assert.equal(Math.round(readSheet.getCell('B2').value * 1000), 3142);
    assert.ok(readSheet.getCell('A2').value instanceof Date);
    assert.equal(readSheet.getCell('A3').value, 'Đã gộp');
    assert.equal(readSheet.getColumn(1).width, 18);

    const cfs = readSheet.conditionalFormattings;
    assert.ok(cfs.length >= 1, 'phải giữ conditional formatting sau round-trip');
    const hasExpression = cfs.some((cf) =>
      cf.rules?.some((r) => r.type === 'expression'),
    );
    const hasIconSet = cfs.some((cf) =>
      cf.rules?.some((r) => r.type === 'iconSet' && r.iconSet === '3Stars'),
    );
    assert.ok(hasExpression, 'giữ quy tắc expression');
    assert.ok(hasIconSet, 'giữ quy tắc iconSet 3Stars (nhánh gọi uuid v4)');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});