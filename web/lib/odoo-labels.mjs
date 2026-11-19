// Đọc nhãn thật từ Odoo (menu, nút, nhãn field, trạng thái, tên bản ghi) để gợi ý khi QC gõ trong dấu "" và cảnh báo nhãn không có trên Odoo.
// Đăng nhập bằng tài khoản Odoo trong trang Cấu hình, nên nhãn theo đúng ngôn ngữ giao diện của tài khoản đó.
import { readFileSync } from 'node:fs';
import { lev } from '../../scripts/check-feature.mjs';
import { isRedirect as isRedirectOf, redirectError as redirectErrorOf } from './net-guard.mjs';

export const withScheme = (url) => (/^https?:\/\//.test(url) ? url : `https://${url}`).replace(/\/$/, '');
const keywords = JSON.parse(readFileSync(new URL('../../src/bdd/keywords.json', import.meta.url), 'utf8'));
// Loại nhãn của từng ô "" theo hành động; hành động không có ở đây thì không gợi ý / không kiểm tra
const SLOTS = { 'Mở menu': ['menu'], 'Bấm nút': ['button'], 'Nhập': ['field', 'value'], 'Kiểm tra trường': ['field', 'value'], 'Kiểm tra trạng thái': ['state'], 'Thêm dòng sản phẩm': ['product'] };
// shortcut: nút của thanh điều khiển web client không nằm trong form view, ghi cứng nhãn tiếng Anh; tài khoản QC đổi sang tiếng Việt thì thêm nhãn Việt ở đây
const CLIENT_BUTTONS = ['New', 'Save', 'Discard'];
const TTL = 10 * 60e3;

const cache = new Map();
async function cached(key, fn) {
  const hit = cache.get(key);
  if (hit?.value !== undefined && Date.now() - hit.at < TTL) return hit.value;
  if (hit?.promise) return hit.promise;
  let promise;
  promise = (async () => {
    try {
      const value = await fn();
      const cur = cache.get(key);
      if (cur?.promise === promise) cache.set(key, { at: Date.now(), value });
      return value;
    } catch (e) {
      const cur = cache.get(key);
      if (cur?.promise === promise) cache.delete(key);
      throw e;
    }
  })();
  cache.set(key, { at: Date.now(), promise });
  return promise;
}
const fold = (s) => String(s).normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd').toLowerCase().replace(/\s+/g, ' ').trim();
/** Thông báo lỗi Odoo an toàn: giữ câu do app tạo sẵn, không phản chiếu lỗi hệ thống có thể chứa cấu hình */
const odooErr = (e) => {
  const m = e?.message;
  if (m && !/[\x00]|PASSWORD|SECRET_KEY|Bearer\s+\S{8,}/i.test(m)
    && /^(Odoo đang không phản hồi|Địa chỉ Odoo|Không đăng nhập|Admin chưa|Không kết nối)/.test(m)) return m;
  return e.cause?.code || e.code || 'NETWORK';
};
const unescape = (s) => s.replace(/&(quot|amp|lt|gt|apos|#\d+);/g, (_, e) => ({ quot: '"', amp: '&', lt: '<', gt: '>', apos: "'" })[e] ?? String.fromCharCode(e.slice(1)));

/** Odoo/Cloudflare trả trang HTML thay vì JSON (máy chủ tắt, sai địa chỉ): báo mã HTTP bằng lời QC hiểu được */
export const notJson = (status) => new Error(status >= 500
  ? `Odoo đang không phản hồi (HTTP ${status}), máy chủ có thể đang tắt hoặc đang khởi động lại. Thử lại sau vài phút, nếu vẫn lỗi báo admin`
  : `Địa chỉ Odoo trả về trang web thay vì dữ liệu (HTTP ${status}). Admin kiểm tra địa chỉ trong Cấu hình dự án`);

export const isRedirect = isRedirectOf;

/** Lỗi chuyển hướng của request Odoo (dùng chung cách báo với API AI và webhook) */
export const redirectError = (r, base) => redirectErrorOf(r, base, 'Odoo');

/** Odoo client theo cấu hình hiện tại; đăng nhập lại khi phiên hết hạn */
export function client(s) {
  if (!s.odooUrl || !s.odooUser || !s.odooPassword) throw new Error('Admin chưa cấu hình kết nối Odoo');
  const base = withScheme(s.odooUrl);
  const key = `${base}|${s.odooDb}|${s.odooUser}|${s.odooPassword}`;
  const login = () => cached(`session|${key}`, async () => {
    const r = await fetch(`${base}/web/session/authenticate`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(20_000), redirect: 'manual',
      body: JSON.stringify({ jsonrpc: '2.0', method: 'call', params: { db: s.odooDb, login: s.odooUser, password: s.odooPassword } }),
    });
    if (isRedirect(r)) throw redirectError(r, base);
    const d = await r.json().catch(() => { throw notJson(r.status); });
    if (!d.result?.uid) throw new Error('Không đăng nhập được Odoo, admin kiểm tra trang Cấu hình');
    return { cookie: r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; '), context: d.result.user_context };
  });
  async function req(path, params, retry = true) {
    const sessionKey = `session|${key}`;
    const { cookie } = await login();
    const r = await fetch(base + path, params
      ? { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify({ jsonrpc: '2.0', method: 'call', params }), signal: AbortSignal.timeout(20_000), redirect: 'manual' }
      : { headers: { cookie }, signal: AbortSignal.timeout(20_000), redirect: 'manual' });
    if (isRedirect(r)) throw redirectError(r, base);
    const d = await r.json().catch(() => null);
    const expired = !d || d.error?.code === 100;
    if (expired && retry) {
      const hit = cache.get(sessionKey);
      if (hit?.value?.cookie === cookie) cache.delete(sessionKey);
      return req(path, params, false);
    }
    if (!d) throw notJson(r.status);
    if (d.error) throw new Error(d.error.data?.message || d.error.message);
    return params ? d.result : d;
  }
  const kw = async (model, method, kwargs) => req(`/web/dataset/call_kw/${model}/${method}`, { model, method, args: [], kwargs: { ...kwargs, context: (await login()).context } });
  return { key, req, kw, lang: async () => (await login()).context?.lang };
}

/** Đường dẫn menu như QC viết: "App > Mục > Menu" → id action */
function menus(odoo) {
  return cached(`menus|${odoo.key}`, async () => {
    const all = await odoo.req('/web/webclient/load_menus');
    const out = new Map();
    const walk = (id, names) => {
      const m = all[id];
      const n = [...names, m.name];
      // menu cấp 4 hiện trong dropdown dưới tiêu đề cấp 3; bước "mở menu" chỉ cần App > Mục > Menu
      const path = (n.length > 3 ? [n[0], n[1], n.at(-1)] : n).join(' > ');
      if (m.actionID && !out.has(path)) out.set(path, m.actionID);
      m.children.forEach((c) => walk(c, n));
    };
    all.root.children.forEach((c) => walk(c, []));
    return out;
  });
}

/** Nhãn trên form mở từ menu: field có nhãn, nút, trạng thái (statusbar) */
function form(odoo, actionId) {
  return cached(`form|${odoo.key}|${actionId}`, async () => {
    const action = await odoo.req('/web/action/load', { action_id: actionId });
    if (!action.res_model) return null;
    const viewId = action.views?.find((v) => v[1] === 'form')?.[0] || false;
    const { views, models } = await odoo.kw(action.res_model, 'get_views', { views: [[viewId, 'form']] });
    const fields = models[action.res_model].fields;
    const info = { model: action.res_model, fields: new Map(), buttons: new Set(CLIENT_BUTTONS), states: [] };
    // Duyệt thẻ XML: bỏ qua phần ẩn cố định (invisible="1") và view con của one2many (list/kanban/form lồng)
    const stack = [];
    for (const [, close, tag, rawAttrs, selfClose] of views.form.arch.matchAll(/<(\/?)([\w.-]+)((?:\s+[\w.:-]+="[^"]*")*)\s*(\/?)>/g)) {
      if (close) { stack.pop(); continue; }
      const a = Object.fromEntries([...rawAttrs.matchAll(/([\w.:-]+)="([^"]*)"/g)].map(([, k, v]) => [k, unescape(v)]));
      const parent = stack.at(-1);
      const skip = !!parent?.skip || (stack.length > 0 && ['list', 'tree', 'kanban', 'form'].includes(tag)) || /^(1|True)$/.test(a.invisible || '');
      if (!selfClose) stack.push({ tag, skip });
      if (skip) continue;
      const add = (name, label) => label && fields[name] && !info.fields.has(label) && info.fields.set(label, fields[name]);
      if (tag === 'field' && parent?.tag === 'group' && a.nolabel !== '1') add(a.name, a.string || fields[a.name]?.string);
      if (tag === 'label' && a.for) add(a.for, a.string || fields[a.for]?.string);
      if (tag === 'button' && a.string) info.buttons.add(a.string);
      if (tag === 'field' && a.widget === 'statusbar') {
        const f = fields[a.name];
        info.states = f.type === 'selection' ? f.selection.map((x) => x[1]) : (await odoo.kw(f.relation, 'name_search', { name: '', limit: 50 })).map((x) => x[1]);
      }
    }
    return info;
  });
}

/** Giá trị gợi ý cho 1 field: tên bản ghi có sẵn (many2one) hoặc lựa chọn (selection) */
async function values(odoo, field, typed) {
  if (field?.relation && /2one|2many/.test(field.type)) return (await odoo.kw(field.relation, 'name_search', { name: typed, limit: 20 })).map((x) => x[1]);
  if (field?.type === 'selection') return field.selection.map((x) => x[1]);
  return [];
}

const products = async (odoo, typed) => (await odoo.kw('product.product', 'name_search', { name: typed, limit: 20 })).map((x) => x[1]);

/** Bước Gherkin → { name, args } nếu là hành động có trong SLOTS (all = mọi hành động trong keywords.json). Đủ dấu "" mới khớp. */
function parseStep(line, all = false) {
  const body = line.replace(/^\s*(Biết|Khi|Thì|Và|Nhưng|\*)\s+/, '');
  for (const [name, pattern] of Object.entries(keywords)) {
    if (!all && !SLOTS[name]) continue;
    const re = new RegExp(`^${pattern.split('{string}').map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('"([^"]*)"')}$`, 'i');
    const m = re.exec(body.trim());
    if (m) return { name, args: m.slice(1) };
  }
  return null;
}
// shortcut: menu đang mở = bước "mở menu" gần nhất phía trên, kể cả ở kịch bản trước; kịch bản quên mở menu thì AI kiểm tra sẽ nhắc
const menuAbove = (lines, i) => { for (let j = i - 1; j >= 0; j--) { const st = parseStep(lines[j]); if (st?.name === 'Mở menu') return st.args[0]; } return null; };
const findMenu = async (odoo, path) => { const all = await menus(odoo); const p = fold(path); for (const [k, id] of all) if (fold(k) === p) return id; return null; };
const has = (list, x) => list.some((y) => fold(y) === fold(x));
const findLabel = (map, label) => { const l = fold(label); for (const [k, v] of map) if (fold(k) === l) return v; return undefined; };

/**
 * Gợi ý cho ô "" chứa con trỏ (pos = vị trí trong text).
 * @returns {Promise<{kind?: string, items: string[], start?: number, end?: number, closed?: boolean, error?: string}>} start..end là phần chữ giữa 2 dấu " cần thay
 */
export async function suggest(s, text, pos) {
  const lineStart = text.lastIndexOf('\n', pos - 1) + 1;
  const lineEnd = text.indexOf('\n', pos) === -1 ? text.length : text.indexOf('\n', pos);
  const line = text.slice(lineStart, lineEnd);
  const col = pos - lineStart;
  const quotes = [...line.matchAll(/"/g)].map((m) => m.index);
  const open = quotes.findIndex((q, i) => i % 2 === 0 && q < col && (quotes[i + 1] === undefined || col <= quotes[i + 1]));
  if (open === -1) return { items: [] };
  const slot = open / 2;
  const head = fold(line.slice(0, quotes[0]).replace(/^\s*(Biết|Khi|Thì|Và|Nhưng|\*)\s+/, ''));
  const name = Object.keys(SLOTS).find((n) => fold(keywords[n]?.split('{string}')[0] || '\0') === head);
  const kind = SLOTS[name]?.[slot];
  if (!kind) return { items: [] };
  const typed = line.slice(quotes[open] + 1, col);
  const closed = quotes[open + 1] !== undefined;
  const range = { kind, start: lineStart + quotes[open] + 1, end: lineStart + (closed ? quotes[open + 1] : line.length), closed };
  try {
    const odoo = client(s);
    let items = [];
    if (kind === 'menu') items = [...(await menus(odoo)).keys()];
    else {
      const menu = menuAbove(text.split('\n'), text.slice(0, lineStart).split('\n').length - 1);
      const id = menu && await findMenu(odoo, menu);
      if (!id) return { ...range, items: [], error: menu ? `Không thấy menu "${menu}" trên Odoo` : 'Thêm bước "mở menu" phía trên để có gợi ý' };
      const f = await form(odoo, id);
      if (!f) return { ...range, items: [] };
      if (kind === 'button') items = [...f.buttons];
      if (kind === 'field') items = [...f.fields.keys()];
      if (kind === 'state') items = f.states;
      if (kind === 'product') return { ...range, items: await products(odoo, typed) };
      if (kind === 'value') {
        const field = findLabel(f.fields, line.slice(quotes[0] + 1, quotes[1]));
        return { ...range, items: (await values(odoo, field, typed)).slice(0, 30) };
      }
    }
    const t = fold(typed);
    return { ...range, items: items.filter((x) => fold(x).includes(t)).slice(0, 30) };
  } catch (e) {
    return { ...range, items: [], error: `Không lấy được gợi ý từ Odoo: ${odooErr(e)}` };
  }
}

/** Nhãn gần giống nhất trong danh sách (sai chính tả nhẹ, hoặc menu thiếu "App > " ở đầu); hòa hoặc quá xa thì undefined để không đoán bừa */
export function nearest(list, target) {
  const t = fold(target), max = Math.max(1, Math.floor(t.length / 4));
  const tail = list.filter((x) => fold(x).endsWith(` > ${t}`));
  if (tail.length === 1) return tail[0];
  const ranked = list.map((x) => [lev(fold(x), t), x]).sort((a, b) => a[0] - b[0]);
  return ranked[0] && ranked[0][0] <= max && (!ranked[1] || ranked[1][0] > ranked[0][0]) ? ranked[0][1] : undefined;
}

/** Cảnh báo nhãn trong kịch bản không thấy trên Odoo (không chặn lưu/chạy, vì nút trong cửa sổ bật lên không có trên form) */
export const labelWarnings = async (s, text, name) => (await scanLabels(s, text, name)).warnings;

/** Giá trị giữ chỗ AI/QC để lại chờ điền ("<QC điền kho>", "[QC điền kho]", "Kho cần QC điền"): không phải dữ liệu Odoo nên không đối chiếu với Odoo */
export const isPlaceholder = (v) => /QC điền/i.test(v) || /^<[^<>]+>$/.test(v) || /^\[[^\]]+\]$/.test(v);

/**
 * Như labelWarnings, kèm gợi ý sửa và phân loại:
 * - fixes: nhãn không thấy mà có đúng một nhãn gần giống trên Odoo thì đề nghị đổi (soft = có thể là nút/ô trong cửa sổ bật lên nên chỉ sửa từng dòng).
 * - placeholders: giá trị giữ chỗ gom theo (hành động, ô, giá trị) để QC điền một lần cho mọi dòng; mỗi nhóm có một dòng trong warnings.
 * - bước nút/ô/trạng thái trong màn hình bán hàng POS (sau "mở quầy", hoặc form pos.*) không đối chiếu với form Odoo, chỉ đếm vào counts.pos.
 * @returns {Promise<{warnings: string[], fixes: {line: number, old: string, text: string, why: string, soft: true}[], placeholders: {label: string, value: string, lines: number[]}[], counts: {placeholder: number, data: number, popup: number, other: number, pos: number}}>}
 */
export async function scanLabels(s, text, name = 'kịch bản') {
  try {
    const odoo = client(s);
    const lines = text.split('\n');
    const out = [], fixes = [], groups = new Map(), counts = { placeholder: 0, data: 0, popup: 0, other: 0, pos: 0 };
    const warn = (kind, msg) => { counts[kind]++; out.push(msg); };
    const suggestFix = (i, from, list) => {
      const to = nearest(list, from);
      if (to) fixes.push({ line: i + 1, old: lines[i].trim(), text: lines[i].replace(`"${from}"`, () => `"${to}"`), why: 'nhãn gần giống nhất có trên Odoo', soft: true });
    };
    let pos = false; // đang ở màn hình bán hàng POS (sau "mở quầy", tới khi mở menu khác)
    for (const [i, line] of lines.entries()) {
      if (/^\s*(Khung )?kịch bản/i.test(line)) pos = false; // mỗi kịch bản chạy độc lập từ đầu
      const any = parseStep(line, true);
      if (!any) continue;
      // Excel được chuyển sang Gherkin nên số dòng không khớp file gốc; ghi kèm nội dung bước
      const at = name.endsWith('.xlsx') ? `${name}, bước "${line.replace(/^\s*\*\s*/, '')}"` : `${name} (${i + 1})`;
      pos = any.name === 'Mở quầy' || (pos && !['Mở menu', 'Đóng quầy'].includes(any.name));
      const ph = any.args.findIndex(isPlaceholder);
      if (ph >= 0) {
        const value = any.args[ph], label = ph === 1 && any.args[0] ? `ô "${any.args[0]}"` : any.name.toLowerCase();
        const key = `${label}|${value}`;
        if (!groups.has(key)) groups.set(key, { label, value, kind: any.name, pos, lines: [] });
        groups.get(key).lines.push(i + 1);
        counts.placeholder++;
        continue;
      }
      const st = parseStep(line);
      if (!st) continue;
      if (st.name === 'Mở menu') {
        if (!(await findMenu(odoo, st.args[0]))) { warn('other', `${at}: không thấy menu "${st.args[0]}" trên Odoo. Viết đúng chữ trên thanh menu, dạng "App > Mục > Menu"`); suggestFix(i, st.args[0], [...(await menus(odoo)).keys()]); }
        continue;
      }
      if (st.name === 'Thêm dòng sản phẩm') {
        if (!(await products(odoo, st.args[0])).some((x) => fold(x).includes(fold(st.args[0])))) warn('data', `${at}: Odoo chưa có sản phẩm "${st.args[0]}" để thêm dòng`);
        continue;
      }
      if (pos) { counts.pos++; continue; }
      const id = await findMenu(odoo, menuAbove(lines, i) || '');
      const f = id && await form(odoo, id);
      if (!f) continue;
      if (f.model.startsWith('pos.')) { counts.pos++; continue; } // menu POS mở ra form cấu hình/đơn, còn bước thật chạy trong màn hình bán hàng
      const [a, b] = st.args;
      if (st.name === 'Bấm nút' && !has([...f.buttons], a)) { warn('popup', `${at}: form ${f.model} không có nút "${a}". Nếu nút nằm trong cửa sổ bật lên thì bỏ qua cảnh báo này`); suggestFix(i, a, [...f.buttons]); }
      if (st.name === 'Kiểm tra trạng thái' && f.states.length && !has(f.states, a)) { warn('other', `${at}: trạng thái "${a}" không có, các trạng thái: ${f.states.join(', ')}`); suggestFix(i, a, f.states); }
      if (st.name === 'Nhập' || st.name === 'Kiểm tra trường') {
        const field = findLabel(f.fields, a);
        if (!field) { warn('popup', `${at}: form ${f.model} không có ô "${a}". Nếu ô nằm trong cửa sổ bật lên thì bỏ qua cảnh báo này`); suggestFix(i, a, [...f.fields.keys()]); }
        else if (st.name === 'Nhập' && field.type === 'many2one' && !(await values(odoo, field, b)).some((x) => fold(x).includes(fold(b)))) warn('data', `${at}: Odoo chưa có "${b}" để chọn cho ô "${a}"`);
      }
    }
    const placeholders = [...groups.values()];
    for (const g of placeholders) out.push(`${name} (${g.lines[0]}): còn giá trị giữ chỗ "${g.value}" ở ${g.label} (${g.lines.length} dòng: ${g.lines.join(', ')}). QC cần điền giá trị thật`);
    return { warnings: out, fixes, placeholders, counts };
  } catch (e) {
    // templates.html tách dòng này khỏi danh sách nhãn lệch bằng tiền tố "Không kiểm tra được"
    return { warnings: [`Không kiểm tra được nhãn với Odoo: ${odooErr(e)}`], fixes: [], placeholders: [], counts: {} };
  }
}

/** Mọi đường dẫn menu mở được trên Odoo, để AI sinh kịch bản chỉ chọn menu có thật */
export async function menuPaths(s) {
  return [...(await menus(client(s))).keys()];
}

/** Nhãn thật cho các menu dùng trong kịch bản, gửi kèm cho AI kiểm tra */
export async function labelHint(s, text) {
  try {
    const odoo = client(s);
    const used = [...new Set(text.split('\n').map(parseStep).filter((st) => st?.name === 'Mở menu').map((st) => st.args[0]))];
    const parts = [];
    for (const m of used) {
      const id = await findMenu(odoo, m);
      const f = id && await form(odoo, id);
      // menu mở bằng server action/danh sách không có form để đọc nhãn: vẫn là menu có thật
      parts.push(f ? `Menu "${m}" (form ${f.model}):\n- Ô: ${[...f.fields.keys()].join(' | ')}\n- Nút: ${[...f.buttons].join(' | ')}\n- Trạng thái: ${f.states.join(' | ')}` : id ? `Menu "${m}": có trên Odoo (máy không đọc được nhãn ô/nút của màn hình này, không kết luận gì về chúng)` : `Menu "${m}": không có trên Odoo`);
    }
    return parts.length ? `Nhãn thật đọc từ Odoo (ô/nút trong cửa sổ bật lên không có trong danh sách):\n${parts.join('\n')}` : '';
  } catch {
    return '';
  }
}

// Ô điền được trong từng hành động (vị trí đối số): còn lại là cấu trúc kịch bản (menu, nút, nhãn ô...) nên không tự điền bừa
const FILLABLE = { 'Nhập': [1], 'Kiểm tra trường': [1], 'Sửa dòng': [1], 'Kiểm tra dòng': [1], 'Thêm dòng sản phẩm': [0, 1], 'Chọn sản phẩm': [0, 1] };
const PRODUCT_STEPS = ['Thêm dòng sản phẩm', 'Chọn sản phẩm'];

/** Ngày hôm nay theo định dạng ngày của ngôn ngữ tài khoản Odoo (%d/%m/%Y...), mặc định MM/DD/YYYY */
async function today(odoo, withTime) {
  let fmt = '%m/%d/%Y';
  try {
    const lang = await odoo.lang();
    const [r] = lang ? await odoo.kw('res.lang', 'search_read', { domain: [['code', '=', lang]], fields: ['date_format'], limit: 1 }) : [];
    if (r?.date_format) fmt = r.date_format;
  } catch {}
  const d = new Date(), p = (n) => String(n).padStart(2, '0');
  const day = fmt.replace(/%([dmYy])/g, (_, c) => ({ d: p(d.getDate()), m: p(d.getMonth() + 1), Y: d.getFullYear(), y: String(d.getFullYear()).slice(2) })[c]);
  return withTime ? `${day} 09:00:00` : day;
}

const phCore = (value) => value.replace(/QC điền/gi, ' ').replace(/[<>[\]]/g, ' ').replace(/\s+/g, ' ').trim();

/** Dữ liệu mẫu theo ý nghĩa của giá trị giữ chỗ ("<QC điền mã loại NCC>" → "TEST-K3F9"); sfx làm giá trị không trùng giữa các lần chạy */
export function sample(label, value, sfx) {
  const core = phCore(value);
  const f = ` ${fold(`${label} ${core}`)} `;
  const num = parseInt(sfx, 36) || 0;
  if (/ (email|mail) /.test(f)) return `test.${sfx.toLowerCase()}@example.com`;
  if (/ (dien thoai|sdt|phone|mobile|di dong) /.test(f)) return `09${10000000 + (num % 90000000)}`;
  if (/ (mst|ma so thue|tax id|vat) /.test(f)) return String(1000000000 + (num % 9000000000));
  if (/ (ma|code|sku|barcode|ref|ma so) /.test(f)) return `TEST-${sfx}`;
  if (/ (so luong|qty|quantity|sl) /.test(f)) return '1';
  if (/ (ty le|percent|phan tram) /.test(f)) return '10';
  if (/ (gia|don gia|price|chi phi|cost|amount|so tien|thanh tien|tien) /.test(f)) return '100000';
  if (/ (dia chi|address) /.test(f)) return '123 Đường Test, Hà Nội';
  const name = core.replace(/^(tên|ten)\s+/i, '').trim() || label.replace(/^ô "|"$/g, '');
  return `Test ${name} ${sfx}`;
}

/**
 * Tự điền dữ liệu test cho mọi nhóm giá trị giữ chỗ (không dùng AI, không ghi gì lên Odoo hay lên file).
 * Ưu tiên bản ghi có thật trên Odoo (many2one, selection, sản phẩm); không có thì dùng dữ liệu mẫu theo ý nghĩa giá trị giữ chỗ.
 * @returns {Promise<{groups: {value: string, from: 'odoo'|'sample'|null, note?: string, options?: string[]}[], error?: string}>} groups cùng thứ tự với placeholders của scanLabels
 */
export async function autofill(s, text, seed = Date.now()) {
  const scan = await scanLabels(s, text);
  if (!scan.placeholders.length && scan.warnings[0]?.startsWith('Không kiểm tra được')) return { groups: [], error: scan.warnings[0] };
  const odoo = client(s), lines = text.split('\n'), sfx = (Math.abs(Number(seed)) % 1679616).toString(36).toUpperCase().padStart(4, '0');
  const forms = new Map(), lists = new Map();
  // mỗi ô/loại chỉ hỏi Odoo một lần (danh sách đầu tiên), rồi chọn dòng khớp chữ trong giá trị giữ chỗ, không khớp thì lấy dòng đầu
  const pick = async (key, load, core) => {
    if (!lists.has(key)) lists.set(key, await load());
    const list = lists.get(key), c = fold(core);
    return (c && list.find((x) => fold(x).includes(c))) || list[0];
  };
  const alts = (key, v) => lists.get(key).filter((x) => x !== v).slice(0, 5); // để QC chọn lại ngay trong khung xem trước
  // liên hệ: bỏ tài khoản đăng nhập (Administrator, OdooBot...) vì không phải khách hàng/nhà cung cấp thật; không còn ai thì lấy như cũ
  // search_read thay vì name_search vì tham số lọc của name_search đổi tên giữa các bản Odoo (args → domain)
  const partners = async (field) => { const l = await odoo.kw(field.relation, 'search_read', { domain: [['user_ids', '=', false]], fields: ['display_name'], limit: 20 }).then((r) => r.map((x) => x.display_name)).catch(() => []); return l.length ? l : values(odoo, field, ''); };
  const formAt = async (i) => {
    const id = await findMenu(odoo, menuAbove(lines, i) || '');
    if (!id) return null;
    if (!forms.has(id)) forms.set(id, await form(odoo, id).catch(() => null));
    return forms.get(id);
  };
  const groups = [];
  for (const g of scan.placeholders) {
    const i = g.lines[0] - 1, step = parseStep(lines[i], true), ph = step ? step.args.findIndex(isPlaceholder) : -1;
    const core = phCore(g.value).replace(/^(tên|ten|mã|số)\s+/i, '');
    if (!step || !FILLABLE[step.name]?.includes(ph)) { groups.push({ value: '', from: null, note: 'Là tên menu, nút hoặc ô của kịch bản, QC chọn tay' }); continue; }
    try {
      if (PRODUCT_STEPS.includes(step.name) && ph === 0) {
        const p = await pick('product', () => products(odoo, ''), core);
        groups.push(p ? { value: p, from: 'odoo', options: alts('product', p) } : { value: '', from: null, note: 'Odoo chưa có sản phẩm nào' });
        continue;
      }
      if (PRODUCT_STEPS.includes(step.name)) { groups.push({ value: '1', from: 'sample' }); continue; }
      const label = step.args[0];
      const f = !g.pos && ['Nhập', 'Kiểm tra trường'].includes(step.name) ? await formAt(i) : null;
      const field = f && findLabel(f.fields, label);
      if (field && (field.relation || field.type === 'selection')) {
        const key = `${field.relation || 'sel'}|${label}`;
        const v = await pick(key, () => (field.relation === 'res.partner' ? partners(field) : values(odoo, field, '')), core);
        groups.push(v ? { value: v, from: 'odoo', options: alts(key, v) } : { value: sample(g.label, g.value, sfx), from: 'sample', note: `Odoo chưa có dữ liệu cho ô "${label}", cần tạo trước hoặc đổi giá trị` });
      } else if (field && /^(date|datetime)$/.test(field.type)) groups.push({ value: await pick(`today|${field.type}`, async () => [await today(odoo, field.type === 'datetime')], ''), from: 'sample' });
      else if (field && /^(integer|float|monetary)$/.test(field.type)) groups.push({ value: /^(gia|don gia)/.test(fold(label)) ? '100000' : '10', from: 'sample' });
      else groups.push({ value: sample(g.label, g.value, sfx), from: 'sample' });
    } catch (e) {
      groups.push({ value: sample(g.label, g.value, sfx), from: 'sample', note: `Không lấy được dữ liệu từ Odoo: ${odooErr(e)}` });
    }
  }
  return { groups };
}
