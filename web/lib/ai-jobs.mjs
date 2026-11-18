// Việc AI chạy nền trên máy chủ và lưu lịch sử: đóng trang vẫn chạy tiếp, quay lại xem kết quả ở trang "Việc AI".
// Mỗi việc là một file runs/ai-jobs/<id>.json (nằm trong volume runs nên không mất khi deploy).
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { RUNS } from './config.mjs';

const DIR = process.env.QC_AI_JOBS_DIR || join(RUNS, 'ai-jobs'); // biến môi trường chỉ để test không ghi vào runs/ thật
const KEEP_MS = 14 * 24 * 3600_000;
mkdirSync(DIR, { recursive: true });
const live = new Map(); // id → { meta, done: Promise, stop: boolean }; shortcut: chỉ 1 máy chủ, chưa tiếp tục việc đang dở sau khi khởi động lại
const diskCache = new Map(); // id → { mtimeMs, size, meta }; shortcut: chưa theo inode/ctime, thay file ngoài tiến trình cùng size có thể giữ bản cũ đến khi save/purge
let diskReadCount = 0;
export const __getReadCount = () => diskReadCount;
export const __resetReadCount = () => { diskReadCount = 0; };

const file = (id) => join(DIR, `${id}.json`);
const dropCache = (id) => diskCache.delete(id);
const save = (meta) => { writeFileSync(`${file(meta.id)}.tmp`, JSON.stringify(meta)); renameSync(`${file(meta.id)}.tmp`, file(meta.id)); dropCache(meta.id); };
const read = (id) => {
  if (live.has(id)) return live.get(id).meta;
  const f = file(id);
  try {
    const st = statSync(f);
    const sig = `${st.mtimeMs}|${st.size}`;
    const hit = diskCache.get(id);
    if (hit?.sig === sig) {
      if (Date.now() - Date.parse(hit.meta.startedAt) > KEEP_MS) { rmSync(f, { force: true }); dropCache(id); return undefined; }
      return hit.meta;
    }
    diskReadCount++;
    const m = JSON.parse(readFileSync(f, 'utf8'));
    // Máy chủ có thể chạy nhiều tuần: dọn cả khi đọc lịch sử, không chỉ lúc khởi động; việc còn chạy giữ trong live.
    if (Date.now() - Date.parse(m.startedAt) > KEEP_MS) { rmSync(f, { force: true }); dropCache(id); return undefined; }
    diskCache.set(id, { sig, meta: m });
    return m;
  } catch { return undefined; }
};
const ids = () => readdirSync(DIR).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5));

// Khởi động: việc đang chạy dở của lần chạy trước thì đánh dấu lỗi, việc quá cũ thì xoá
for (const id of ids()) {
  const m = read(id);
  if (!m) continue;
  if (m.status === 'running') save({ ...m, status: 'error', finishedAt: new Date().toISOString(), result: { errors: ['Máy chủ khởi động lại khi việc này đang chạy. Hãy chạy lại.'] } });
}

/**
 * input: nội dung được gửi cho AI, chỉ để sau này biết kịch bản đã đổi chưa (lưu dấu vân tay, không lưu nội dung)
 * @param {{ kind: 'generate'|'review'|'fix', projectId: string, by: string, file: string, path?: string, input?: string, work: (h: { progress: (done: number, total: number, info?: object) => void, stopped: () => boolean, signal: AbortSignal }) => Promise<object> }} o
 * progress(done, total, info): info (tuỳ chọn) là chi tiết tiến độ để trang hiển thị; signal bị huỷ khi bấm Dừng để việc đang gọi AI dừng ngay
 * work trả về kết quả (object gửi cho trang) hoặc ném lỗi; lỗi thành { errors: [...] }
 */
