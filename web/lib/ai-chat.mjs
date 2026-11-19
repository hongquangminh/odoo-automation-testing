// "Chat AI" của dự án: QC hỏi, AI trả lời dựa trên kịch bản, kết quả chạy gần nhất và bản Odoo của dự án. Chỉ tư vấn, không tự sửa hay lưu gì.
// Câu trả lời chảy về trình duyệt từng đoạn (streamChat); lịch sử lưu theo dự án + người dùng trong runs/chats/.
import Anthropic from '@anthropic-ai/sdk';
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkFeature } from '../../scripts/check-feature.mjs';
import { logUsage } from './ai-usage.mjs';
import { safeMsg } from './safe-error.mjs';
import { RUNS } from './config.mjs';
import { DEFAULT_MODEL, ENGINE, isModernModel, scenarioBlocks } from './ai-review.mjs';
import { isRedirect, redirectError } from './net-guard.mjs';

const DIR = process.env.QC_CHAT_DIR || join(RUNS, 'chats'); // biến môi trường chỉ để test không ghi vào runs/ thật
const KEEP = 100; // số tin nhắn giữ lại mỗi cuộc trò chuyện
const SEND = 16; // số tin gần nhất gửi kèm cho AI
const CLIP = 6000; // mỗi tin cũ gửi tối đa chừng này ký tự (bản kịch bản dài đã nằm trong lịch sử)
const MAX_ATTACHMENT = 15_000; // file đính kèm dài hơn: chỉ gửi mục lục + các kịch bản liên quan tới câu hỏi (xem partialAttachment)
const MAX_PICKED = 12_000; // tổng ký tự các kịch bản liên quan gửi kèm
const MAX_INDEX = 400; // số dòng mục lục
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
/** Xoá lịch sử chat của một người dùng ở mọi dự án (khi xoá tài khoản): tài khoản mới trùng tên không được thấy lại hội thoại cũ */
export function purgeUserChats(user) {
  const name = `${Buffer.from(String(user)).toString('base64url')}.json`;
  let dirs = [];
  try { dirs = readdirSync(DIR); } catch { return; }
  for (const d of dirs) rmSync(join(DIR, d, name), { force: true });
}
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

const norm = (s) => String(s).toLowerCase().normalize('NFC');
/** Mã kiểu TC-10001 / tc10001 / UAT 01 trong một đoạn chữ, chuẩn hoá về "tc-10001" */
const codesOf = (s) => new Set([...norm(s).matchAll(/\b([a-z]{1,6})[-_ ]?(\d{2,6})\b/g)].map((m) => `${m[1]}-${m[2]}`));
/** Tiêu đề kịch bản bỏ mã đầu câu ("TC-10001 Tạo phân loại NCC" → "tạo phân loại ncc") */
const bareTitle = (t) => norm(t).replace(/^\s*[a-z]{1,6}[-_ ]?\d{2,6}\b[\s:·.-]*/, '').trim();
/** Câu hỏi có nhắc tới kịch bản này không: theo mã (TC-10001) hoặc theo tiêu đề đầy đủ */
export function mentions(question, title, tags = '') {
  const q = norm(question), key = bareTitle(title);
  const codes = codesOf(`${title} ${tags}`);
  return [...codesOf(q)].some((c) => codes.has(c)) || (key.length >= 6 && q.includes(key));
}

