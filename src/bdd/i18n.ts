import type { APIRequestContext } from '@playwright/test';

/**
 * Kịch bản viết lẫn tiếng Anh ("New", "Save") và tiếng Việt ("Liên hệ > Cấu hình"), còn tài khoản Odoo có thể đang để tiếng nào cũng được.
 * Module này đổi nhãn trong kịch bản sang chữ đang hiện trên màn hình theo ngôn ngữ của tài khoản, bằng bản dịch của chính máy chủ Odoo
 * (nhãn nút/chữ của giao diện: /web/webclient/translations; tên menu: ir.ui.menu theo từng ngôn ngữ). Lỗi mạng thì bỏ qua, không làm hỏng test.
 */

export type Pack = { cur: string; fwd: Map<string, Map<string, string>> };
export type MenuRow = { id: number; parent: number | false; names: Record<string, string> };

/** Bản dịch ngôn ngữ `cur` + ngôn ngữ khác của chữ `label`: toàn bộ cách viết tương đương, đã đổi sang chữ của `cur`. */
export function labelAliases(pack: Pack, label: string): string[] {
  const ids = new Set([label]);
  for (const map of pack.fwd.values()) for (const [id, str] of map) if (str === label) ids.add(id);
  const out = new Set<string>();
  for (const id of ids) {
    const s = pack.cur === 'en_US' ? id : pack.fwd.get(pack.cur)?.get(id);
    if (s && s !== label) out.add(s);
  }
  return [...out].slice(0, 6);
}

/** Mọi mục nằm dưới `level` ở bất kỳ độ sâu nào. */
function descendants(rows: MenuRow[], level: MenuRow[]): MenuRow[] {
  const out: MenuRow[] = [];
  for (let next = level; next.length; out.push(...next)) {
    const ids = new Set(next.map((r) => r.id));
    next = rows.filter((r) => r.parent && ids.has(r.parent));
  }
  return out;
}

/** "Liên hệ > Cấu hình" (hoặc "Contacts > Configuration") → tên menu theo ngôn ngữ `cur`; đoạn nào không tìm thấy thì giữ nguyên chữ gốc. */
export function localizeMenu(rows: MenuRow[], cur: string, path: string[]): string[] {
  let level: MenuRow[] = rows.filter((r) => !r.parent);
  const out: string[] = [];
  for (const token of path) {
    const same = (r: MenuRow) => Object.values(r.names).some((n) => n.trim().toLowerCase() === token.trim().toLowerCase());
    // mục có thể nằm dưới một tiêu đề nhóm của dropdown (Cấu hình > Thông tin liên hệ > Độ tuổi): không thấy ở cấp kế thì tìm sâu hơn
    const hit = level.filter(same);
    const found = hit.length ? hit : descendants(rows, level).filter(same);
    if (!found.length) { out.push(token); level = []; continue; }
    out.push(found[0].names[cur] ?? token);
    const ids = new Set(found.map((r) => r.id));
    level = rows.filter((r) => r.parent && ids.has(r.parent));
  }
  return out;
}

const TTL = 10 * 60e3;
const cache = new Map<string, { at: number; value: Promise<any> }>();
function cached<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.value;
  const value = fn().catch((e) => { cache.delete(key); throw e; });
  cache.set(key, { at: Date.now(), value });
  return value;
}

const rpc = async (request: APIRequestContext, model: string, method: string, args: unknown[] = [], kwargs: Record<string, unknown> = {}) => {
  const res = await request.post(`/web/dataset/call_kw/${model}/${method}`, { data: { jsonrpc: '2.0', method: 'call', params: { model, method, args, kwargs } } });
  const body = await res.json();
  if (body.error) throw new Error(body.error.data?.message ?? body.error.message);
  return body.result;
};

async function langs(request: APIRequestContext, key: string): Promise<string[]> {
  return cached(`langs|${key}`, async () => (await rpc(request, 'res.lang', 'get_installed')).map((l: [string, string]) => l[0]));
}

