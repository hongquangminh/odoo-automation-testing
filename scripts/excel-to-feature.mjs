// Chuyển mỗi file testcases/**/*.xlsx (web: testcases/<dự án>/) thành 1 file .feature trong features/_excel/ (giữ thư mục con) (mỗi sheet = 1 kịch bản) để chạy chung bộ từ khóa với Gherkin.
// Sheet có tên bắt đầu bằng "_" (vd _TuKhoa) bị bỏ qua.
// Truyền đường dẫn file (node scripts/excel-to-feature.mjs a.xlsx) thì chỉ kiểm tra file đó và in nội dung Gherkin ra màn hình, không ghi file.
import ExcelJS from 'exceljs';
import { readFileSync, readdirSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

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

async function convert(path) {
  const file = basename(path);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(path);
  const lines = ['# language: vi', `# Sinh tự động từ ${path.startsWith(SRC + '/') ? path : `${SRC}/${file}`}. Đừng sửa file này, sửa file Excel.`, `Tính năng: ${basename(file, '.xlsx')}`];
  wb.eachSheet((ws) => {
    if (ws.name.startsWith('_')) return;
    const tags = [];
    const steps = [];
    ws.eachRow((row, n) => {
      if (n === 1) return; // dòng tiêu đề
      const [action, target, value] = [2, 3, 4].map((c) => text(row.getCell(c)));
      if (!action) return;
      // dòng "Tag": gắn nhãn cho kịch bản (vd smoke, hoi-quy) để chạy theo bộ
      if (action.toLowerCase() === 'tag') return tags.push(...`${target} ${value}`.split(/[\s,]+/).filter(Boolean).map((t) => '@' + t.replace(/^@/, '')));
      steps.push(`    * ${rowToStep(action, [target, value].filter(Boolean), `${file} / sheet "${ws.name}" / dòng ${n}`)}`);
    });
    lines.push('', ...(tags.length ? [`  ${tags.join(' ')}`] : []), `  Kịch bản: ${ws.name}`, ...steps);
  });
  return lines.join('\n') + '\n';
}

const check = process.argv.slice(2);
if (check.length) {
  for (const f of check) process.stdout.write(await convert(f));
  process.exit(0);
}
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
for (const f of readdirSync(SRC, { recursive: true }).filter((f) => f.endsWith('.xlsx') && !basename(f).startsWith('~$'))) {
  const out = join(OUT, f.replace(/\.xlsx$/, '.feature'));
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, await convert(join(SRC, f)));
}