/** Kết quả vài lần chạy gần nhất của môi trường: số đạt/lỗi, và từng kịch bản lỗi (file, bước lỗi, lỗi); lần cũ hơn chỉ ghi số liệu */
function runsText(runs, question = '') {
  const all = runs.filter((m) => m.status !== 'running'), done = all.slice(0, 5);
  if (!done.length) return 'Chưa có lần chạy nào.';
  // QC hỏi về một kịch bản cụ thể: lỗi của nó ở các lần chạy cũ hơn 5 lần gần nhất cũng được kể (mới nhất trước, tối đa 8)
  const older = !question ? [] : all.slice(5).flatMap((m) => (m.tests ?? []).filter((t) => t.status === 'failed' && mentions(question, t.title)).map((t) => `- ${when(m.startedAt)} · ${m.envName || ''} · ✘ "${t.title}" (${t.file}) · bước: ${t.step || '?'} · ${clip(t.error, 300)}`)).slice(0, 8);
  const tail = older.length ? `\nLỗi của kịch bản được hỏi ở các lần chạy cũ hơn:\n${older.join('\n')}` : '';
  return done.map((m, i) => {
    const s = m.stats ?? {};
    const head = `- ${when(m.startedAt)} · ${m.envName || ''} · ${m.status === 'passed' ? 'đạt' : m.status === 'stopped' ? 'đã dừng' : 'có lỗi'}${s.passed !== undefined ? ` (đạt ${s.passed}, lỗi ${s.failed}${s.skipped ? `, bỏ qua ${s.skipped}` : ''})` : ''}${m.note ? ` · ${clip(m.note, 200)}` : ''}`;
    const failed = (m.tests ?? []).filter((t) => t.status === 'failed');
    const asked = failed.filter((t) => question && mentions(question, t.title)); // kịch bản QC đang hỏi luôn được kể, kể cả khi nằm ngoài 15 lỗi đầu hoặc ở lần chạy cũ
    const bad = [...asked, ...(i < 3 ? failed.filter((t) => !asked.includes(t)) : [])];
    return [head, ...bad.slice(0, Math.max(15, asked.length)).map((t) => `    ✘ "${t.title}" (${t.file}) · bước: ${t.step || '?'} · ${clip(t.error, 300)}${t.raw ? ` · gốc: ${clip(t.raw.replace(/\s+/g, ' '), 300)}` : ''}`), ...(bad.length > Math.max(15, asked.length) ? [`    … và ${bad.length - Math.max(15, asked.length)} kịch bản lỗi khác`] : [])].join('\n');
  }).join('\n') + tail;
}

/** Tiêu đề và tag của một khối kịch bản (khối từ scenarioBlocks) */
const blockInfo = (blk) => {
  const lines = blk.split('\n');
  return {
    title: /^\s*(?:Khung )?kịch bản[^:\n]*:\s*(.*)$/i.exec(lines.find((l) => /^\s*(Khung )?kịch bản/i.test(l)) ?? '')?.[1].trim() ?? '',
    tags: lines.filter((l) => l.trim().startsWith('@')).flatMap((l) => l.match(/@[^\s@]+/g) ?? []),
  };
};

const MAX_FOUND = 6, MAX_FOUND_CHARS = 8000;
/**
 * QC không đính kèm file mà hỏi về mã kịch bản (vd TC-10001): tìm kịch bản đó trong các file của dự án.
 * @param {{path: string, text: string}[]} files
 * @returns {{ path: string, blk: string }[]}
 */
export function findScenarios(question, files) {
  if (!codesOf(question).size) return [];
  let used = 0;
  return files.flatMap(({ path, text }) => (scenarioBlocks(text) ?? []).slice(1).map((blk) => ({ path, blk, ...blockInfo(blk) })).filter((x) => mentions(question, x.title, x.tags.join(' ')))).filter((x) => {
    if (used + x.blk.length > MAX_FOUND_CHARS) return false;
    used += x.blk.length;
    return true;
  }).slice(0, MAX_FOUND).map(({ path, blk }) => ({ path, blk }));
}

/** File đính kèm quá dài để gửi nguyên: AI chỉ nhận mục lục cả file + các kịch bản liên quan tới câu hỏi */
export const isPartial = (attached) => !!attached && attached.text.length > MAX_ATTACHMENT;

/**
 * Phần đính kèm cho file dài: mục lục đủ cả file (đếm đúng số kịch bản, đánh dấu lỗi ở lần chạy gần nhất), thống kê tag dùng chung,
 * và nội dung đầy đủ các kịch bản mà câu hỏi nhắc tới (theo mã hoặc tiêu đề) rồi tới các kịch bản đang lỗi, tối đa MAX_PICKED ký tự.
 */
