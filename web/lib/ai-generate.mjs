// "AI sinh kịch bản": đọc file test case của QC (Excel, CSV, văn bản) rồi viết bản nháp Gherkin dùng đúng bộ từ khóa và menu có thật trên Odoo của môi trường.
// Chỉ ra bản nháp để QC duyệt; bước nào bộ máy không làm được thì không bịa mà để thành ghi chú + @fixme.
import ExcelJS from 'exceljs';
import { checkFeature } from '../../scripts/check-feature.mjs';
import { complete, ENGINE } from './ai-review.mjs';
import { safeMsg } from './safe-error.mjs';

export const MAX_SOURCE = 80_000;
// mỗi lượt gọi AI chỉ nhận chừng này để câu trả lời (Gherkin kèm ghi chú gốc) không vượt giới hạn token
const PART_CHARS = 20_000;
const PART_ROWS = 20;
const MAX_MENUS = 800;

const SYSTEM = `Bạn là QC lead chuyển test case do QC viết bằng lời (Excel, văn bản) thành kịch bản test tự động Odoo 19 bằng Gherkin tiếng Việt.
Mỗi dòng bước bắt đầu bằng một từ nối Gherkin: Biết / Khi / Thì / Và. Từ nối chỉ là tiền tố, không thuộc về bước.
${ENGINE}
Quy tắc chuyển đổi:
- Mỗi test case trong tài liệu thành đúng 1 "Kịch bản:". Giữ mã test case ở đầu tên kịch bản (vd "UAT-03 Đơn từ kênh bán chưa khai báo").
- "mở menu" chỉ được dùng đường dẫn có trong "Danh sách menu có thật trên Odoo" (nếu có). Nhãn nút/ô/trạng thái viết như giao diện tiếng Anh của Odoo.
- Không bịa dữ liệu: tên khách hàng, sản phẩm, kho... lấy đúng từ tài liệu. Tài liệu không nói rõ thì ghi vào "notes" để QC điền.
- Chuẩn bị, dữ liệu mẫu, các bước gốc và kết quả mong đợi gốc ghi thành dòng ghi chú bắt đầu bằng "  # " ngay phía trên dòng tag của kịch bản, để người đọc đối chiếu.
- Kết quả mong đợi nào bộ máy kiểm tra được (trạng thái, ô, dòng, tổng tiền, nút thống kê, thanh toán, tồn kho, chữ trên màn hình) thì viết thành bước "Thì kiểm tra ...".
- Phần bộ máy KHÔNG làm được (gọi API/webhook, hệ thống ngoài, email, file/log ngoài Odoo, tác vụ chạy nền, nhiều tài khoản ngoài các vai trò đã khai báo...) thì tuyệt đối không bịa bước. Chỉ sinh các bước làm được trên giao diện Odoo. Kịch bản nào không có bước nào làm được thì để trống bước và thêm tag @fixme (bị bỏ qua khi chạy) cùng @cho-lam-tay; kịch bản chỉ làm được một phần thì giữ các bước làm được và ghi rõ phần còn lại trong ghi chú. Cả hai trường hợp đều đưa vào "notes".
- Nếu có "Vai trò Odoo khai báo trên môi trường" và test case nói rõ chạy bằng người dùng/vai trò nào (vd Sales, Kế toán), thêm tag @vai-tro-<slug> (slug đúng như danh sách) vào dòng tag của kịch bản đó; chỉ dùng vai trò có trong danh sách. Test case kiểm tra quyền (vai trò X không được thấy/làm Y) dùng bước "Thì kiểm tra không thấy chữ ...". Kịch bản đổi vai trò giữa chừng dùng bước "đăng nhập với vai trò ...".
- Mỗi kịch bản chạy độc lập từ đầu nên phải tự mở menu. Thêm tag @smoke cho kịch bản luồng chính đơn giản nhất của mỗi nhóm nếu tài liệu có.
- Đầu file: "# language: vi" rồi "Tính năng: ..." (đặt theo nội dung tài liệu).
- Nếu đề bài ghi tài liệu là "phần i/n" của một file lớn: chỉ sinh các test case có trong phần này (các phần khác được sinh riêng rồi ghép lại), vẫn có đủ đầu file.
Trả lời bằng tiếng Việt cho summary và notes. "feature" là toàn bộ nội dung file .feature.`;

const SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string', description: 'Tóm tắt 1-2 câu: bao nhiêu test case, bao nhiêu chạy được' },
    notes: { type: 'array', items: { type: 'string' }, description: 'Mỗi ý: test case/phần nào không tự động được và vì sao, hoặc dữ liệu QC cần điền' },
    feature: { type: 'string' },
  },
  required: ['summary', 'notes', 'feature'],
  additionalProperties: false,
};

const TEXT_TYPES = /\.(csv|txt|md|feature|tsv)$/i;

// Cột chỉ ghi kết quả/người test, không giúp AI viết kịch bản; bỏ để file dài đỡ vượt giới hạn
const NOISE_COL = /^(người|nhân viên)\s*(kiểm thử|thực hiện|hướng dẫn|test)|^kết quả kiểm thử|^ngày\b|phản hồi|ghi chú|^tester|^(test )?result|^status|^phasing/i;
const cellText = (c) => {
  const v = c?.result ?? c?.text ?? (c?.richText ? c.richText.map((t) => t.text).join('') : c);
  return String(v ?? '').trim().replace(/\s*\n\s*/g, ' / ');
};

/** Sheet dạng bảng test case = có hàng tiêu đề chứa cột "Bước" và "Kết quả mong muốn"; trả về chỉ số hàng tiêu đề */
const headerIndex = (rows) => rows.slice(0, 15).findIndex((r) => r.some((c) => /^(bước|steps?)\b/i.test(c)) && r.some((c) => /^(kết quả mong|expected)/i.test(c)));

/** Excel → chữ: mỗi sheet một đoạn, ô cách nhau " | ". Có sheet bảng test case thì chỉ lấy các sheet đó (bỏ dashboard, ghi chú, ...) và bỏ cột kết quả/người test. */
function xlsxText(wb) {
  const sheets = wb.worksheets.filter((ws) => ws.state === 'visible').map((ws) => {
    const rows = [];
    ws.eachRow((row) => rows.push(row.values.slice(1).map(cellText)));
    return { name: ws.name, rows };
  });
  const tables = sheets.map((s) => ({ ...s, head: headerIndex(s.rows) })).filter((s) => s.head >= 0);
  const out = (name, rows) => `## Sheet: ${name}\n${rows.map((r) => r.join(' | ').replace(/(\s*\|)+\s*$/, '')).filter(Boolean).join('\n')}`;
  if (!tables.length) return sheets.map((s) => out(s.name, s.rows)).join('\n\n');
  const seen = new Set(); // sheet "Tổng hợp" thường chép lại các sheet theo nhóm: dòng y hệt dòng đã có thì bỏ, khỏi sinh trùng
  return tables.map(({ name, rows, head }) => {
    const keep = rows[head].map((h, i) => !!h && !NOISE_COL.test(h.replace(/\*$/, '').trim()) && i).filter((i) => i !== false);
    const fresh = rows.slice(head + 1).map((r) => keep.map((i) => r[i] ?? '')).filter((r) => { const k = r.join('|'); return !k.replace(/\|/g, '') || !seen.has(k) && seen.add(k); });
    return fresh.length ? out(name, [keep.map((i) => rows[head][i]), ...fresh]) : '';
  }).filter(Boolean).join('\n\n');
}

/** File QC tải lên → chữ để gửi cho AI. */
export async function readSource(name, buf) {
  let text;
  if (/\.xlsx$/i.test(name)) {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf);
    text = xlsxText(wb);
  } else if (TEXT_TYPES.test(name)) {
    text = buf.toString('utf8');
  } else {
    throw Object.assign(new Error('Chỉ đọc được file .xlsx, .csv, .txt, .md. File Word/PDF thì copy nội dung dán vào ô văn bản.'), { status: 400 });
  }
  text = text.trim();
  if (!text) throw Object.assign(new Error('File không có nội dung để đọc'), { status: 400 });
  return text;
}

/**
 * Chữ quá dài → các phần ≤ PART_CHARS để sinh từng phần. Bảng (Excel/CSV): cắt theo hàng, phần nào cũng lặp lại tên sheet và hàng tiêu đề;
 * văn bản thường: cắt theo đoạn (cách nhau dòng trống) để không cắt đôi một test case.
 * @returns {{label: string, text: string}[]} label = mã đầu → mã cuối của phần (cột đầu tiên), rỗng với văn bản thường
 */
