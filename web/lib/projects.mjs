// Dự án → Môi trường (kết nối Odoo) + tài khoản QC được giao dự án. Lưu ở runs/projects.json (ổ dữ liệu của server).
// Mật khẩu Odoo và API key AI được mã hoá AES-256-GCM; khoá lấy từ SECRET_KEY trong .env, không có thì tự sinh ở runs/.secret-key.
import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { withScheme } from './odoo-labels.mjs';
import { CHANNELS, dueSlot } from './schedule.mjs';

const FIELDS = Object.values(CHANNELS).flatMap((c) => c.fields);
export const DEFAULT_PROJECT = 'default';
/** Lỗi do người dùng nhập sai: trả 400 kèm thông báo, không phải lỗi server */
export class Invalid extends Error {}
const MAX_TICKETS = 1000;
const need = (ok, msg) => { if (!ok) throw new Invalid(msg); };

/** Vai trò ghi sẵn cho tài khoản test chính của môi trường (tag @vai-tro-mac-dinh); vai trò thêm không được trùng tên này */
export const DEFAULT_ROLE = 'Mặc định';
export const slug = (s) => String(s).normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);

/** Chuẩn hoá origin (scheme + host + port), URL không hợp lệ trả về '' */
function originOf(url) {
  if (!url || typeof url !== 'string' || !url.trim()) return '';
  try {
    return new URL(withScheme(url.trim())).origin;
  } catch {
    return '';
  }
}

/** Kiểm tra hai URL có cùng origin hay không. URL không hợp lệ coi như khác origin */
export function sameOrigin(a, b) {
  const oA = originOf(a), oB = originOf(b);
  return Boolean(oA && oB && oA === oB);
}

/** So sánh cấu hình AI có cùng nhà cung cấp và cùng origin baseUrl hay không */
export function isSameAiTarget(savedAi, newAi) {
  const oldProv = (savedAi?.provider || '').trim();
  const newProv = (newAi?.provider || '').trim();
  if (oldProv !== newProv) return false;

  const oldBase = (savedAi?.baseUrl || '').trim();
  const newBase = (newAi?.baseUrl || '').trim();
  if (!oldBase && !newBase) return true;
  if (!oldBase || !newBase) return false;
  return sameOrigin(oldBase, newBase);
}

/** Cấu hình AI đúng như sẽ được ghi: mọi ô đều là chuỗi đã trim, ô bỏ qua thành rỗng; `seal` để mã hoá key (test dùng bản rõ) */
export function normalizeAiInput(ai = {}, seal = (v) => v) {
  const trim = (v) => String(v ?? '').trim();
  return { provider: trim(ai?.provider), baseUrl: trim(ai?.baseUrl), model: trim(ai?.model), apiKey: trim(ai?.apiKey) ? seal(trim(ai.apiKey)) : '' };
}
const readJson = (file) => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return {}; } };
const writeSecret = (file, data) => { writeFileSync(file + '.tmp', typeof data === 'string' ? data : JSON.stringify(data), { mode: 0o600 }); renameSync(file + '.tmp', file); };

const hashPw = (pw) => { const salt = randomBytes(16); return `scrypt$${salt.toString('base64url')}$${scryptSync(pw, salt, 32).toString('base64url')}`; };
const checkPw = (pw, stored) => {
  const [, salt, h] = stored.split('$');
  const got = scryptSync(pw, Buffer.from(salt, 'base64url'), 32);
  const want = Buffer.from(h, 'base64url');
  return got.length === want.length && timingSafeEqual(got, want);
};

/**
 * @param {{ root: string, secret?: string, qcUser: string, reserved?: string[], legacy?: Record<string, string> }} o
 * root: thư mục gốc của app; qcUser: tài khoản QC trong .env; reserved: tên không được tạo thành tài khoản mới;
 * legacy: giá trị mặc định từ .env (odooUrl, odooDb, odooUser, odooPassword) dùng khi chuyển cấu hình cũ thành dự án đầu tiên
 */
