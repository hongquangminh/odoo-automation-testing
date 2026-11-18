// Kịch bản QC trên đĩa: đường dẫn được phép, danh sách, chuyển Excel → Gherkin, kiểm tra, lưu.
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, normalize } from 'node:path';
import { promisify } from 'node:util';
import { checkFeature } from '../../scripts/check-feature.mjs';
import { ROOT, RUNS } from './config.mjs';
import { labelWarnings } from './odoo-labels.mjs';
import { caseInfo } from './results.mjs';
import { current } from './runner.mjs';
import { templatePayload } from './templates.mjs';

const execFileAsync = promisify(execFile);
let spawnCount = 0;
export const __getSpawnCount = () => spawnCount;
export const __resetSpawnCount = () => { spawnCount = 0; };

async function runExcelToFeature(filePath, pipe) {
  spawnCount++;
  const opts = { cwd: ROOT, encoding: 'utf8', ...(pipe ? { stdio: 'pipe' } : {}) };
  try {
    const { stdout } = await execFileAsync('node', ['scripts/excel-to-feature.mjs', filePath], opts);
    return stdout;
  } catch (e) {
    e.stderr = e.stderr ?? e.stdout ?? '';
    throw e;
  }
}

const gherkinByFile = new Map(); // path → { mtimeMs, size, text }
const gherkinBusy = new Map(); // path|sig → Promise
const saveQueue = new Map(); // projectId → Promise
export const SAVE_BUSY = 'Đang chạy test, đợi chạy xong rồi thử lại';

const fileSig = (st) => `${st.mtimeMs}|${st.size}`;
const withSave = (projectId, fn) => {
  const prev = saveQueue.get(projectId) ?? Promise.resolve();
  const job = prev.then(fn, fn);
  saveQueue.set(projectId, job);
  return job.finally(() => { if (saveQueue.get(projectId) === job) saveQueue.delete(projectId); });
};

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
const infoCache = new Map(); // path → { sig, tags, app, suite }
async function info(path, sig) {
  const hit = infoCache.get(path);
  if (hit?.sig === sig) return hit;
  try {
    const i = caseInfo(await asGherkin(path));
    const st = statSync(join(ROOT, path));
    const nowSig = fileSig(st);
    if (nowSig !== sig) return { tags: [], app: 'Khác', suite: '', count: 0 };
    const row = { ...i, sig: nowSig };
    infoCache.set(path, row);
    return row;
  } catch {
    return { tags: [], app: 'Khác', suite: '', count: 0 };
  }
}
let listHook;
export const __listHook = (fn) => { listHook = fn; };
export const listCases = async (id) => {
  if (listHook) await listHook(id);
  const paths = [...walk(`testcases/${id}`), ...walk(`features/${id}`)].filter((f) => qcPath(f, [id])).sort();
  const out = [];
  for (const path of paths) {
    let st;
    try { st = statSync(join(ROOT, path)); } catch (e) { if (e.code === 'ENOENT') continue; throw e; }
    const sig = fileSig(st);
    const { tags, app, suite, count } = await info(path, sig);
    out.push({ path, mtime: st.mtime, tags, app, suite, count });
  }
  return out;
};

/** Nội dung Gherkin của kịch bản (Excel thì chuyển đổi) để gửi AI */
export const asGherkin = async (path) => {
  if (!path.endsWith('.xlsx')) return readFileSync(join(ROOT, path), 'utf8');
  const full = join(ROOT, path);
  const st = statSync(full);
  const sig = fileSig(st);
  const hit = gherkinByFile.get(path);
  if (hit && `${hit.mtimeMs}|${hit.size}` === sig) return hit.text;
  const busyKey = `${path}|${sig}`;
  if (gherkinBusy.has(busyKey)) return gherkinBusy.get(busyKey);
  const task = runExcelToFeature(full, false).then((text) => {
    try {
      const now = statSync(full);
      if (fileSig(now) === sig) gherkinByFile.set(path, { mtimeMs: now.mtimeMs, size: now.size, text });
    } catch (e) { if (e.code !== 'ENOENT') throw e; }
    return text;
  }).finally(() => gherkinBusy.delete(busyKey));
  gherkinBusy.set(busyKey, task);
  return task;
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

async function writeCase(path, buf) {
  const errors = await check(path, buf);
  if (errors.length) return { errors, warnings: [] };
  mkdirSync(dirname(join(ROOT, path)), { recursive: true });
  writeFileSync(join(ROOT, path) + '.tmp', buf);
  renameSync(join(ROOT, path) + '.tmp', join(ROOT, path));
  gherkinByFile.delete(path);
  infoCache.delete(path);
  const name = basename(path);
  const text = path.endsWith('.xlsx') ? await asGherkin(path) : buf.toString('utf8');
  return { errors: [], warnings: [], path, name, text };
}

/** Lưu nếu hợp lệ; cảnh báo nhãn không thấy trên Odoo không chặn lưu */
export async function save(path, buf, conn) {
  const projectId = path.split('/')[1];
  const locked = await withSave(projectId, async () => {
    if (current.id) return { busy: true };
    return writeCase(path, buf);
  });
  if (locked.busy) return { errors: [SAVE_BUSY], warnings: [] };
  if (locked.errors?.length) return locked;
  return { errors: [], warnings: await labelWarnings(conn, locked.text, locked.name) };
}

/** Chép bộ mẫu: chọn tên đích trong hàng đợi lưu để hai lần dùng cùng mẫu không đè nhau */
export async function saveTemplate(root, templateId, projectId, conn, data = {}) {
  const locked = await withSave(projectId, async () => {
    if (current.id) return { busy: true };
    const t = templatePayload(root, templateId, projectId, (f) => existsSync(join(ROOT, f)), data);
    if (!t) return { errors: ['Không có bộ mẫu này'], warnings: [] };
    const w = await writeCase(t.path, Buffer.from(t.text));
    if (w.errors?.length) return w;
    return { ...w, path: t.path, replaced: t.replaced };
  });
  if (locked.busy) return { errors: [SAVE_BUSY], warnings: [] };
  if (locked.errors?.length) return locked;
  return { errors: [], warnings: await labelWarnings(conn, locked.text, locked.name), path: locked.path, replaced: locked.replaced };
}