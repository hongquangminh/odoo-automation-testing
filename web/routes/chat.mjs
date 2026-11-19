// Chat AI trong dự án: lịch sử theo dự án + người dùng, câu trả lời chảy về trình duyệt dạng SSE (data: {"t": "chữ"}), kết thúc bằng {"done": true}.
import { existsSync } from 'node:fs';
import { checkBlocks, chatError, chatSystem, clearChat, findScenarios, isPartial, mergeScenarios, odooVersion, readChat, streamChat, toModel, writeChat } from '../lib/ai-chat.mjs';
import { aiReady } from '../lib/ai-review.mjs';
import { asGherkin, listCases } from '../lib/cases.mjs';
import { ROOT } from '../lib/config.mjs';
import { json, readJson } from '../lib/http.mjs';
import { labelWarnings } from '../lib/odoo-labels.mjs';
import { listRuns } from '../lib/runs.mjs';
import { aiOf } from '../lib/store.mjs';
import { checkFeature } from '../../scripts/check-feature.mjs';
import { join } from 'node:path';

const busy = new Set(); // "dự án|người dùng" đang chờ AI trả lời: mỗi người một câu một lúc
const MAX_QUESTION = 4000;

export async function handle({ req, res, p, project, env, session, conn, qc }) {
  if (!p.startsWith('/api/chat')) return;
  if (!project) return json(res, { errors: ['Tài khoản chưa được giao dự án nào, nhờ admin thêm vào dự án'] }, 400);
  const key = `${project.id}|${session.user}`;
  if (req.method === 'GET' && p === '/api/chat') return json(res, { messages: readChat(project.id, session.user), busy: busy.has(key) });
  if (req.method === 'POST' && p === '/api/chat/clear') {
    if (busy.has(key)) return json(res, { errors: ['AI đang trả lời, đợi xong hoặc bấm Dừng rồi xoá'] }, 409);
    clearChat(project.id, session.user);
    return json(res, { ok: true });
  }
  if (req.method === 'POST' && p === '/api/chat/merge') { // ghép kịch bản AI đề xuất vào file đầy đủ (chat chỉ gửi AI một phần của file dài)
    const b = await readJson(req);
    const f = b.file ? qc(String(b.file)) : null;
    if (!(f && existsSync(join(ROOT, f)))) return json(res, { errors: ['Kịch bản không còn trong dự án'] }, 400);
    const r = mergeScenarios(await asGherkin(f), String(b.text ?? ''));
    return json(res, r.error ? { errors: [r.error] } : r, r.error ? 400 : 200);
  }
  if (req.method !== 'POST' || p !== '/api/chat') return;
  const ai = aiOf(project);
  if (!aiReady(ai)) return json(res, { errors: ['Chưa bật AI: admin cần nhập API key trong trang Cấu hình dự án'] }, 400);
  const body = await readJson(req);
  const text = String(body.message ?? '').trim();
  if (!text) return json(res, { errors: ['Hãy nhập câu hỏi'] }, 400);
  if (text.length > MAX_QUESTION) return json(res, { errors: [`Câu hỏi quá dài (tối đa ${MAX_QUESTION} ký tự), hãy rút gọn`] }, 400);
  const path = body.file ? qc(String(body.file)) : null;
  if (body.file && !(path && existsSync(join(ROOT, path)))) return json(res, { errors: ['Kịch bản đính kèm không còn trong dự án, hãy chọn lại'] }, 400);
  if (busy.has(key)) return json(res, { errors: ['AI đang trả lời câu trước, đợi xong hoặc bấm Dừng'] }, 409);
  busy.add(key);

  const history = readChat(project.id, session.user);
  const abort = new AbortController();
  res.on('close', () => abort.abort()); // QC đóng trang hoặc bấm Dừng: ngắt luôn lời gọi AI
  res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store, no-transform', 'x-accel-buffering': 'no' });
  const send = (o) => { if (!res.writableEnded) res.write(`data: ${JSON.stringify(o)}\n\n`); };
  const beat = setInterval(() => !res.writableEnded && res.write(': ping\n\n'), 10_000); // model suy nghĩ lâu vẫn giữ kết nối, Cloudflare cắt khi im quá 100 giây
  const at = () => new Date().toISOString();
  let answer = '', partial = '';
  try {
    let attached;
    if (path) {
      const t = await asGherkin(path);
      const warnings = checkFeature(t, path);
      // nhãn thật trên Odoo: chậm hoặc Odoo tắt thì bỏ qua, chat vẫn chạy
      const labels = await Promise.race([labelWarnings(conn, t, path).catch(() => []), new Promise((ok) => setTimeout(() => ok([]), 8000))]);
      attached = { path, text: t, warnings: [...warnings, ...labels.filter((w) => !/^Không kiểm tra được/.test(w))].slice(0, 15) };
    }
    const cases = await listCases(project.id);
    // không đính kèm mà hỏi theo mã kịch bản (TC-10001): tự tìm trong các file của dự án
    const found = path ? null : findScenarios(text, (await Promise.all(cases.slice(0, 40).map(async (c) => { try { return { path: c.path, text: await asGherkin(c.path) }; } catch { return null; } }))).filter(Boolean));
    const system = chatSystem({
      project, envName: env?.name, version: await odooVersion(conn), attached, question: text, found,
      cases, runs: listRuns(project.id, 200).filter((m) => !env || m.envId === env.id),
    });
    answer = await streamChat(ai, system, toModel(history, text), (t) => { partial += t; send({ t }); }, abort.signal);
    const checks = checkBlocks(answer, isPartial(attached));
    writeChat(project.id, session.user, [...history, { role: 'user', content: text, at: at(), ...(path && { file: path }) }, { role: 'assistant', content: answer, at: at(), ...(checks.length && { checks }), ...(isPartial(attached) && { partial: true }) }]);
    send({ done: true, checks, partial: isPartial(attached) });
  } catch (e) {
    // bấm Dừng/đóng trang: giữ phần đã trả lời; lỗi thật: lưu để QC thấy lý do khi mở lại
    const stopped = abort.signal.aborted;
    writeChat(project.id, session.user, [...history, { role: 'user', content: text, at: at(), ...(path && { file: path }) },
      { role: 'assistant', content: partial, at: at(), ...(stopped ? { stopped: true } : { error: chatError(e) }) }]);
    if (!stopped) { console.error(e); send({ error: chatError(e) }); }
  } finally {
    clearInterval(beat);
    busy.delete(key);
    res.end();
  }
}
