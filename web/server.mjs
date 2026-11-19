// Web cho QC: chọn dự án + môi trường, tải file mẫu, upload Excel/Gherkin, soạn Gherkin, bấm Chạy, xem báo cáo và lịch sử. Không cần git/npm.
// Chạy: WEB_PASSWORD=... node web/server.mjs  (hoặc docker compose up). Mật khẩu Odoo lấy từ .env, QC không phải nhập.
import { rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { sessionOf } from './lib/auth.mjs';
import { DIR as AI_FIX_DIR } from './lib/ai-fix.mjs';
import { PORT, ROOT, RUNS } from './lib/config.mjs';
import { json, sameOriginWrite, send } from './lib/http.mjs';
import { Invalid } from './lib/projects.mjs';
import { qcPath } from './lib/cases.mjs';
import { listRuns, writeMeta } from './lib/runs.mjs';
import { tickSchedules } from './lib/runner.mjs';
import { store } from './lib/store.mjs';
import * as admin from './routes/admin.mjs';
import * as ai from './routes/ai.mjs';
import * as auth from './routes/auth.mjs';
import * as chat from './routes/chat.mjs';
import * as cases from './routes/cases.mjs';
import * as runs from './routes/runs.mjs';
import * as statics from './routes/static.mjs';

// Mỗi nhóm route kiểm tra method + đường dẫn của mình; nhóm nào đã trả lời (res.headersSent) thì dừng, không nhóm nào thì 404.
const groups = [statics, runs, admin, ai, chat, cases];
// Route ghi thật sự dùng môi trường đang chọn; dừng việc/lần chạy, chat, cấu hình dự án, ticket... chỉ cần dự án
const ENV_WRITE = new Set(['/api/run', '/api/check', '/api/autofill', '/api/suggest', '/api/upload', '/api/template/use', '/api/save', '/api/ai', '/api/ai/fix', '/api/generate', '/api/chat']);

const server = createServer(async (req, res) => {
  let url, p;
  try {
    url = new URL(req.url, 'http://x');
    p = decodeURIComponent(url.pathname);
  } catch {
    return json(res, { errors: ['URL không hợp lệ'] }, 400);
  }
  const q = (k) => url.searchParams.get(k);
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('x-frame-options', 'SAMEORIGIN'); // chỉ trang của chính web này được nhúng (cửa sổ Chat AI nổi); trang web khác không nhúng được
  res.setHeader('content-security-policy', "frame-ancestors 'self'"); // shortcut: chưa có CSP script/style vì các trang còn script inline; làm khi bỏ inline
  res.setHeader('referrer-policy', 'same-origin');
  if (!sameOriginWrite(req)) return json(res, { errors: ['Yêu cầu đến từ trang khác nên bị từ chối'] }, 403);
  try {
    const session = sessionOf(req);
    await auth.handle({ req, res, p, session });
    if (res.headersSent) return;
    if (!session) {
      // trang HTML thì chuyển sang trang đăng nhập, API thì báo 401 để trang tự chuyển
      if (req.method === 'GET' && !p.startsWith('/api/')) return res.writeHead(302, { location: `/login?next=${encodeURIComponent(req.url)}` }).end();
      return json(res, { errors: ['Phiên đăng nhập đã hết, hãy đăng nhập lại'] }, 401);
    }
    const { role } = session;
    // Dự án + môi trường đang chọn (trình duyệt gửi x-project, x-env); không hợp lệ thì lấy cái đầu tiên được phép
    const visible = store.visible(role, session.user);
    const ids = visible.map((x) => x.id);
    const wantProject = req.headers['x-project'] ?? '';
    const wantEnv = req.headers['x-env'] ?? '';
    const pickedProject = visible.find((x) => x.id === wantProject);
    const project = pickedProject ?? visible[0] ?? null;
    const env = project?.envs.find((x) => x.id === wantEnv) ?? project?.envs[0] ?? null;
    // Tab cũ còn giữ dự án/môi trường đã bị xoá hoặc thu quyền: thao tác ghi phải báo lỗi, không lặng lẽ ghi sang target đầu tiên.
    // GET vẫn fallback để mở trang; đăng nhập/ra, tạo dự án và quản lý tài khoản không phụ thuộc dự án đang chọn.
    const noProjectWrite = p === '/api/admin/projects' || p.startsWith('/api/admin/users');
    const usesEnv = ENV_WRITE.has(p) && !(p === '/api/run' && q('retry')); // chạy lại lỗi dùng môi trường của lần chạy cũ
    if (req.method !== 'GET' && !noProjectWrite && ((wantProject && !pickedProject) || (usesEnv && wantEnv && !project?.envs.some((x) => x.id === wantEnv)))) {
      return json(res, { errors: ['Dự án hoặc môi trường đang chọn không còn (đã xoá hoặc bị thu quyền). Tải lại trang.'] }, 409);
    }
    const conn = store.conn(env);
    const qc = (rel) => qcPath(rel, project ? [project.id] : []);
    const noProject = () => json(res, { errors: ['Tài khoản chưa được giao dự án nào, nhờ admin thêm vào dự án'] }, 400);
    const ctx = { req, res, url, p, q, session, role, visible, ids, project, env, conn, qc, noProject };
    for (const g of groups) {
      await g.handle(ctx);
      if (res.headersSent) return;
    }
    send(res, 404, 'Không tìm thấy');
  } catch (e) {
    if (e instanceof Invalid) return json(res, { errors: [e.message] }, 400);
    console.error(e.expose ? e.message : (e.code || 'Lỗi máy chủ'));
    json(res, { errors: [e.expose ? e.message : 'Lỗi máy chủ, nhờ admin xem log'] }, e.status || 500);
  }
});

// Lần chạy bị ngắt giữa chừng (server tắt) thì đánh dấu lỗi
const interruptedNote = 'Server khởi động lại khi đang chạy';
for (const { progress, ...m } of listRuns(undefined, Infinity, true)) {
  if (m.internal) rmSync(join(RUNS, m.id), { recursive: true, force: true }); // lần chạy thử của AI sửa và chạy thử: dở dang thì bỏ luôn
  else if (m.status === 'running') writeMeta(m.id, { ...m, status: 'failed', note: interruptedNote });
}
rmSync(join(ROOT, AI_FIX_DIR), { recursive: true, force: true }); // file nháp chạy thử còn sót sẽ làm bước chuẩn bị test của mọi lần chạy sau bị lỗi
for (const p of store.db.projects) for (const s of p.schedules ?? []) {
  if (s.last?.status === 'running') store.markSchedule(p.id, s.id, { last: { ...s.last, at: new Date().toISOString(), status: 'failed', note: interruptedNote } });
}
// lỗi trong lịch (đĩa đầy, file bị xoá giữa chừng...) chỉ ghi log: ném ra khỏi setInterval là tắt cả server
setInterval(() => { try { tickSchedules(); } catch (e) { console.error(e); } }, 30_000);
server.listen(PORT, () => console.log(`Web QC: http://localhost:${PORT}`));
