// "Chat AI" của dự án: QC hỏi, AI trả lời dựa trên kịch bản, kết quả chạy gần nhất và bản Odoo của dự án. Chỉ tư vấn, không tự sửa hay lưu gì.
// Câu trả lời chảy về trình duyệt từng đoạn (streamChat); lịch sử lưu theo dự án + người dùng trong runs/chats/.
import Anthropic from '@anthropic-ai/sdk';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkFeature } from '../../scripts/check-feature.mjs';
import { RUNS } from './config.mjs';
import { DEFAULT_MODEL, ENGINE } from './ai-review.mjs';

const DIR = process.env.QC_CHAT_DIR || join(RUNS, 'chats'); // biến môi trường chỉ để test không ghi vào runs/ thật
const KEEP = 100; // số tin nhắn giữ lại mỗi cuộc trò chuyện
const SEND = 16; // số tin gần nhất gửi kèm cho AI
const CLIP = 6000; // mỗi tin cũ gửi tối đa chừng này ký tự (bản kịch bản dài đã nằm trong lịch sử)
const MAX_ATTACHMENT = 15_000;
// Câu trả lời có thể là cả file đính kèm đã sửa (≤ 15.000 ký tự tiếng Việt, cỡ 5-7 nghìn token) cộng phần suy nghĩ của model đời mới;
// 4096 cắt cụt khối gherkin. Chỉ tính phí token thật sự sinh ra, nên trần cao không làm tăng chi phí.
const MAX_ANSWER_TOKENS = 32_000;

/** Lịch sử theo dự án + người dùng. shortcut: file JSON nhỏ, một máy chủ; nâng cấp khi cần chia sẻ hội thoại giữa nhiều người */
const file = (projectId, user) => join(DIR, String(projectId).replace(/[^\w-]/g, '_'), `${Buffer.from(String(user)).toString('base64url')}.json`);
export const readChat = (projectId, user) => { try { return JSON.parse(readFileSync(file(projectId, user), 'utf8')); } catch { return []; } };
export function writeChat(projectId, user, messages) {
  const f = file(projectId, user);
  mkdirSync(join(f, '..'), { recursive: true });
  writeFileSync(`${f}.tmp`, JSON.stringify(messages.slice(-KEEP)));
  renameSync(`${f}.tmp`, f);
}
export const clearChat = (projectId, user) => rmSync(file(projectId, user), { force: true });
/** Xoá hết hội thoại của dự án (khi xoá dự án) */
export const purgeChats = (projectId) => rmSync(join(DIR, String(projectId).replace(/[^\w-]/g, '_')), { recursive: true, force: true });

/** Bản Odoo của môi trường (đọc từ web/session/authenticate, nhớ 10 phút); không đọc được thì '' */
const versions = new Map();
export async function odooVersion(conn) {
  if (!conn?.odooUrl || !conn.odooUser || !conn.odooPassword) return '';
  const key = `${conn.odooUrl}|${conn.odooDb}`;
  const hit = versions.get(key);
  if (hit && Date.now() - hit.at < 600e3) return hit.v;
  let v = '';
  try {
    const base = (/^https?:\/\//.test(conn.odooUrl) ? conn.odooUrl : `https://${conn.odooUrl}`).replace(/\/$/, '');
    const r = await fetch(`${base}/web/session/authenticate`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(8000), redirect: 'manual',
      body: JSON.stringify({ jsonrpc: '2.0', method: 'call', params: { db: conn.odooDb, login: conn.odooUser, password: conn.odooPassword } }),
    });
    const info = (await r.json())?.result?.server_version_info;
    v = info ? `${info[0]}.${info[1]}${info[5] === 'e' ? ' Enterprise' : ' Community'}` : '';
  } catch { /* Odoo tắt hoặc chậm: chat vẫn chạy, chỉ thiếu thông tin bản */ }
  versions.set(key, { at: Date.now(), v });
  return v;
}

const clip = (s, n) => (String(s).length > n ? `${String(s).slice(0, n)}…` : String(s));
const when = (iso) => new Date(iso).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });

