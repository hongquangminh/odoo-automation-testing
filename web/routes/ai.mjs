// AI: kiểm tra kịch bản và sinh kịch bản từ tài liệu.
import { existsSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { aiGenerateAll, readSource } from '../lib/ai-generate.mjs';
import { getJob, hashText, lastReview, listJobs, startJob, stopJob, waitJob } from '../lib/ai-jobs.mjs';
import { aiReady, aiReview, aiReviewParts, diffScenarios } from '../lib/ai-review.mjs';
import { asGherkin } from '../lib/cases.mjs';
import { ROOT } from '../lib/config.mjs';
import { json, readBody } from '../lib/http.mjs';
import { labelHint, labelWarnings, menuPaths } from '../lib/odoo-labels.mjs';
import { sendNotify } from '../lib/schedule.mjs';
import { aiOf, store } from '../lib/store.mjs';

// AI kiểm tra và sinh kịch bản chạy thành "việc" nền có lưu lịch sử (lib/ai-jobs.mjs). Request giữ tối đa WAIT_MS: xong sớm thì trả kết quả luôn,
// chưa xong thì trả { pending: id, done, total } để trang hỏi lại (api/job?id=) hoặc xem sau ở trang Việc AI. Cloudflare 524 khi một request mở quá 100 giây.
const WAIT_MS = 25_000;
const KIND = { generate: 'Sinh kịch bản', review: 'AI kiểm tra' };

/** Việc chạy lâu (QC có thể đã đóng trang) xong thì báo qua kênh thông báo của dự án nếu có cấu hình */
function notifyDone(project, kind, file, by, result, id) {
  const cfg = store.notifyConf(project);
  const link = cfg.baseUrl ? `\nXem kết quả: ${cfg.baseUrl}/ai-jobs?job=${id}` : '';
  const text = `${result.errors ? '❌' : '✅'} ${KIND[kind]} ${result.errors ? 'lỗi' : 'xong'} · ${project.name} · ${file} (${by})\n${result.errors ? result.errors[0] : result.summary}${link}`;
  sendNotify(cfg, text).then((r) => r.filter((x) => !x.ok).forEach((x) => console.error(`Gửi ${x.channel} lỗi: ${x.message}`)));
}

async function startAi(res, { kind, project, session, file, path, input, work }) {
  const { id, done } = startJob({ kind, projectId: project.id, by: session.user, file, path, input, work });
  const r = await Promise.race([done, new Promise((ok) => setTimeout(ok, WAIT_MS))]);
  if (r) return json(res, r);
  done.then((result) => notifyDone(project, kind, file, session.user, result, id));
  return json(res, { pending: id, ...progressOf(getJob(id, project.id)) });
}
const progressOf = (m) => ({ done: m?.done ?? 0, total: m?.total ?? 1 });

export async function handle({ req, res, p, q, project, session, conn, qc, noProject }) {
  if (req.method === 'GET' && p === '/api/jobs') return json(res, { jobs: project ? listJobs(project.id) : [] });
  if (req.method === 'GET' && p === '/api/job') {
    const m = project && getJob(q('id'), project.id);
    if (!m) return json(res, { errors: ['Không tìm thấy việc AI này (đã quá 14 ngày hoặc thuộc dự án khác).'] }, 404);
    if (m.status === 'running') {
      const r = await waitJob(m.id, WAIT_MS);
      return json(res, r ?? { pending: m.id, ...progressOf(m) });
    }
    return json(res, m.result);
  }
  // Quay lại trang kịch bản: lấy lại kết quả AI kiểm tra gần nhất (của file path, hoặc của cả dự án nếu bỏ trống) để không phải chọn lại ở "Việc AI"
  if (req.method === 'GET' && p === '/api/ai/last') {
    const path = q('path') ? qc(q('path')) : '';
    const m = project && (path || !q('path')) && lastReview(project.id, path);
    if (!m) return json(res, {});
    let cur; // nội dung file hiện tại (Excel không đọc ở đây: không có nút áp dụng cho Excel)
    if (!m.path.endsWith('.xlsx')) { try { cur = readFileSync(join(ROOT, m.path), 'utf8'); } catch { return json(res, {}); } } // file đã bị xoá thì không còn gì để áp dụng
    const { result, ...job } = m;
    const applied = !!cur && cur === result?.suggestion; // bản đã lưu trùng bản AI sửa: đã áp dụng xong
    const stale = cur !== undefined && (!m.inputHash || hashText(cur) !== m.inputHash);
    return json(res, { job: { ...job, stale, applied }, result });
  }
  if (req.method === 'POST' && p === '/api/job/stop') {
    const m = project && getJob(q('id'), project.id);
    return json(res, m && stopJob(m.id) ? { ok: true } : { errors: ['Việc này không còn chạy.'] });
  }
  if (req.method === 'POST' && p === '/api/ai') {
    if (!project) return noProject();
    const ai = aiOf(project);
    if (!aiReady(ai)) return json(res, { errors: ['Chưa bật AI kiểm tra: admin cần nhập API key trong trang Cấu hình dự án'] }, 400);
    // kịch bản đang soạn (gửi kèm nội dung) hoặc file đã lưu (?path=)
    const path = qc(q('path'));
    const body = (await readBody(req)).toString('utf8');
    if (!body && !(path && existsSync(join(ROOT, path)))) return json(res, { errors: ['Không có kịch bản để kiểm tra'] }, 400);
    const file = basename(path || q('path') || 'kịch bản');
    const fix = q('fix') === '1'; // QC bấm "Nhờ AI sửa" sau khi nhận xét chỉ có góp ý
    let text;
    try { text = body || asGherkin(path); } catch (e) { return json(res, { errors: [`Không đọc được ${file}: ${e.message}`] }, 400); }
    return startAi(res, { kind: 'review', project, session, file, path: path || undefined, input: text, work: async (h) => {
      const check = (t) => labelWarnings(conn, t, file);
      const r = await aiReviewParts(text, async (t) => aiReview(t, file, ai, { hint: await labelHint(conn, t), warnings: await check(t), verify: check, fix }), file, h);
      return { ...r, file, fix, changes: r.suggestion ? diffScenarios(text, r.suggestion) : undefined };
    } });
  }
  if (req.method === 'POST' && p === '/api/generate') {
    if (!project) return noProject();
    const ai = aiOf(project);
    if (!aiReady(ai)) return json(res, { errors: ['Chưa bật AI: admin cần nhập API key trong trang Cấu hình dự án'] }, 400);
    const file = basename(String(q('name') || 'test-case.txt'));
    let source;
    try { source = await readSource(file, await readBody(req)); } catch (e) { return json(res, { errors: [e.message] }, 400); }
    return startAi(res, { kind: 'generate', project, session, file, work: async (h) => {
      // chưa nối được Odoo thì vẫn sinh, chỉ thiếu danh sách menu thật
      const menus = await menuPaths(conn).catch(() => []);
      const labels = async (f) => ({ hint: await labelHint(conn, f), warnings: await labelWarnings(conn, f, file) });
      return { ...(await aiGenerateAll({ source, name: file, ai, menus, roles: conn.odooRoles?.length > 1 ? conn.odooRoles.map(({ name, slug }) => ({ name, slug })) : [], labels, ...h })), file, menusKnown: menus.length > 0 };
    } });
  }
}
