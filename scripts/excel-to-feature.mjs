// Chuyển mỗi file testcases/*.xlsx thành 1 file .feature (mỗi sheet = 1 kịch bản) để chạy chung bộ từ khóa với Gherkin.
// Sheet có tên bắt đầu bằng "_" (vd _TuKhoa) bị bỏ qua.
import ExcelJS from 'exceljs';
import { readFileSync, readdirSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';

const SRC = 'testcases';
const OUT = 'features/_excel';
const keywords = JSON.parse(readFileSync('src/bdd/keywords.json', 'utf8'));
const quote = (s) => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
const text = (cell) => String(cell.text ?? '').trim();

export function rowToStep(action, args, where) {
  const pattern = keywords[action];
  if (!pattern) throw new Error(`${where}: hành động "${action}" không có trong danh sách (${Object.keys(keywords).join(', ')})`);
  const slots = pattern.split('{string}').length - 1;
  if (args.length !== slots) throw new Error(`${where}: "${action}" cần ${slots} giá trị (Đối tượng/Giá trị) nhưng có ${args.length}`);
  let i = 0;
  return pattern.replace(/\{string\}/g, () => quote(args[i++]));
}

async function convert(file) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(join(SRC, file));
  const lines = ['# language: vi', `# Sinh tự động từ ${SRC}/${file}. Đừng sửa file này, sửa file Excel.`, `Tính năng: ${basename(file, '.xlsx')}`];
  wb.eachSheet((ws) => {
    if (ws.name.startsWith('_')) return;
    lines.push('', `  Kịch bản: ${ws.name}`);
    ws.eachRow((row, n) => {
      if (n === 1) return; // dòng tiêu đề
      const [action, target, value] = [2, 3, 4].map((c) => text(row.getCell(c)));
      if (!action) return;
      const where = `${file} / sheet "${ws.name}" / dòng ${n}`;
      lines.push(`    * ${rowToStep(action, [target, value].filter(Boolean), where)}`);
    });
  });
  writeFileSync(join(OUT, basename(file, '.xlsx') + '.feature'), lines.join('\n') + '\n');
}

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
for (const f of readdirSync(SRC).filter((f) => f.endsWith('.xlsx') && !f.startsWith('~$'))) await convert(f);