function partialAttachment({ path, text, warnings }, question, runs) {
  const parts = scenarioBlocks(text);
  if (!parts) return `\nKịch bản QC đang đính kèm: ${path} (không có kịch bản nào trong file)\n`;
  const [head, ...blocks] = parts;
  const items = blocks.map((blk, i) => ({ n: i + 1, blk, ...blockInfo(blk) }));
  const failedTitles = new Set(runs.filter((m) => m.status !== 'running').slice(0, 1).flatMap((m) => (m.tests ?? []).filter((t) => t.status === 'failed').map((t) => t.title)));
  const isFailed = (it) => [...failedTitles].some((t) => t === it.title || t.includes(it.title) && it.title.length >= 6);
  for (const it of items) { it.asked = mentions(question, it.title, it.tags.join(' ')); it.failed = isFailed(it); }
  let used = 0;
  const picked = [...items.filter((it) => it.asked), ...items.filter((it) => !it.asked && it.failed)].filter((it) => {
    if (used + it.blk.length > MAX_PICKED && used) return false;
    used += it.blk.length;
    return true;
  }).sort((x, y) => x.n - y.n);
  const idx = items.slice(0, MAX_INDEX).map((it) => `${it.n} · ${it.tags.filter((t) => /\d/.test(t)).slice(0, 2).join(' ')} · ${clip(it.title, 90)}${it.failed ? ' · ✘ lỗi ở lần chạy gần nhất' : ''}`);
  const counts = new Map();
  for (const it of items) for (const t of new Set(it.tags)) counts.set(t, (counts.get(t) ?? 0) + 1);
  const shared = [...counts].filter(([, n]) => n >= 2).sort((x, y) => y[1] - x[1]).slice(0, 15).map(([t, n]) => `${t} (${n})`);
  return `
Kịch bản QC đang đính kèm: ${path}. File dài (${text.length.toLocaleString('vi-VN')} ký tự) nên bạn chỉ nhận mục lục của cả file và nội dung đầy đủ các kịch bản liên quan tới câu hỏi, không có nội dung các kịch bản còn lại.
Tổng số kịch bản trong file: ${items.length} (đã đếm bằng máy trên cả file, dùng đúng con số này).
Kiểm tra cú pháp bằng máy cả file: ${warnings.length ? warnings.join(' | ') : 'hợp lệ'}
${shared.length ? `Tag dùng chung (số kịch bản): ${shared.join(', ')}\n` : ''}Mục lục (số thứ tự · mã · tiêu đề):
${idx.join('\n')}${items.length > MAX_INDEX ? `\n… và ${items.length - MAX_INDEX} kịch bản nữa` : ''}
Phần đầu file:
\`\`\`gherkin
${head.trimEnd()}
\`\`\`
${picked.length ? `Nội dung đầy đủ ${picked.length} kịch bản liên quan (theo câu hỏi, rồi tới các kịch bản lỗi ở lần chạy gần nhất):\n\`\`\`gherkin\n${picked.map((it) => it.blk.trimEnd()).join('\n\n')}\n\`\`\`` : 'Câu hỏi không nhắc tới kịch bản cụ thể nào và không có kịch bản lỗi: nếu cần xem nội dung một kịch bản, nhờ QC nêu mã (vd TC-10001) hoặc tiêu đề.'}`;
}

/**
 * Câu lệnh hệ thống cho 1 lượt chat. attached = { path, text, warnings } khi QC đính kèm 1 kịch bản; question là câu hỏi của lượt này (chọn kịch bản liên quan khi file dài).
 * @param {{ project: {name: string}, envName?: string, version?: string, cases: {path: string, app: string, suite: string, tags: string[], count?: number}[], runs: object[], attached?: {path: string, text: string, warnings: string[]}, question?: string, found?: {path: string, blk: string}[] | null }} c
 */
export function chatSystem({ project, envName, version, cases, runs, attached, question = '', found = null }) {
  const partial = isPartial(attached);
  const total = cases.reduce((n, c) => n + (c.count ?? 0), 0);
  const list = cases.slice(0, 80).map((c) => `- ${c.path} · ${c.app}${c.suite ? ` · ${c.suite}` : ''}${c.count !== undefined ? ` · ${c.count} kịch bản` : ''}${c.tags.filter((t) => !/\d{2,}/.test(t)).length ? ` · @${c.tags.filter((t) => !/\d{2,}/.test(t)).slice(0, 5).join(' @')}` : ''}`).join('\n');
  return `Bạn là trợ lý QC trong web kiểm thử tự động Odoo của dự án "${project.name}". Người hỏi là QC không biết code: trả lời bằng tiếng Việt, ngắn gọn, đơn giản, tránh thuật ngữ kỹ thuật; không nhắc tên hàm, file nguồn hay lệnh.