/** Kết quả vài lần chạy gần nhất của môi trường: số đạt/lỗi, và từng kịch bản lỗi (file, bước lỗi, lỗi); lần cũ hơn chỉ ghi số liệu */
function runsText(runs) {
  const done = runs.filter((m) => m.status !== 'running').slice(0, 5);
  if (!done.length) return 'Chưa có lần chạy nào.';
  return done.map((m, i) => {
    const s = m.stats ?? {};
    const head = `- ${when(m.startedAt)} · ${m.envName || ''} · ${m.status === 'passed' ? 'đạt' : m.status === 'stopped' ? 'đã dừng' : 'có lỗi'}${s.passed !== undefined ? ` (đạt ${s.passed}, lỗi ${s.failed}${s.skipped ? `, bỏ qua ${s.skipped}` : ''})` : ''}${m.note ? ` · ${clip(m.note, 200)}` : ''}`;
    const bad = i < 3 ? (m.tests ?? []).filter((t) => t.status === 'failed') : [];
    return [head, ...bad.slice(0, 15).map((t) => `    ✘ "${t.title}" (${t.file}) · bước: ${t.step || '?'} · ${clip(t.error, 300)}${t.raw ? ` · gốc: ${clip(t.raw.replace(/\s+/g, ' '), 300)}` : ''}`), ...(bad.length > 15 ? [`    … và ${bad.length - 15} kịch bản lỗi khác`] : [])].join('\n');
  }).join('\n');
}

/**
 * Câu lệnh hệ thống cho 1 lượt chat. attached = { path, text, warnings } khi QC đính kèm 1 kịch bản.
 * @param {{ project: {name: string}, envName?: string, version?: string, cases: {path: string, app: string, suite: string, tags: string[]}[], runs: object[], attached?: {path: string, text: string, warnings: string[]} }} c
 */
export function chatSystem({ project, envName, version, cases, runs, attached }) {
  if (attached?.text.length > MAX_ATTACHMENT) throw new Error('Kịch bản đính kèm quá dài (tối đa 15.000 ký tự). Tách thành file nhỏ hơn hoặc dùng AI kiểm tra ở trang kịch bản để kiểm tra cả file.');
  const list = cases.slice(0, 80).map((c) => `- ${c.path} · ${c.app}${c.suite ? ` · ${c.suite}` : ''}${c.tags.length ? ` · @${c.tags.slice(0, 5).join(' @')}` : ''}`).join('\n');
  return `Bạn là trợ lý QC trong web kiểm thử tự động Odoo của dự án "${project.name}". Người hỏi là QC không biết code: trả lời bằng tiếng Việt, ngắn gọn, đơn giản, tránh thuật ngữ kỹ thuật; không nhắc tên hàm, file nguồn hay lệnh.
Bạn CHỈ tư vấn: không có quyền sửa, lưu hay chạy kịch bản. Tuyệt đối không nói "tôi đã sửa/đã lưu/đã chạy". Khi muốn đề xuất sửa hoặc viết kịch bản mới, đặt TOÀN BỘ kịch bản trong một khối \`\`\`gherkin (QC sẽ bấm nút mở trong trình soạn thảo, xem lại rồi tự lưu). Khi sửa kịch bản đang đính kèm, trả lại cả file đã sửa (giữ nguyên các kịch bản khác), không chỉ đoạn thay đổi. Chỉ dùng các bước hợp lệ bên dưới, không bịa menu/nút/nhãn.
Chỉ trả lời dựa trên dữ liệu bên dưới; không có dữ liệu thì nói rõ là chưa có thông tin và hỏi lại, không đoán. Nêu rõ kịch bản/lần chạy nào khi trích dẫn. Câu hỏi ngoài kiểm thử Odoo của dự án thì từ chối ngắn gọn.

Môi trường đang chọn: ${envName || '(chưa chọn)'} · Odoo ${version || '(chưa đọc được bản)'}.
${ENGINE}

Kịch bản của dự án (${cases.length} file):
${list || '(chưa có kịch bản)'}${cases.length > 80 ? `\n… và ${cases.length - 80} file nữa` : ''}

Các lần chạy gần nhất ở môi trường này (mới nhất trước):
${runsText(runs)}
${attached ? `\nKịch bản QC đang đính kèm: ${attached.path}\nKiểm tra cú pháp bằng máy: ${attached.warnings.length ? attached.warnings.join(' | ') : 'hợp lệ'}\n\`\`\`gherkin\n${attached.text}\n\`\`\`` : ''}`;
}

/** Gherkin trong các khối ```gherkin của câu trả lời, kèm lỗi cú pháp (rỗng = hợp lệ) */
export function checkBlocks(answer) {
  return [...String(answer).matchAll(/```gherkin\n([\s\S]*?)```/g)].map((m, i) => ({ i, errors: checkFeature(m[1], 'đề xuất') }));
}