export function splitSource(name, text) {
  const blocks = text.startsWith('## Sheet: ')
    ? text.split(/\n+(?=## Sheet: )/).map((b) => { const [title, header, ...rows] = b.split('\n'); return { head: [title, header], rows }; })
    : /\.(csv|tsv)$/i.test(name) ? [{ head: [text.slice(0, text.indexOf('\n'))], rows: text.slice(text.indexOf('\n') + 1).split('\n') }]
    : [{ head: [], rows: text.split(/\n\s*\n/), loose: true }];
  const parts = [];
  for (const { head, rows, loose } of blocks) {
    const sep = loose ? '\n\n' : '\n';
    const base = head.join('\n').length;
    let cur = [];
    const flush = () => {
      if (!cur.length) return;
      const codes = cur.map((r) => r.split(' | ')[0].slice(0, 40)).filter((c) => /\d/.test(c)); // bỏ hàng tên nhóm như "A | Master Data"
      const [a, b] = [codes[0], codes.at(-1)];
      parts.push({ label: loose || !a ? '' : a === b ? a : `${a} → ${b}`, text: [...head, cur.join(sep)].filter(Boolean).join('\n') });
      cur = [];
    };
    for (const row of rows.flatMap((r) => r.match(new RegExp(`[\\s\\S]{1,${PART_CHARS}}`, 'g')) ?? [])) {
      if (cur.length && (base + cur.join(sep).length + row.length > PART_CHARS || (!loose && cur.length >= PART_ROWS))) flush();
      cur.push(row);
    }
    flush();
  }
  return parts;
}

/** Lấy object JSON AI trả về (chịu rào ```json và chữ dẫn); phải có "feature" */
function parse(raw) {
  const text = (Array.isArray(raw) ? raw.map((p) => p?.text ?? '').join('') : String(raw ?? '')).replace(/```(?:json)?/gi, '');
  try {
    const r = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
    if (typeof r.feature === 'string' && r.feature.trim()) return { summary: String(r.summary ?? ''), notes: (Array.isArray(r.notes) ? r.notes : []).map(String), feature: r.feature.trim() + '\n' };
  } catch { /* rơi xuống lỗi chung */ }
  console.error('AI sinh kịch bản trả lời không đọc được, nội dung gốc:', JSON.stringify(raw));
  throw new Error('AI không trả về kịch bản đọc được, thử lại hoặc đổi model');
}

// bddgen bỏ cả file nếu mọi kịch bản đều @fixme/@skip nên QC bấm chạy sẽ báo "không có test"
export function onlySkipped(feature) {
  let tags = '';
  const skipped = [];
  for (const l of feature.split('\n')) {
    if (/^\s*@/.test(l)) tags += ` ${l}`;
    else if (/^\s*Kịch bản:/.test(l)) { skipped.push(/@(fixme|skip)\b/.test(tags)); tags = ''; }
  }
  return skipped.length > 0 && skipped.every(Boolean);
}

/**
 * @param {{ source: string, name: string, part?: string, ai: object, menus?: string[], roles?: {name: string, slug: string}[], labels: (feature: string) => Promise<{hint: string, warnings: string[]}> }} o
 * labels: nhãn thật đọc từ Odoo cho các menu mà bản nháp dùng, để AI sửa một lần nếu có chỗ sai
 * @returns {Promise<{summary: string, notes: string[], feature: string, warnings: string[]}>}
 */
export async function aiGenerate({ source, name, part, ai, menus = [], roles = [], labels, signal }) {
  const menuText = menus.length ? `\n\nDanh sách menu có thật trên Odoo:\n${menus.slice(0, MAX_MENUS).join('\n')}` : '';
  const roleText = roles.length ? `\n\nVai trò Odoo khai báo trên môi trường (tên → slug):\n${roles.map((r) => `${r.name} → ${r.slug}`).join('\n')}` : '';
  const user = `Tài liệu test case (${name}${part ? `, phần ${part}` : ''}):\n\n${source}${menuText}${roleText}`;
  let r = parse(await complete(ai, SYSTEM, SCHEMA, user, signal));
  const problems = async (f) => [...checkFeature(f, name), ...(await labels(f)).warnings.filter((w) => !w.startsWith('Không kiểm tra được'))];
  let found = await problems(r.feature);
  if (found.length) {
    // một vòng sửa duy nhất với nhãn thật của Odoo; chỉ nhận bản sửa nếu không tệ hơn về cú pháp
    const { hint } = await labels(r.feature);
    const fixed = parse(await complete(ai, SYSTEM, SCHEMA, `${user}\n\nBản nháp trước của bạn:\n${r.feature}\n\nMáy phát hiện các vấn đề sau, hãy sửa và trả lại toàn bộ kịch bản (giữ nguyên summary/notes nếu không đổi):\n${found.join('\n')}${hint && `\n\n${hint}`}`, signal));
    if (checkFeature(fixed.feature, name).length <= checkFeature(r.feature, name).length) r = fixed;
    found = await problems(r.feature);
  }
  const warnings = onlySkipped(r.feature) ? [...found, 'Mọi kịch bản đều đang bị bỏ qua (@fixme) nên bấm chạy file này sẽ báo không có test nào. Thêm ít nhất một kịch bản chạy được.'] : found;
  return { ...r, warnings };
}

/** Ghép bản nháp các phần thành một file: đầu file (language + Tính năng) lấy ở phần đầu, kịch bản của mọi phần nối tiếp nhau */
export function mergeFeatures(features) {
  const split = (f) => { const l = f.split('\n'); let i = l.findIndex((x) => /^\s*(Khung )?kịch bản/i.test(x)); if (i < 0) return [l, []]; while (i > 0 && /^\s*[@#]/.test(l[i - 1])) i--; return [l.slice(0, i), l.slice(i)]; };
  return [split(features[0])[0].join('\n').trimEnd(), ...features.map((f) => split(f)[1].join('\n').replace(/^\n+/, '').trimEnd())].join('\n\n') + '\n';
}

/**
 * Sinh kịch bản cho cả file, dài đến đâu cũng được: vượt MAX_SOURCE thì chia phần (3 phần cùng lúc, mỗi phần thử lại 1 lần), ghép lại rồi kiểm tra cả bản ghép.
 * progress(done, total) báo tiến độ; stopped() true thì thôi nhận phần mới và trả những phần đã xong.
 * @returns {Promise<{summary: string, notes: string[], feature: string, warnings: string[]}>}
 */
export async function aiGenerateAll({ source, name, ai, menus, roles, labels, progress = () => {}, stopped = () => false, signal }) {
  if (stopped()) throw new Error('Đã dừng trước khi có phần nào xong');
  if (source.length <= MAX_SOURCE) return aiGenerate({ source, name, ai, menus, roles, labels, signal });
  const parts = splitSource(name, source), n = parts.length, got = new Array(n);
  let next = 0, done = 0;
  progress(0, n);
  const worker = async () => {
    while (!stopped() && next < n) {
      const i = next++, p = `${i + 1}/${n}${parts[i].label && ` (${parts[i].label})`}`;
      const run = () => aiGenerate({ source: parts[i].text, name, part: p, ai, menus, roles, labels, signal }).then((r) => ({ r }), (e) => ({ error: safeMsg(e, `AI lỗi${e?.status ? ` (HTTP ${e.status})` : ''}`) }));
      got[i] = await run();
      if (got[i].error && !stopped()) got[i] = await run();
      progress(++done, n);
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  const ok = got.filter((g) => g?.r).map((g) => g.r);
  if (!ok.length) throw new Error(got.find((g) => g?.error)?.error ?? 'Đã dừng trước khi có phần nào xong');
  const feature = mergeFeatures(ok.map((r) => r.feature));
  const notes = ok.flatMap((r) => r.notes);
  parts.forEach((p, i) => {
    const why = got[i]?.error ? `AI lỗi (${got[i].error})` : !got[i] && 'chưa sinh vì đã dừng';
    if (why) notes.push(`Phần ${i + 1}/${n}${p.label && ` (${p.label})`}: ${why}. Các test case này chưa có trong bản nháp; dán riêng chúng vào ô nội dung để sinh lại.`);
  });
  const syntax = checkFeature(feature, name);
  const warnings = syntax.length ? syntax : (await labels(feature)).warnings.filter((w) => !w.startsWith('Không kiểm tra được'));
  const scenarios = (feature.match(/^\s*Kịch bản:/gm) || []).length;
  return { summary: `Đã sinh ${ok.length}/${n} phần, được ${scenarios} kịch bản từ file ${name}.`, notes, warnings, feature };
}
