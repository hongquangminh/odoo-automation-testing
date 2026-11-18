// Dữ liệu các lần chạy trên đĩa (runs/<id>/meta.json): đọc, ghi, liệt kê, xoá theo dự án.
import { readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, RUNS } from './config.mjs';
import { listCases } from './cases.mjs';
import { purgeChats } from './ai-chat.mjs';
import { summarize } from './results.mjs';

export function readMeta(id) {
  try { return JSON.parse(readFileSync(join(RUNS, id, 'meta.json'), 'utf8')); } catch { return null; }
}
/** Ghi qua file tạm rồi đổi tên: server tắt giữa chừng không để lại meta.json dở (readMeta trả null, lần chạy biến khỏi lịch sử) */
export function writeMeta(id, meta) { const f = join(RUNS, id, 'meta.json'); writeFileSync(f + '.tmp', JSON.stringify(meta)); renameSync(f + '.tmp', f); }
/** Lịch sử chạy của 1 dự án (mới nhất trước, mặc định tối đa 50); không truyền id thì lấy của mọi dự án. Lần chạy nội bộ của "AI sửa và chạy thử" bị ẩn trừ khi `withInternal` */
export function listRuns(projectId, limit = 50, withInternal = false) {
  const out = [];
  for (const d of readdirSync(RUNS).sort().reverse()) {
    const m = readMeta(d);
    if (!m || (projectId && m.projectId !== projectId) || (m.internal && !withInternal)) continue;
    out.push(withTests(m));
    if (out.length === limit) break;
  }
  return out;
}
const readProgress = (id) => { try { return JSON.parse(readFileSync(join(RUNS, id, 'progress.json'), 'utf8')); } catch { return null; } }; // do web/lib/progress-reporter.mjs ghi trong lúc chạy
export const withTests = (m) => (m.status === 'running' ? { ...m, progress: readProgress(m.id) } : m.tests ? m : withResults(m));
/** Lần chạy của dự án, lọc theo môi trường (null = tất cả) và khoảng thời gian [from, to) dạng ISO */
export const runsBetween = (projectId, envId, from, to) => listRuns(projectId, Infinity).filter((m) => (!envId || m.envId === envId) && (!from || m.startedAt >= from) && (!to || m.startedAt < to));
/** Phân hệ Odoo của file kịch bản trong 1 dự án */
export const appOf = async (projectId) => { const apps = Object.fromEntries((await listCases(projectId)).map((c) => [c.path, c.app])); return (file) => apps[file] || 'Khác'; };
/** Thêm kết quả theo kịch bản từ result.json; lần chạy cũ (trước khi có tính năng này) được bổ sung 1 lần */
export function withResults(meta) {
  const dir = join(RUNS, meta.id);
  try {
    const next = { ...meta, ...summarize(JSON.parse(readFileSync(join(dir, 'result.json'), 'utf8')), dir) };
    writeMeta(meta.id, next);
    return next;
  } catch {
    return meta; // không có result.json: lỗi trước khi chạy (vd kịch bản không chuyển được)
  }
}

/** Xoá dữ liệu trên đĩa của dự án (lịch sử chạy, kịch bản); cấu hình trong projects.json do store lo */
export function purge(id) {
  for (const d of readdirSync(RUNS)) if (readMeta(d)?.projectId === id) rmSync(join(RUNS, d), { recursive: true, force: true });
  purgeChats(id);
  for (const d of ['testcases', 'features', 'features/_excel']) rmSync(join(ROOT, d, id), { recursive: true, force: true });
}
