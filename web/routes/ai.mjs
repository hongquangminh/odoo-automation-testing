// AI: kiểm tra kịch bản và sinh kịch bản từ tài liệu.
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { basename, join } from 'node:path';
import { aiGenerate, MAX_SOURCE, readSource, splitSource } from '../lib/ai-generate.mjs';
import { aiReady, aiReview } from '../lib/ai-review.mjs';
import { asGherkin } from '../lib/cases.mjs';
import { ROOT } from '../lib/config.mjs';
import { json, readBody } from '../lib/http.mjs';
import { labelHint, labelWarnings, menuPaths } from '../lib/odoo-labels.mjs';
import { aiOf } from '../lib/store.mjs';

/**
 * Chạy việc AI rồi trả JSON. AI có thể mất hơn 100 giây; Cloudflare cắt (524, trang HTML) nếu chưa có phản hồi nào. Gửi header ngay và dấu cách giữ kết nối,
 * rồi JSON ở cuối (khoảng trắng đầu JSON vẫn hợp lệ). Vì đã gửi 200 nên lỗi nằm trong { errors } như các API khác.
 */
async function streamAi(res, what, work) {
  res.writeHead(200, { 'content-type': 'application/json' }).flushHeaders();
  const keepAlive = setInterval(() => res.write(' '), 15_000);
  try {
    res.end(JSON.stringify(await work()));
  } catch (e) {
    console.error(e);
    res.end(JSON.stringify({ errors: [e.status === 401 ? 'API key AI không đúng, admin kiểm tra lại trong trang Cấu hình' : `AI ${what} lỗi: ${e.message}`] }));
  } finally {
    clearInterval(keepAlive);
  }
}

// Sinh kịch bản: AI chạy nền, mỗi request giữ tối đa WAIT_MS rồi trả { pending: id } để trang hỏi lại (api/job?id=).
// Cloudflare 524 khi một request mở quá 100 giây dù đã có dấu cách giữ kết nối (qc.m4x.id.vn đi qua Cloudflare Tunnel).
const WAIT_MS = 25_000;
const jobs = new Map(); // id → Promise<kết quả>; shortcut: mất khi server khởi động lại, trang báo hết hạn và QC bấm sinh lại
const within = (p) => Promise.race([p, new Promise((ok) => setTimeout(ok, WAIT_MS))]);
async function startAi(res, what, work) {
  const job = work().catch((e) => {
    console.error(e);
    return { errors: [e.status === 401 ? 'API key AI không đúng, admin kiểm tra lại trong trang Cấu hình' : `AI ${what} lỗi: ${e.message}`] };
  });
  const r = await within(job);
  if (r) return json(res, r);
  const id = randomUUID();
  jobs.set(id, job);
  setTimeout(() => jobs.delete(id), 30 * 60_000).unref(); // QC bỏ trang giữa chừng thì không giữ mãi
  return json(res, { pending: id });
}

export async function handle({ req, res, p, q, project, conn, qc }) {
  if (req.method === 'GET' && p === '/api/job') {
    const id = q('id');
    if (!jobs.has(id)) return json(res, { errors: ['Phiên sinh đã hết hạn (máy chủ vừa khởi động lại hoặc quá 30 phút). Bấm sinh lại.'] });
    const r = await within(jobs.get(id));
    if (!r) return json(res, { pending: id });
    jobs.delete(id);
    return json(res, r);
  }
  if (req.method === 'POST' && p === '/api/ai') {
    const ai = aiOf(project);
    if (!aiReady(ai)) return json(res, { errors: ['Chưa bật AI kiểm tra: admin cần nhập API key trong trang Cấu hình dự án'] }, 400);
    // kịch bản đang soạn (gửi kèm nội dung) hoặc file đã lưu (?path=)
    const path = qc(q('path'));
    const body = (await readBody(req)).toString('utf8');
    if (!body && !(path && existsSync(join(ROOT, path)))) return json(res, { errors: ['Không có kịch bản để kiểm tra'] }, 400);
    const file = basename(path || q('path') || 'kịch bản');
    return streamAi(res, 'kiểm tra', async () => {
      const text = body || asGherkin(path);
      const check = (t) => labelWarnings(conn, t, file);
      return { ...(await aiReview(text, file, ai, { hint: await labelHint(conn, text), warnings: await check(text), verify: check })), file };
    });
  }
  if (req.method === 'POST' && p === '/api/generate') {
    const ai = aiOf(project);
    if (!aiReady(ai)) return json(res, { errors: ['Chưa bật AI: admin cần nhập API key trong trang Cấu hình dự án'] }, 400);
    const file = basename(String(q('name') || 'test-case.txt'));
    let source;
    const isPart = q('part'); // một phần do chính trang này cắt từ file dài: body đã là chữ
    try { source = isPart ? (await readBody(req)).toString('utf8').trim() : await readSource(file, await readBody(req)); } catch (e) { return json(res, { errors: [e.message] }, 400); }
    if (source.length > MAX_SOURCE) {
      if (isPart) return json(res, { errors: [`Phần này quá dài (${source.length} ký tự, tối đa ${MAX_SOURCE})`] }, 400);
      // file dài: chưa gọi AI, trả các phần để trang lần lượt sinh từng phần rồi ghép lại
      return json(res, { parts: splitSource(file, source), file });
    }
    return startAi(res, 'sinh kịch bản', async () => {
      // chưa nối được Odoo thì vẫn sinh, chỉ thiếu danh sách menu thật
      const menus = await menuPaths(conn).catch(() => []);
      const labels = async (f) => ({ hint: await labelHint(conn, f), warnings: await labelWarnings(conn, f, file) });
      return { ...(await aiGenerate({ source, name: file, part: isPart, ai, menus, roles: conn.odooRoles?.length > 1 ? conn.odooRoles.map(({ name, slug }) => ({ name, slug })) : [], labels })), file, menusKnown: menus.length > 0 };
    });
  }
}