Bạn CHỈ tư vấn: không có quyền sửa, lưu hay chạy kịch bản. Tuyệt đối không nói "tôi đã sửa/đã lưu/đã chạy". Khi muốn đề xuất sửa hoặc viết kịch bản mới, đặt TOÀN BỘ kịch bản trong một khối \`\`\`gherkin (QC sẽ bấm nút mở trong trình soạn thảo, xem lại rồi tự lưu). ${partial ? 'File đính kèm đang chỉ gửi một phần: khi sửa chỉ trả lại các kịch bản cần sửa (giữ nguyên tag và tiêu đề như bản gốc), không viết lại cả file; hệ thống tự ghép vào đúng chỗ trong file. Câu hỏi đếm hoặc thống kê thì trả lời từ mục lục và số liệu bên dưới (đã đủ cả file), tuyệt đối không đếm từ danh sách tag trong bảng kịch bản của dự án.' : 'Khi sửa kịch bản đang đính kèm, trả lại cả file đã sửa (giữ nguyên các kịch bản khác), không chỉ đoạn thay đổi.'} Chỉ dùng các bước hợp lệ bên dưới, không bịa menu/nút/nhãn.
Chỉ trả lời dựa trên dữ liệu bên dưới; không có dữ liệu thì nói rõ là chưa có thông tin và hỏi lại, không đoán. Nêu rõ kịch bản/lần chạy nào khi trích dẫn. Câu hỏi ngoài kiểm thử Odoo của dự án thì từ chối ngắn gọn.

Môi trường đang chọn: ${envName || '(chưa chọn)'} · Odoo ${version || '(chưa đọc được bản)'}.
${ENGINE}

Kịch bản của dự án: ${cases.length} file, tổng cộng ${total} kịch bản (số đếm bằng máy trên toàn bộ file):
${list || '(chưa có kịch bản)'}${cases.length > 80 ? `\n… và ${cases.length - 80} file nữa` : ''}

Các lần chạy gần nhất ở môi trường này (mới nhất trước):
${runsText(runs, question)}
${attached ? (partial ? partialAttachment(attached, question, runs) : `\nKịch bản QC đang đính kèm: ${attached.path}\nKiểm tra cú pháp bằng máy: ${attached.warnings.length ? attached.warnings.join(' | ') : 'hợp lệ'}\n\`\`\`gherkin\n${attached.text}\n\`\`\``) : ''}${!attached && found ? foundText(found, question) : ''}`;
}

/** Phần "kịch bản tìm thấy theo mã" của câu lệnh hệ thống (khi QC không đính kèm file) */
const foundText = (found, question) => (found.length
  ? `\nKịch bản trong dự án khớp mã/tiêu đề QC hỏi (QC chưa đính kèm file, hệ thống tự tìm):\n${found.map((f) => `Trong ${f.path}:\n\`\`\`gherkin\n${f.blk.trimEnd()}\n\`\`\``).join('\n')}`
  : `\nQC hỏi về mã kịch bản (${[...codesOf(question)].join(', ')}) nhưng hệ thống đã tìm trong tất cả file của dự án mà không thấy kịch bản nào có mã hoặc tiêu đề đó: nói rõ là không tìm thấy, đừng đoán nội dung.`);

/**
 * Ghép các kịch bản AI đề xuất (khối gherkin) vào file đầy đủ: kịch bản trùng mã hoặc tiêu đề thì thay tại chỗ (giữ dòng ghi chú # phía trên nếu bản mới bỏ mất), chưa có thì thêm cuối file.
 * @returns {{ text: string, replaced: number, added: number } | { error: string }}
 */
export function mergeScenarios(full, patch) {
  const a = scenarioBlocks(full), b = scenarioBlocks(patch);
  if (!a) return { error: 'File gốc không có kịch bản nào' };
  if (!b) return { error: 'Đề xuất không có kịch bản nào' };
  const keyOf = (blk) => { const { title, tags } = blockInfo(blk); return { codes: codesOf(`${title} ${tags.join(' ')}`), title: bareTitle(title) }; };
  const orig = a.slice(1).map((blk) => ({ blk, ...keyOf(blk) }));
  const out = a.slice(1), used = new Set();
  let replaced = 0;
  const extra = [];
  for (const blk of b.slice(1)) {
    const k = keyOf(blk);
    const i = orig.findIndex((o, j) => !used.has(j) && ([...k.codes].some((c) => o.codes.has(c)) || (k.title && k.title === o.title)));
    if (i < 0) { extra.push(blk); continue; }
    used.add(i);
    const comments = /^(?:\s*#[^\n]*\n)+/.exec(orig[i].blk)?.[0] ?? '';
    const body = /^\s*#/.test(blk) ? blk : comments + blk;
    out[i] = body.replace(/\s+$/, '') + (orig[i].blk.match(/\s*$/)[0] || '\n');
    replaced++;
  }
  const tail = (blks) => blks.map((blk) => blk.replace(/\s+$/, '')).join('\n\n');
  const head = a[0];
  let text = head + out.join('');
  if (extra.length) text = text.replace(/\s+$/, '') + '\n\n' + tail(extra) + '\n';
  return { text, replaced, added: extra.length };
}

/** Gherkin trong các khối ```gherkin của câu trả lời, kèm lỗi cú pháp (rỗng = hợp lệ) */
export function checkBlocks(answer, partial = false) {
  // file dài: AI chỉ trả vài kịch bản, không có dòng "Tính năng:" nên thêm tạm khi kiểm tra
  const wrap = (g) => (partial && !/^\s*(Tính năng|Feature)\s*:/m.test(g) ? `Tính năng: đề xuất\n${g}` : g);
  return [...String(answer).matchAll(/```gherkin\n([\s\S]*?)```/g)].map((m, i) => ({ i, errors: checkFeature(wrap(m[1]), 'đề xuất') }));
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
    const model = ai.model || DEFAULT_MODEL;
    // model đời mới: trả lời nhanh hơn (effort low) và có fallback phía máy chủ
    const modern = isModernModel(model);
    const client = new Anthropic({ apiKey: ai.apiKey });
    const t0 = Date.now();
    const stream = modern
      ? client.beta.messages.stream({ model, max_tokens: MAX_ANSWER_TOKENS, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default', output_config: { effort: 'low' }, system, messages }, { signal })
      : client.messages.stream({ model, max_tokens: MAX_ANSWER_TOKENS, system, messages }, { signal });
    stream.on('text', onText);
    const final = await stream.finalMessage();
    logUsage('chat', model, final.usage, t0);
    if (final.stop_reason === 'refusal') throw new Error('AI từ chối trả lời câu hỏi này');
    const text = final.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
    if (final.stop_reason === 'max_tokens') {
      const note = '\n\n(Lưu ý: câu trả lời đã bị cắt vì vượt giới hạn độ dài của AI. Hãy hỏi ngắn hơn hoặc chia thành nhiều câu.)';
      onText(note);
      return text + note;
    }
    return text;
  }
  if (!ai.model) throw new Error('Admin chưa chọn model trong trang Cấu hình');
  const base = ((ai.provider === 'openai' && 'https://api.openai.com/v1') || (ai.provider === 'gemini' && 'https://generativelanguage.googleapis.com/v1beta/openai') || ai.baseUrl || '').replace(/\/$/, '');
  if (!base) throw new Error('Chưa nhập địa chỉ API');
  const r = await fetch(`${base}/chat/completions`, {
    method: 'POST', signal,
    headers: { 'content-type': 'application/json', ...(ai.apiKey && { authorization: `Bearer ${ai.apiKey}` }) },
    body: JSON.stringify({ model: ai.model, stream: true, messages: [{ role: 'system', content: system }, ...messages] }),
    redirect: 'manual', // địa chỉ công khai bị bẻ sang máy nội bộ thì 302, không đi theo (nội dung chat sẽ bị gửi kèm)
  });
  if (isRedirect(r)) throw redirectError(r, base, 'API AI');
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
export const chatError = (e) => (e.status === 401 || e.status === 403 ? 'API key AI không đúng hoặc bị từ chối, admin kiểm tra lại trong trang Cấu hình' : `AI lỗi: ${safeMsg(e, e.status ? `HTTP ${e.status}` : 'từ nhà cung cấp AI')}`);