export function openStore({ root, secret, qcUser, reserved = [], legacy = {} }) {
  const runs = join(root, 'runs');
  mkdirSync(runs, { recursive: true });
  const file = join(runs, 'projects.json');
  const keyFile = join(runs, '.secret-key');
  if (!secret && !existsSync(keyFile)) writeSecret(keyFile, randomBytes(32).toString('hex'));
  const key = createHash('sha256').update(secret || readFileSync(keyFile, 'utf8')).digest();

  const seal = (text) => {
    if (!text) return '';
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', key, iv);
    const ct = Buffer.concat([c.update(text, 'utf8'), c.final()]);
    return 'enc:' + Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64url');
  };
  /** Sai khoá hoặc dữ liệu hỏng → '' (coi như chưa có mật khẩu, admin nhập lại) */
  const unseal = (s) => {
    if (!s?.startsWith('enc:')) return '';
    try {
      const b = Buffer.from(s.slice(4), 'base64url');
      const d = createDecipheriv('aes-256-gcm', key, b.subarray(0, 12));
      d.setAuthTag(b.subarray(12, 28));
      return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
    } catch { return ''; }
  };

  /** Lần đầu chạy bản có Dự án: chuyển dữ liệu cũ thành dự án "default" mà không mất gì (chạy lại an toàn nếu bị ngắt giữa chừng) */
  function migrate() {
    // 1. kịch bản: testcases/*.xlsx, features/** → testcases/default/, features/default/
    for (const dir of ['testcases', 'features']) {
      const d = join(root, dir);
      const dest = join(d, DEFAULT_PROJECT);
      mkdirSync(dest, { recursive: true });
      for (const n of readdirSync(d)) {
        if (n !== DEFAULT_PROJECT && n !== '_excel' && !n.startsWith('.') && !existsSync(join(dest, n))) renameSync(join(d, n), join(dest, n));
      }
    }
    // 2. lịch sử chạy: gắn vào dự án mặc định, đổi đường dẫn file theo chỗ mới
    const prefix = (p) => p.replace(/^(testcases|features)\//, `$1/${DEFAULT_PROJECT}/`);
    for (const id of readdirSync(runs)) {
      const f = join(runs, id, 'meta.json');
      if (!existsSync(f)) continue;
      const m = readJson(f);
      if (!m.id || m.projectId) continue;
      writeFileSync(f, JSON.stringify({ ...m, projectId: DEFAULT_PROJECT, files: m.files?.map(prefix), tests: m.tests?.map((t) => ({ ...t, file: prefix(t.file) })) }));
    }
    // 3. cấu hình kết nối cũ (runs/settings.json, mặc định lấy từ .env) → môi trường đầu tiên + AI của dự án mặc định
    const saved = readJson(join(runs, 'settings.json'));
    const g = (k) => saved[k] || legacy[k] || '';
    const envs = g('odooUrl') ? [{ id: newId('e'), name: 'Môi trường chính', url: g('odooUrl'), db: g('odooDb'), user: g('odooUser'), password: seal(g('odooPassword')) }] : [];
    const ai = { provider: saved.aiProvider || '', baseUrl: saved.aiBaseUrl || '', model: saved.aiModel || '', apiKey: seal(saved.aiApiKey) };
    return { projects: [{ id: DEFAULT_PROJECT, name: 'Dự án mặc định', ai, envs }], users: { [qcUser]: { projects: [DEFAULT_PROJECT] } }, legacy: saved };
  }

  let db;
  const save = () => writeSecret(file, { projects: db.projects, users: db.users });
  if (existsSync(file)) db = readJson(file);
  else {
    const { legacy: saved, ...fresh } = migrate();
    db = fresh;
    save();
    // đã lưu bản mã hoá và đọc lại đúng thì xoá mật khẩu/API key dạng chữ thường trong settings.json cũ
    const env = db.projects[0].envs[0];
    if (env && unseal(env.password) === (saved.odooPassword || legacy.odooPassword || '') && unseal(db.projects[0].ai.apiKey) === (saved.aiApiKey || '')) {
      if (saved.odooPassword || saved.aiApiKey) writeSecret(join(runs, 'settings.json'), { ...saved, odooPassword: '', aiApiKey: '' });
    }
  }
  // tài khoản QC trong .env luôn có mặt; bản ghi không có mật khẩu mà không phải tài khoản đó (đã đổi WEB_USER) thì bỏ
  for (const [u, rec] of Object.entries(db.users)) if (!rec.hash && u !== qcUser) delete db.users[u];
  db.users[qcUser] ??= { projects: [] };
  for (const u of new Set(reserved)) {
    if (db.users[u]?.hash) console.warn(`tài khoản ${u} trong runs/projects.json trùng tài khoản .env, mật khẩu đã lưu của nó bị bỏ qua`);
  }

  const project = (id) => db.projects.find((p) => p.id === id);
  const must = (id) => { const p = project(id); need(p, 'Không có dự án này'); return p; };
  const trim = (v) => String(v ?? '').trim();
  return {
    db, seal, unseal,
    project,
    /** Dự án mà tài khoản được vào. Admin hệ thống thấy tất cả; dự án có `owner` là của riêng người đó nên tài khoản khác không thấy */
    visible: (role, user) => db.projects.filter((p) => (role === 'admin' || (p.owner ? p.owner === user : db.users[user]?.projects.includes(p.id)))),
    /** Tài khoản tự quản lý dự án/môi trường của mình (admin tạo với ô "tự quản lý") */
    selfManaged: (user) => !!db.users[user]?.own,
    /** odooRoles: tài khoản chính (vai trò "Mặc định") + các vai trò thêm, mật khẩu đã giải mã; chỉ dùng để truyền cho tiến trình chạy test */
    conn: (env) => (env ? {
      odooUrl: env.url, odooDb: env.db, odooUser: env.user, odooPassword: unseal(env.password),
      odooRoles: [{ name: DEFAULT_ROLE, user: env.user, password: unseal(env.password) }, ...(env.roles ?? []).map((r) => ({ name: r.name, user: r.user, password: unseal(r.password) }))].map((r) => ({ ...r, slug: slug(r.name) })),
    } : {}),
    /** Vai trò thêm đã đọc từ form (ô mật khẩu trống = giữ mật khẩu đã lưu nếu cùng origin); `plain` = true trả mật khẩu rõ để thử kết nối */
    parseRoles(roles, e, plain, same = true) {
      const out = (roles ?? []).map((r) => {
        const name = trim(r.name), old = same ? e?.roles?.find((o) => o.name.toLowerCase() === name.toLowerCase()) : null;
        need(name && trim(r.user), 'Mỗi vai trò cần có tên và tài khoản Odoo');
        const password = trim(r.password) || (plain ? unseal(old?.password) : old?.password);
        return { name, user: trim(r.user), password: trim(r.password) && !plain ? seal(trim(r.password)) : password };
      });
      for (const r of out) {
        need(slug(r.name) && slug(r.name) !== slug(DEFAULT_ROLE), `Tên vai trò "${r.name}" không hợp lệ hoặc trùng "${DEFAULT_ROLE}" (tài khoản test chính)`);
        need(r.password, same ? `Nhập mật khẩu cho vai trò "${r.name}"` : `Đổi địa chỉ Odoo: nhập lại mật khẩu cho vai trò "${r.name}"`);
      }
      need(new Set(out.map((r) => slug(r.name))).size === out.length, 'Có 2 vai trò trùng tên');
      return out;
    },

    createProject(name, owner) {
      name = trim(name);
      need(name, 'Nhập tên dự án');
      const base = slug(name) || 'du-an';
      let id = base;
      for (let i = 2; project(id); i++) id = `${base}-${i}`;
      db.projects.push({ id, name, ...(owner && { owner }), ai: { provider: '', baseUrl: '', model: '', apiKey: '' }, envs: [] });
      save();
      return id;
    },
    /** Đổi tên và cấu hình AI của dự án; ô API key để trống: cùng provider + origin baseUrl thì giữ nguyên, khác thì xoá */
    saveProject(id, { name, ai }) {
      const p = must(id);
      need(trim(name), 'Nhập tên dự án');
      p.name = trim(name);
      const next = normalizeAiInput(ai, seal); // trường bỏ qua thành rỗng, đúng cấu hình sẽ ghi
      const same = isSameAiTarget(p.ai, next);
      next.apiKey = next.apiKey || (same ? p.ai.apiKey : '');
      p.ai = next;
      save();
    },
    /** Xoá dự án khỏi danh sách và khỏi quyền của mọi tài khoản; dữ liệu trên đĩa do nơi gọi xoá. Không xoá dự án cuối cùng */
    deleteProject(id) {
      const { owner } = must(id);
      need(db.projects.filter((p) => p.owner === owner).length > 1, 'Không xoá được dự án cuối cùng, hãy tạo dự án khác trước');
      db.projects = db.projects.filter((p) => p.id !== id);
      for (const rec of Object.values(db.users)) rec.projects = rec.projects.filter((x) => x !== id);
      save();
    },
    saveEnv(pid, b) {
      const p = must(pid);
      const e = p.envs.find((x) => x.id === b.id);
      need(trim(b.name) && trim(b.url) && trim(b.user), 'Điền đủ tên, địa chỉ và tài khoản test');
      const same = !e || sameOrigin(b.url, e.url);
      need(same ? (e || trim(b.password)) : trim(b.password), same ? 'Nhập mật khẩu cho môi trường mới' : 'Đổi địa chỉ Odoo: nhập lại mật khẩu');
      need(!p.envs.some((x) => x !== e && x.name.toLowerCase() === trim(b.name).toLowerCase()), 'Đã có môi trường trùng tên này');
      // dữ liệu riêng cho bộ test mẫu (demo → thật): bỏ ô trống; dấu " làm hỏng cú pháp Gherkin
      const data = Object.fromEntries(Object.entries(b.data ?? {}).map(([k, v]) => [k, trim(v)]).filter(([, v]) => v));
      need(!Object.values(data).some((v) => /["\n]/.test(v)), 'Dữ liệu mẫu không được chứa dấu " hoặc xuống dòng');
      const next = { id: e?.id ?? newId('e'), name: trim(b.name), url: trim(b.url), db: trim(b.db), user: trim(b.user), data, roles: this.parseRoles(b.roles, e, false, same), password: trim(b.password) ? seal(trim(b.password)) : e.password };
      e ? Object.assign(e, next) : p.envs.push(next);
      save();
    },
    deleteEnv(pid, id) { const p = must(pid); p.envs = p.envs.filter((e) => e.id !== id); p.schedules = (p.schedules ?? []).filter((s) => s.envId !== id); p.tickets = (p.tickets ?? []).filter((t) => t.envId !== id); save(); },

    /** Link ticket (http/https) gắn với 1 kịch bản trên 1 môi trường, dùng lại cho mọi lần chạy. Chỉ lưu link, không tạo hay gửi ticket sang tracker. `url` trống = gỡ link */
    setTicket(pid, b) {
      const p = must(pid);
      need(p.envs.some((e) => e.id === b.envId), 'Môi trường này không còn trong dự án');
      need(typeof b.file === 'string' && b.file && typeof b.title === 'string' && b.title, 'Thiếu kịch bản cần gắn ticket');
      need(b.caseId === undefined || (typeof b.caseId === 'string' && /^[^\s@]{1,100}$/.test(b.caseId)), 'ID kịch bản không hợp lệ');
      // có ID kịch bản: ticket theo ID (đổi tên vẫn giữ), đồng thời thay ticket cũ gắn theo tên của chính kịch bản này
      const sameName = (t) => !t.caseId && t.file === b.file && t.title === b.title;
      const url = trim(b.url), rest = (p.tickets ?? []).filter((t) => !(t.envId === b.envId && (b.caseId ? t.caseId === b.caseId || sameName(t) : sameName(t))));
      let entry; // kiểm hết trước khi đụng tới store: link mới bị từ chối thì link cũ phải còn nguyên
      if (url) {
        let u;
        try { u = new URL(url); } catch {}
        need(u && ['http:', 'https:'].includes(u.protocol) && !u.username && !u.password, 'Nhập link http hoặc https, không chứa tên đăng nhập hay mật khẩu');
        need(u.href.length <= 500, 'Link dài quá 500 ký tự');
        need(rest.length < MAX_TICKETS, `Mỗi dự án gắn tối đa ${MAX_TICKETS} ticket, gỡ bớt ticket đã xong`);
        entry = { envId: b.envId, file: b.file, title: b.title, ...(b.caseId && { caseId: b.caseId }), url: u.href };
      }
      p.tickets = entry ? [...rest, entry] : rest;
      save();
    },

    /** Lịch chạy test tự động: chạy `tag` (trống = mọi kịch bản) trên môi trường `envId` lúc `time` (giờ VN) vào các thứ `days` (0 = Chủ nhật) */
    saveSchedule(pid, b, now = Date.now()) {
      const p = must(pid);
      need(trim(b.name), 'Nhập tên lịch');
      need(p.envs.some((e) => e.id === b.envId), 'Chọn môi trường để chạy');
      need(/^([01]\d|2[0-3]):[0-5]\d$/.test(b.time), 'Giờ chạy không hợp lệ (vd 02:00)');
      const days = [...new Set(b.days ?? [])].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6);
      need(days.length, 'Chọn ít nhất 1 ngày trong tuần');
      p.schedules ??= [];
      const old = p.schedules.find((s) => s.id === b.id);
      const next = { id: old?.id ?? newId('s'), name: trim(b.name), envId: b.envId, tag: trim(b.tag), time: b.time, days, enabled: b.enabled !== false, onlyFail: !!b.onlyFail, lastKey: old?.lastKey, last: old?.last };
      if (!old || old.time !== next.time || old.days.join() !== next.days.join()) {
        const due = dueSlot({ ...next, enabled: true, lastKey: undefined }, now);
        next.lastKey = due ? due.key : undefined; // khung giờ hôm nay đã qua thì hẹn sang lần kế tiếp, chưa qua thì cho chạy hôm nay
      }
      old ? Object.assign(old, next) : p.schedules.push(next);
      save();
    },
    deleteSchedule(pid, id) { const p = must(pid); p.schedules = (p.schedules ?? []).filter((s) => s.id !== id); save(); },
    /** Ghi kết quả lần chạy theo lịch gần nhất (lastKey = ngày VN đã xử lý, để mỗi ngày chỉ chạy 1 lần) */
    markSchedule(pid, id, patch) { const s = project(pid)?.schedules?.find((x) => x.id === id); if (s) { Object.assign(s, patch); save(); } },
    /** Nơi gửi kết quả (các kênh trong CHANNELS). Ô bí mật để trống = giữ nguyên; `clear` = danh sách kênh cần xoá cấu hình */
    saveNotify(pid, b) {
      const p = must(pid);
      const o = p.notify ?? {};
      const next = { baseUrl: trim(b.baseUrl).replace(/\/$/, '') };
      for (const [id, c] of Object.entries(CHANNELS)) {
        const cleared = (b.clear ?? []).includes(id);
        for (const f of c.fields) {
          const v = trim(b[f.key]);
          need(!v || !f.https || /^https:\/\//.test(v), `${c.name}: ${f.label} phải bắt đầu bằng https://`);
          next[f.key] = cleared ? '' : f.secret ? (v ? seal(v) : o[f.key] ?? '') : v;
        }
        // điền dở dang (có ô này thiếu ô kia) thì báo, để không tưởng đã bật mà thực ra không gửi được
        const need_ = c.fields.filter((f) => !f.optional), got = need_.filter((f) => (f.secret ? unseal(next[f.key]) : next[f.key]));
        need(!got.length || got.length === need_.length, `${c.name}: còn thiếu ${need_.filter((f) => !got.includes(f)).map((f) => f.label).join(', ')}. Điền đủ hoặc tick xoá cấu hình kênh này`);
      }
      p.notify = next;
      save();
    },
    /** Cấu hình gửi tin đã giải mã (chỉ dùng trong server, không gửi về trình duyệt) */
    notifyConf: (p) => ({ baseUrl: p.notify?.baseUrl ?? '', ...Object.fromEntries(FIELDS.map((f) => [f.key, f.secret ? unseal(p.notify?.[f.key]) : p.notify?.[f.key] ?? ''])) }),

    /** Tài khoản QC được vào dự án: chỉ đúng danh sách `users` */
    setProjectUsers(pid, users) {
      need(!must(pid).owner, 'Dự án riêng của một tài khoản, không giao thêm người khác được');
      for (const [u, rec] of Object.entries(db.users)) rec.projects = [...new Set(rec.projects.filter((x) => x !== pid).concat(users.includes(u) ? [pid] : []))];
      save();
    },

    /** Tài khoản QC do admin tạo (ngoài tài khoản trong .env). `own` (chỉ đặt lúc tạo): tự quản lý dự án/môi trường của mình, có sẵn 1 dự án trống */
    saveUser(name, password, own) {
      name = trim(name);
      need(/^[\w.@-]{2,40}$/.test(name), 'Tên đăng nhập 2-40 ký tự, chỉ gồm chữ, số, . _ - @');
      need(!reserved.includes(name), 'Tên này đã dùng cho tài khoản trong .env');
      const rec = db.users[name];
      need(!rec || rec.hash, 'Tên này đã dùng cho tài khoản trong .env');
      need(rec || password, 'Nhập mật khẩu');
      need(!password || password.length >= 8, 'Mật khẩu tối thiểu 8 ký tự');
      db.users[name] = { projects: rec?.projects ?? [], hash: password ? hashPw(password) : rec.hash, ...((rec ? rec.own : own) && { own: true }) };
      save();
      if (db.users[name].own && !db.projects.some((p) => p.owner === name)) this.createProject(`Dự án của ${name}`, name);
    },
    /** Đổi vai trò tài khoản đã tạo. Lên admin dự án: giữ các dự án chung đã được giao (giờ cấu hình được), có sẵn 1 dự án trống.
     *  Về user: các dự án riêng thành dự án chung và vẫn giao cho chính họ (không xoá dữ liệu) */
    setRole(name, own) {
      const rec = db.users[name];
      need(rec?.hash, 'Chỉ đổi được vai trò tài khoản do admin tạo');
      if (!!rec.own === !!own) return;
      if (own) { rec.own = true; if (!db.projects.some((p) => p.owner === name)) this.createProject(`Dự án của ${name}`, name); }
      else { delete rec.own; for (const p of db.projects) if (p.owner === name) { delete p.owner; rec.projects.push(p.id); } }
      save();
    },
    /** Xoá tài khoản; trả về các dự án riêng của họ đã bị xoá để nơi gọi xoá dữ liệu trên đĩa */
    deleteUser(name) {
      need(db.users[name]?.hash, 'Chỉ xoá được tài khoản do admin tạo');
      delete db.users[name];
      const gone = db.projects.filter((p) => p.owner === name).map((p) => p.id);
      db.projects = db.projects.filter((p) => p.owner !== name);
      save();
      return gone;
    },
    /** Đăng nhập bằng tài khoản do admin tạo */
    verify(user, password) { if (reserved.includes(user)) return false; const h = db.users[user]?.hash; return !!h && checkPw(password, h); },
  };
}
const newId = (p) => p + randomBytes(4).toString('hex');
