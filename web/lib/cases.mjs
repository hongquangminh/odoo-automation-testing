// Kịch bản QC trên đĩa: đường dẫn được phép, danh sách, chuyển Excel → Gherkin, kiểm tra, lưu.
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, normalize } from 'node:path';
import { promisify } from 'node:util';
import { checkFeature } from '../../scripts/check-feature.mjs';
import { ROOT, RUNS } from './config.mjs';
import { labelWarnings } from './odoo-labels.mjs';
import { caseInfo } from './results.mjs';

const execFileAsync = promisify(execFile);
const MAX_CONVERT = 3;
let convertRunning = 0;
const convertWait = [];
const withConvertSlot = async (fn) => {
  await new Promise((ok) => {
    const go = () => { convertRunning++; ok(); };
    convertRunning < MAX_CONVERT ? go() : convertWait.push(go);
  });
  try { return await fn(); }
  finally { convertRunning--; convertWait.shift()?.(); }
};

let spawnCount = 0;
export const __getSpawnCount = () => spawnCount;
export const __resetSpawnCount = () => { spawnCount = 0; };

async function runExcelToFeature(filePath, pipe) {
  return withConvertSlot(async () => {
    spawnCount++;
    try {
      const opts = { cwd: ROOT, encoding: 'utf8', ...(pipe ? { stdio: 'pipe' } : {}) };
      const { stdout } = await execFileAsync('node', ['scripts/excel-to-feature.mjs', filePath], opts);
      return stdout;
    } catch (e) {
      e.stderr = e.stderr ?? e.stdout ?? '';
      throw e;
    }
  });
}

const gherkinByFile = new Map(); // path → { mtimeMs, size, text }

/** Đường dẫn kịch bản QC được phép (tính từ thư mục gốc): testcases/<dự án>/<tên>.xlsx hoặc features/<dự án>/**.feature, <dự án> phải nằm trong `ids`. Chặn ../ và file sinh tự động. */
export function qcPath(rel, ids) {
  const p = normalize(String(rel || '')).replaceAll('\\', '/');
  const parts = p.split('/');
  if (parts.some((s) => !s || s.startsWith('.') || s.startsWith('~$')) || !ids.includes(parts[1])) return null;
  if (parts.length === 3 && parts[0] === 'testcases' && p.endsWith('.xlsx')) return p;
  if (parts.length >= 3 && parts[0] === 'features' && p.endsWith('.feature')) return p;
  return null;
}
const walk = (dir) => (existsSync(join(ROOT, dir)) ? readdirSync(join(ROOT, dir), { recursive: true }).map((f) => `${dir}/${f.replaceAll('\\', '/')}`) : []);
const infoCache = new Map(); // path → { mtime, tags, app, suite }; Excel phải chuyển đổi mới đọc được nên chỉ đọc lại khi file đổi
async function info(path, mtime) {
  const hit = infoCache.get(path);
  if (hit?.mtime === +mtime) return hit;
  let i = { tags: [], app: 'Khác', suite: '', count: 0 };
  try { i = caseInfo(await asGherkin(path)); } catch {}
  infoCache.set(path, { ...i, mtime: +mtime });
  return i;
}
export const listCases = async (id) => {
  const paths = [...walk(`testcases/${id}`), ...walk(`features/${id}`)].filter((f) => qcPath(f, [id])).sort();
  const out = [];
  for (const path of paths) {
    const mtime = statSync(join(ROOT, path)).mtime;
    const { tags, app, suite, count } = await info(path, mtime);
    out.push({ path, mtime, tags, app, suite, count });
  }
  return out;
};

/** Nội dung Gherkin của kịch bản (Excel thì chuyển đổi) để gửi AI */
export const asGherkin = async (path) => {
  if (!path.endsWith('.xlsx')) return readFileSync(join(ROOT, path), 'utf8');
  const full = join(ROOT, path);
  const { mtimeMs, size } = statSync(full);
  const hit = gherkinByFile.get(path);
  if (hit && hit.mtimeMs === mtimeMs && hit.size === size) return hit.text;
  const text = await runExcelToFeature(full, false);
  gherkinByFile.set(path, { mtimeMs, size, text });
  return text;
};

/** @id đã dùng ở file khác cùng dự án: ghép kịch bản giữa các lần chạy theo ID nên trùng là so sánh/ticket bị gộp nhầm 2 kịch bản */
async function idConflicts(path, text) {
  const ids = caseInfo(text).tags.filter((t) => t.startsWith('id:'));
  if (!ids.length) return [];
  const others = (await listCases(path.split('/')[1])).filter((c) => c.path !== path);
  return ids.flatMap((id) => others.filter((c) => c.tags.includes(id)).map((c) => `${basename(path)}: @${id} đã dùng ở ${c.path}, mỗi kịch bản cần ID riêng trong cả dự án`));
}
const checkAll = async (path, text) => { const errors = checkFeature(text, basename(path)); return errors.length ? errors : await idConflicts(path, text); };

/** Chuyển file thành Gherkin và kiểm tra; trả { errors (rỗng = hợp lệ), text } */
export async function convert(path, buf) {
  if (path.endsWith('.feature')) { const text = buf.toString('utf8'); return { errors: await checkAll(path, text), text }; }
  const tmp = join(RUNS, `.check-${process.hrtime.bigint()}.xlsx`);
  writeFileSync(tmp, buf);
  try {
    const text = await runExcelToFeature(tmp, true);
    return { errors: await checkAll(path, text), text }; // bước đã kiểm khi chuyển; check lại để bắt luật cấp file như @id trùng giữa các sheet và với file khác
  } catch (e) {
    const msg = /^\w*Error: (.+ \/ sheet .+)$/m.exec(String(e.stderr))?.[1] || 'File không phải Excel .xlsx hoặc bị hỏng';
    return { errors: [msg.replaceAll(basename(tmp), basename(path))], text: '' };
  } finally {
    unlinkSync(tmp);
  }
}
export const check = async (path, buf) => (await convert(path, buf)).errors;
/** Lưu nếu hợp lệ; cảnh báo nhãn không thấy trên Odoo không chặn lưu */
export async function save(path, buf, conn) {
  const errors = await check(path, buf);
  if (errors.length) return { errors, warnings: [] };
  mkdirSync(dirname(join(ROOT, path)), { recursive: true });
  writeFileSync(join(ROOT, path) + '.tmp', buf);
  renameSync(join(ROOT, path) + '.tmp', join(ROOT, path));
  gherkinByFile.delete(path);
  infoCache.delete(path);
  return { errors, warnings: await labelWarnings(conn, await asGherkin(path), basename(path)) };
}