async function translations(request: APIRequestContext, key: string, lang: string): Promise<Map<string, string>> {
  return cached(`tr|${key}|${lang}`, async () => {
    const res = await request.get(`/web/webclient/translations?lang=${encodeURIComponent(lang)}`);
    const mods = (await res.json()).modules ?? {};
    const map = new Map<string, string>();
    for (const m of Object.values<any>(mods)) {
      const msgs = Array.isArray(m.messages) ? m.messages.map((x: any) => [x.id, x.string]) : Object.entries(m.messages ?? {});
      for (const [id, str] of msgs) if (!map.has(id)) map.set(id, str as string);
    }
    return map;
  });
}

/** Ngôn ngữ giao diện của tài khoản đang đăng nhập trong `request`. */
const langOf = new WeakMap<APIRequestContext, string>();
/** Đăng nhập lại tài khoản khác trên cùng trang (vai trò) vẫn dùng chung `page.request`: quên ngôn ngữ đã nhớ để đọc lại. */
export const forgetLang = (request: APIRequestContext) => { langOf.delete(request); };
const currentLang = async (request: APIRequestContext): Promise<string> => {
  const hit = langOf.get(request);
  if (hit) return hit;
  const lang = (await rpc(request, 'res.users', 'context_get')).lang || 'en_US';
  langOf.set(request, lang);
  return lang;
};

/** `key` = địa chỉ + database Odoo, để bản dịch lưu lại cho cả lần chạy. */
export async function aliases(request: APIRequestContext, key: string, label: string): Promise<string[]> {
  try {
    const [cur, all] = [await currentLang(request), await langs(request, key)];
    const fwd = new Map<string, Map<string, string>>();
    for (const l of all.filter((x) => x !== 'en_US')) fwd.set(l, await translations(request, key, l));
    return labelAliases({ cur, fwd }, label);
  } catch {
    return [];
  }
}

export async function menuPath(request: APIRequestContext, key: string, path: string[]): Promise<string[]> {
  try {
    const [cur, all] = [await currentLang(request), await langs(request, key)];
    const rows = await cached(`menus|${key}`, async () => {
      const byId = new Map<number, MenuRow>();
      for (const lang of all) {
        const list = await rpc(request, 'ir.ui.menu', 'search_read', [[]], { fields: ['name', 'parent_id'], context: { lang } });
        for (const m of list) {
          const row: MenuRow = byId.get(m.id) ?? { id: m.id, parent: m.parent_id ? m.parent_id[0] : false, names: {} };
          row.names[lang] = m.name;
          byId.set(m.id, row);
        }
      }
      return [...byId.values()];
    });
    return localizeMenu(rows, cur, path);
  } catch {
    return path;
  }
}

/** Nhãn field của model theo ngôn ngữ của tài khoản (field tự thêm thường chỉ có nhãn Việt trong kịch bản, giao diện tiếng Anh hiện bản dịch). */
export async function fieldAliases(request: APIRequestContext, key: string, label: string): Promise<string[]> {
  try {
    const [cur, all] = [await currentLang(request), await langs(request, key)];
    return await cached(`field|${key}|${cur}|${label}`, async () => {
      const ids = new Set<number>();
      for (const lang of all) {
        const rows = await rpc(request, 'ir.model.fields', 'search_read', [[['field_description', '=', label]]], { fields: ['id'], limit: 20, context: { lang } });
        rows.forEach((r: { id: number }) => ids.add(r.id));
      }
      if (!ids.size) return [];
      const rows = await rpc(request, 'ir.model.fields', 'read', [[...ids], ['field_description']], { context: { lang: cur } });
      return [...new Set<string>(rows.map((r: { field_description: string }) => r.field_description))].filter((n) => n && n !== label).slice(0, 6);
    });
  } catch {
    return [];
  }
}