/** Tin nhắn đã lưu → danh sách gửi AI (bỏ tin lỗi/rỗng, câu hỏi và câu trả lời xen kẽ, bắt đầu bằng câu hỏi) */
export function toModel(history, userText) {
  const msgs = history.filter((m) => m.content && !m.error).map((m) => ({ role: m.role, content: clip(m.content, CLIP) }));
  const out = [];
  for (const m of [...msgs.slice(-SEND), { role: 'user', content: userText }]) {
    if (out.at(-1)?.role === m.role) out[out.length - 1].content += `\n\n${m.content}`; // hai tin cùng vai (tin lỗi ở giữa) gộp lại để API không từ chối
    else out.push({ ...m });
  }
  while (out[0]?.role !== 'user') out.shift();
  return out;
}

/**
 * Gọi model và đẩy từng đoạn chữ cho onText; trả toàn bộ câu trả lời. Lỗi (HTTP, key sai...) được ném ra với status nếu có.
 * stream:true để dữ liệu chảy liên tục, sau Cloudflare mà im lặng quá 100 giây sẽ bị 524.
 */
export async function streamChat(ai, system, messages, onText, signal) {
  if (ai.provider === 'anthropic') {
    const stream = new Anthropic({ apiKey: ai.apiKey }).messages.stream({ model: ai.model || DEFAULT_MODEL, max_tokens: MAX_ANSWER_TOKENS, system, messages }, { signal });
    stream.on('text', onText);
    const final = await stream.finalMessage();
    return final.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  }
  if (!ai.model) throw new Error('Admin chưa chọn model trong trang Cấu hình');
  const base = ((ai.provider === 'openai' && 'https://api.openai.com/v1') || (ai.provider === 'gemini' && 'https://generativelanguage.googleapis.com/v1beta/openai') || ai.baseUrl || '').replace(/\/$/, '');
  if (!base) throw new Error('Chưa nhập địa chỉ API');
  const r = await fetch(`${base}/chat/completions`, {
    method: 'POST', signal,
    headers: { 'content-type': 'application/json', ...(ai.apiKey && { authorization: `Bearer ${ai.apiKey}` }) },
    body: JSON.stringify({ model: ai.model, stream: true, messages: [{ role: 'system', content: system }, ...messages] }),
  });
  if (!r.ok) {
    const t = await r.text();
    let d; try { d = JSON.parse(t); } catch { d = {}; }
    throw Object.assign(new Error(d.error?.message || (typeof d.error === 'string' ? d.error : '') || `HTTP ${r.status}`), { status: r.status });
  }
  let all = '', buf = '';
  const dec = new TextDecoder();
  const line = (l) => {
    const m = /^data: (.*)$/.exec(l.trim());
    if (!m || m[1] === '[DONE]') return;
    let d; try { d = JSON.parse(m[1]); } catch { return; }
    if (d.error) throw new Error(d.error.message || String(d.error));
    const t = d.choices?.[0]?.delta?.content;
    if (t) { all += t; onText(t); }
  };
  for await (const chunk of r.body) {
    buf += dec.decode(chunk, { stream: true });
    const lines = buf.split('\n');
    buf = lines.pop();
    lines.forEach(line);
  }
  line(buf);
  return all;
}

/** Lỗi gọi AI → 1 câu cho QC */
export const chatError = (e) => (e.status === 401 || e.status === 403 ? 'API key AI không đúng hoặc bị từ chối, admin kiểm tra lại trong trang Cấu hình' : `AI lỗi: ${e.message}`);