export const hashText = (t) => createHash('sha1').update(t).digest('hex');
export function startJob({ kind, projectId, by, file: name, path, input, work }) {
  const meta = { id: randomUUID(), kind, projectId, by, file: name, path, inputHash: input === undefined ? undefined : hashText(input), status: 'running', startedAt: new Date().toISOString(), done: 0, total: 1 };
  const job = { meta, stop: false, purged: false, abort: new AbortController() };
  save(meta);
  job.done = work({
    progress: (done, total, info) => { meta.done = done; meta.total = total; if (info) meta.info = info; if (!job.purged) save(meta); },
    stopped: () => job.stop,
    signal: job.abort.signal,
  }).then((r) => r, (e) => {
    if (job.stop) return { errors: ['Đã dừng theo yêu cầu, chưa có phần nào xong'] };
    console.error(e);
    if (e.status === 401) return { errors: ['API key AI không đúng, admin kiểm tra lại trong trang Cấu hình'] };
    const m = e?.message;
    if (m && m.length <= 120 && !/[\x00]|PASSWORD|SECRET|Bearer\s+\S{8,}/i.test(m)) return { errors: [`AI lỗi: ${m}`] };
    return { errors: [`AI lỗi${e.status ? ` (HTTP ${e.status})` : ''}`] };
  })
    .then((result) => {
      delete meta.info; // chi tiết tiến độ chỉ có nghĩa khi đang chạy
      Object.assign(meta, { status: result.errors ? 'error' : 'done', finishedAt: new Date().toISOString(), result });
      if (!job.purged) save(meta); // dự án đã bị xoá trong lúc chạy: không ghi lại file
      live.delete(meta.id);
      return result;
    });
  live.set(meta.id, job);
  return { id: meta.id, done: job.done };
}

/** Xoá lịch sử việc AI của dự án (khi xoá dự án): id dự án có thể được dùng lại cho dự án mới, không để người khác thấy kết quả cũ. Việc đang chạy được dừng và không ghi lại */
export function purgeJobs(projectId) {
  for (const id of ids()) {
    const j = live.get(id);
    if ((j?.meta ?? read(id))?.projectId !== projectId) continue;
    if (j) { j.stop = true; j.purged = true; j.abort.abort(); live.delete(id); }
    dropCache(id);
    rmSync(file(id), { force: true });
  }
}

/** Việc của dự án (id lạ hoặc dự án khác → undefined); đang chạy thì lấy bản trong bộ nhớ để có tiến độ mới nhất */
export const getJob = (id, projectId) => {
  const m = live.get(id)?.meta ?? read(String(id).replace(/[^\w-]/g, ''));
  return m?.projectId === projectId ? m : undefined;
};
/** Chờ việc xong tối đa ms; trả kết quả hoặc undefined nếu còn chạy */
export const waitJob = (id, ms) => Promise.race([live.get(id)?.done, new Promise((ok) => setTimeout(ok, ms))]);
export const stopJob = (id) => { const j = live.get(id); if (j) { j.stop = true; j.abort.abort(); } return !!j; };
/** Lịch sử của dự án, mới nhất trước, không kèm kết quả (nặng) */
export const listJobs = (projectId, limit = 50) => ids().map((id) => live.get(id)?.meta ?? read(id)).filter((m) => m?.projectId === projectId)
  .sort((a, b) => b.startedAt.localeCompare(a.startedAt)).slice(0, limit)
  .map(({ result, ...m }) => ({ ...m, summary: result?.summary ?? result?.errors?.[0] ?? '' }));
/** Việc AI kiểm tra hoặc AI sửa và chạy thử gần nhất (đang chạy hoặc đã xong, bỏ qua việc lỗi) của dự án trong 14 ngày; path rỗng = bất kỳ file nào. Trả kèm kết quả */
export const lastReview = (projectId, path) => ids().map((id) => live.get(id)?.meta ?? read(id))
  .filter((m) => (m?.kind === 'review' || m?.kind === 'fix') && m.projectId === projectId && m.path && (!path || m.path === path) && m.status !== 'error' && Date.now() - Date.parse(m.startedAt) < KEEP_MS)
  .sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0];
