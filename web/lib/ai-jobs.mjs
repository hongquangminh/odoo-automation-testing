// Việc AI chạy nền trên máy chủ và lưu lịch sử: đóng trang vẫn chạy tiếp, quay lại xem kết quả ở trang "Việc AI".
// Mỗi việc là một file runs/ai-jobs/<id>.json (nằm trong volume runs nên không mất khi deploy).
import { randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { RUNS } from './config.mjs';

const DIR = process.env.QC_AI_JOBS_DIR || join(RUNS, 'ai-jobs'); // biến môi trường chỉ để test không ghi vào runs/ thật
const KEEP_MS = 14 * 24 * 3600_000;
mkdirSync(DIR, { recursive: true });
const live = new Map(); // id → { meta, done: Promise, stop: boolean }; shortcut: chỉ 1 máy chủ, chưa tiếp tục việc đang dở sau khi khởi động lại

const file = (id) => join(DIR, `${id}.json`);
const save = (meta) => { writeFileSync(`${file(meta.id)}.tmp`, JSON.stringify(meta)); renameSync(`${file(meta.id)}.tmp`, file(meta.id)); };
const read = (id) => { try { return JSON.parse(readFileSync(file(id), 'utf8')); } catch { return undefined; } };
const ids = () => readdirSync(DIR).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5));

// Khởi động: việc đang chạy dở của lần chạy trước thì đánh dấu lỗi, việc quá cũ thì xoá
for (const id of ids()) {
  const m = read(id);
  if (!m) continue;
  if (Date.now() - Date.parse(m.startedAt) > KEEP_MS) rmSync(file(id), { force: true });
  else if (m.status === 'running') save({ ...m, status: 'error', finishedAt: new Date().toISOString(), result: { errors: ['Máy chủ khởi động lại khi việc này đang chạy. Hãy chạy lại.'] } });
}

/**
 * @param {{ kind: 'generate'|'review', projectId: string, by: string, file: string, path?: string, work: (h: { progress: (done: number, total: number) => void, stopped: () => boolean }) => Promise<object> }} o
 * work trả về kết quả (object gửi cho trang) hoặc ném lỗi; lỗi thành { errors: [...] }
 */
export function startJob({ kind, projectId, by, file: name, path, work }) {
  const meta = { id: randomUUID(), kind, projectId, by, file: name, path, status: 'running', startedAt: new Date().toISOString(), done: 0, total: 1 };
  const job = { meta, stop: false };
  save(meta);
  job.done = work({
    progress: (done, total) => { meta.done = done; meta.total = total; save(meta); },
    stopped: () => job.stop,
  }).then((r) => r, (e) => { console.error(e); return { errors: [e.status === 401 ? 'API key AI không đúng, admin kiểm tra lại trong trang Cấu hình' : `AI lỗi: ${e.message}`] }; })
    .then((result) => {
      Object.assign(meta, { status: result.errors ? 'error' : 'done', finishedAt: new Date().toISOString(), result });
      save(meta);
      live.delete(meta.id);
      return result;
    });
  live.set(meta.id, job);
  return { id: meta.id, done: job.done };
}

/** Việc của dự án (id lạ hoặc dự án khác → undefined); đang chạy thì lấy bản trong bộ nhớ để có tiến độ mới nhất */
export const getJob = (id, projectId) => {
  const m = live.get(id)?.meta ?? read(String(id).replace(/[^\w-]/g, ''));
  return m?.projectId === projectId ? m : undefined;
};
/** Chờ việc xong tối đa ms; trả kết quả hoặc undefined nếu còn chạy */
export const waitJob = (id, ms) => Promise.race([live.get(id)?.done, new Promise((ok) => setTimeout(ok, ms))]);
export const stopJob = (id) => { const j = live.get(id); if (j) j.stop = true; return !!j; };
/** Lịch sử của dự án, mới nhất trước, không kèm kết quả (nặng) */
export const listJobs = (projectId, limit = 50) => ids().map((id) => live.get(id)?.meta ?? read(id)).filter((m) => m?.projectId === projectId)
  .sort((a, b) => b.startedAt.localeCompare(a.startedAt)).slice(0, limit)
  .map(({ result, ...m }) => ({ ...m, summary: result?.summary ?? result?.errors?.[0] ?? '' }));
