// Cấu hình dự án, môi trường, lịch, thông báo, AI và tài khoản (trang Cấu hình, Tài khoản).
import { purgeUserChats } from '../lib/ai-chat.mjs';
import { purgeJobs } from '../lib/ai-jobs.mjs';
import { aiTarget, listModels, DEFAULT_MODEL, PROVIDERS } from '../lib/ai-review.mjs';
import { revokeSessions } from '../lib/auth.mjs';
import { listCases } from '../lib/cases.mjs';
import { busy, json, readJson } from '../lib/http.mjs';
import { assertPublicUrl } from '../lib/net-guard.mjs';
import { isRedirect, notJson, redirectError, withScheme } from '../lib/odoo-labels.mjs';
import { Invalid, isSameAiTarget, normalizeAiInput, sameOrigin, slug } from '../lib/projects.mjs';
import { current } from '../lib/runner.mjs';
import { purge as purgeRuns } from '../lib/runs.mjs';
import { CHANNEL_INFO, CHANNELS, dueSlot, nextRun, sendNotify } from '../lib/schedule.mjs';
import { safeMsg } from '../lib/safe-error.mjs';
import { aiOf, store } from '../lib/store.mjs';

/** Xoá dữ liệu trên đĩa của dự án đã xoá, cả việc AI: id dự án (slug của tên) có thể được dùng lại cho dự án mới */
const purge = (id) => { purgeRuns(id); purgeJobs(id); };

const adminView = async (p, listUsers) => ({
  id: p.id, name: p.name, owner: p.owner ?? null, providers: PROVIDERS, defaultModel: DEFAULT_MODEL,
  ai: { provider: p.ai.provider || 'anthropic', baseUrl: p.ai.baseUrl, model: p.ai.model, hasKey: !!store.unseal(p.ai.apiKey) },
  envs: p.envs.map((e) => ({ id: e.id, name: e.name, url: e.url, db: e.db, user: e.user, data: e.data ?? {}, hasPassword: !!store.unseal(e.password), roles: (e.roles ?? []).map((r) => ({ name: r.name, slug: slug(r.name), user: r.user, hasPassword: !!store.unseal(r.password) })) })),
  schedules: (p.schedules ?? []).map((s) => { const due = dueSlot(s); return { ...s, next: nextRun(s), waiting: !!due && !due.expired }; }), // waiting: đã đến giờ nhưng chờ lần chạy khác xong
  tags: [...new Set((await listCases(p.id)).flatMap((c) => c.tags))].sort(),
  channels: CHANNEL_INFO, notify: { baseUrl: p.notify?.baseUrl ?? '', values: Object.fromEntries(CHANNEL_INFO.flatMap((c) => c.fields.map((f) => [f.key, f.secret ? !!store.unseal(p.notify?.[f.key]) : p.notify?.[f.key] ?? '']))) }, // ô bí mật chỉ báo đã có hay chưa
  users: listUsers && !p.owner ? Object.entries(store.db.users).map(([name, u]) => ({ user: name, managed: !!u.hash, own: !!u.own, assigned: u.projects.includes(p.id) })) : [],
});

/** Bản Odoo hỗ trợ chính thức (20: chưa phát hành bản ổn định, đang giả định giống 18/19; xem src/odoo-version.ts) */
// Bản Odoo hỗ trợ chính thức (nguồn duy nhất). 20 chưa có bản ổn định: giả định giống 18/19, sai thì sửa ở src/pages `OdooApp`/`FormView`.
const SUPPORTED_ODOO = [17, 18, 19, 20];

export async function testOdoo(s) {
  if (!s.odooUrl || !s.odooUser || !s.odooPassword) return { ok: false, message: 'Điền đủ địa chỉ, tài khoản và mật khẩu' };
  try {
    const base = withScheme(s.odooUrl);
    const r = await fetch(`${base}/web/session/authenticate`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(20_000), redirect: 'manual',
      body: JSON.stringify({ jsonrpc: '2.0', method: 'call', params: { db: s.odooDb, login: s.odooUser, password: s.odooPassword } }),
    });
    if (isRedirect(r)) return { ok: false, message: redirectError(r, base).message };
    const d = await r.json().catch(() => null);
    if (d?.result?.uid) {
      const major = d.result.server_version_info?.[0]; // authenticate trả cả phiên bản máy chủ
      const ver = !major ? '' : SUPPORTED_ODOO.includes(major) ? `, Odoo ${major}` : `, Odoo ${major} (CHƯA được hỗ trợ chính thức, hỗ trợ ${SUPPORTED_ODOO[0]}–${SUPPORTED_ODOO.at(-1)})`;
      return { ok: true, message: `Kết nối được, đăng nhập là "${d.result.name || s.odooUser}"${d.result.db ? `, database ${d.result.db}` : ''}${ver}` };
    }
    const raw = d ? d.error?.data?.message || d.error?.message || `HTTP ${r.status}` : notJson(r.status).message;
    const err = safeMsg({ message: raw }, `HTTP ${r.status}`); // lỗi RPC từ xa có thể mang bí mật
    return { ok: false, message: /access denied|wrong login/i.test(raw) ? 'Sai tài khoản hoặc mật khẩu' : /database/i.test(raw) ? `Database không đúng: ${err}` : err };
  } catch (e) {
    return { ok: false, message: `Không kết nối được tới ${s.odooUrl}: ${e.cause?.code || e.message}` };
  }
}

/** Các ô webhook admin dự án nhập (https: true trong CHANNELS), kèm tên kênh để báo lỗi đúng chỗ */
const WEBHOOK_FIELDS = Object.values(CHANNELS).flatMap((c) => c.fields.filter((f) => f.https).map((f) => ({ ...f, channel: c.name })));

/**
 * Admin dự án không được khiến server gọi tới mạng nội bộ; trả câu lỗi đầu tiên hoặc '' nếu ổn. Admin hệ thống không bị kiểm tra.
 * AI và webhook truyền allowHostExceptions: false: QC_ALLOW_PRIVATE_HOSTS chỉ dành cho Odoo.
 */
async function checkPublic(urls, opts = {}) {
  for (const { value, label } of urls) {
    if (value === undefined || value === null || value === '') continue;
    try {
      if (typeof value !== 'string') throw new Error('Địa chỉ không hợp lệ');
      const url = value.trim();
      if (url) await assertPublicUrl(url, opts);
    } catch (e) { return label ? `${label}: ${e.message}` : e.message; }
  }
  return '';
}
const checkAi = (base) => checkPublic([{ value: base }], { allowHostExceptions: false });

/** Ô AI gửi lên phải đúng kiểu chữ: số/mảng/object/null trả 400 thay vì lỗi máy chủ khi chuẩn hoá */
const AI_FIELDS = ['provider', 'baseUrl', 'model', 'apiKey'];
const aiBadType = (ai) => ai === null || (ai !== undefined && (typeof ai !== 'object' || Array.isArray(ai) || AI_FIELDS.some((k) => ai[k] !== undefined && ai[k] !== null && typeof ai[k] !== 'string')));
const AI_TYPE_ERROR = 'Nhà cung cấp hoặc địa chỉ API AI không hợp lệ';

/**
 * Đích AI hiệu lực đúng như lúc chạy (aiOf: trường rỗng dùng mặc định hệ thống) rồi mới quyết định có kiểm không.
 * Trả câu lỗi hoặc ''. Chỉ kiểm khi địa chỉ sẽ gọi do chính dự án nhập: provider mặc định hệ thống và endpoint cố định
 * của OpenAI/Gemini do người vận hành/thiết kế đặt, không phải admin dự án.
 */
async function checkAiTarget(ai) {
  const target = aiTarget(aiOf({ ai }));
  if (target.error) return target.error;
  if (target.provider !== 'custom' || !String(ai?.baseUrl ?? '').trim()) return '';
  return checkAi(target.base);
}
/** Đích AI hiệu lực (provider + base thực gọi) của một cấu hình, đã tính mặc định hệ thống */
const effectiveAi = (ai) => aiTarget(aiOf({ ai }));

/** Bỏ qua kiểm SSRF chỉ khi đích thực gọi (aiTarget) trùng hệt; không dùng isSameAiTarget/origin (#107). */
function sameAiTarget(prev, next) {
  const a = effectiveAi(prev), b = effectiveAi(next);
  return !a.error && !b.error && a.provider === b.provider && a.base === b.base;
}

export async function handle({ req, res, p, session, role, project }) {
  if (p.startsWith('/api/admin/')) {
    const self = store.selfManaged(session.user); // tài khoản tự quản lý: chỉ cấu hình dự án riêng của mình (visible đã lọc), không quản lý tài khoản
    if (role !== 'admin' && !self) return json(res, { errors: ['Chỉ tài khoản admin được xem và sửa cấu hình'] }, 403);
    if (req.method === 'POST' && p === '/api/admin/projects') {
      const body = await readJson(req);
      return json(res, { id: store.createProject(body.name, self ? session.user : undefined) });
    }
    if (self && /^\/api\/admin\/(users|project-users)/.test(p)) return json(res, { errors: ['Chỉ tài khoản admin được quản lý tài khoản'] }, 403);
    const body = req.method === 'POST' ? await readJson(req) : {};
    // Trang Tài khoản hệ thống: không phụ thuộc dự án đang chọn nên đứng trước kiểm tra dự án
    const userRows = () => Object.entries(store.db.users).map(([user, u]) => ({ user, managed: !!u.hash, own: !!u.own, projects: u.projects.length }));
    if (req.method === 'GET' && p === '/api/admin/users') return json(res, { users: userRows() });
    if (req.method === 'POST' && p === '/api/admin/users') return store.saveUser(body.user, body.password, body.own), body.password && revokeSessions(body.user), json(res, { users: userRows() });
    if (req.method === 'POST' && p === '/api/admin/users/role') {
      if (current.id) return busy(res);
      store.setRole(body.user, !!body.own);
      return json(res, { users: userRows() });
    }
    if (req.method === 'POST' && p === '/api/admin/users/delete') {
      if (current.id) return busy(res);
      store.deleteUser(body.user).forEach(purge);
      purgeUserChats(body.user);
      revokeSessions(body.user);
      return json(res, { users: userRows() });
    }
    if (!project) return json(res, { errors: ['Chưa có dự án nào'] }, 400);
    const view = async () => json(res, await adminView(project, !self));
    if (req.method === 'GET' && p === '/api/admin/project') return view();
    if (req.method === 'POST' && p === '/api/admin/project') {
      // body.ai = null hoặc sai kiểu: store truy cập thuộc tính trực tiếp nên phải chặn ở đây, không để lỗi máy chủ
      if (body.ai === null || aiBadType(body.ai)) return json(res, { errors: [AI_TYPE_ERROR] }, 400);
      // Admin dự án không được trỏ baseUrl AI tuỳ ý vào mạng nội bộ; admin hệ thống vẫn được
      if (self) {
        // Kiểm đúng cấu hình store sẽ ghi (cùng bước chuẩn hoá, ô bỏ qua thành rỗng), không phải bản trộn tự chế
        const next = normalizeAiInput(body.ai);
        // Chỉ đổi tên (form gửi lại AI cũ): đích hiệu lực không đổi thì bỏ qua kiểm, để cấu hình nội bộ đã lưu từ trước
        // (do admin hệ thống đặt) không chặn thao tác chỉ sửa tên. Đổi sang đích nội bộ thì vẫn bị chặn.
        if (!sameAiTarget(project.ai, next)) {
          const bad = await checkAiTarget(next);
          if (bad) return json(res, { errors: [bad] }, 400);
        }
      }
      return store.saveProject(project.id, body), view();
    }
    if (req.method === 'POST' && p === '/api/admin/project/delete') {
      if (self && project.owner !== session.user) return json(res, { errors: ['Chỉ admin hệ thống xoá được dự án chung'] }, 403);
      // body.id phải khớp dự án đang chọn để không xoá nhầm khi trang cũ còn mở dự án khác
      if (body.id !== project.id) return json(res, { errors: ['Dự án đang chọn đã đổi, tải lại trang rồi thử lại'] }, 409);
      if (current.id) return busy(res);
      store.deleteProject(project.id);
      purge(project.id);
      return json(res, { ok: true });
    }
    if (req.method === 'POST' && p === '/api/admin/env') {
      // Admin dự án không được trỏ tới mạng nội bộ, kể cả sửa đường dẫn cùng origin; admin hệ thống vẫn được (Odoo thật có thể ở mạng trong)
      if (self && body.url?.trim()) {
        try { await assertPublicUrl(withScheme(body.url.trim())); }
        catch (e) { return json(res, { errors: [e.message] }, 400); }
      }
      return store.saveEnv(project.id, body), view();
    }
    if (req.method === 'POST' && p === '/api/admin/schedule') return store.saveSchedule(project.id, body), view();
    if (req.method === 'POST' && p === '/api/admin/schedule/delete') return store.deleteSchedule(project.id, body.id), view();
    if (req.method === 'POST' && p === '/api/admin/notify') {
      // Admin dự án: mọi địa chỉ webhook nhập vào phải trỏ ra ngoài, kể cả khi trùng địa chỉ đã lưu
      if (self) {
        const bad = await checkPublic(WEBHOOK_FIELDS.map((f) => ({ value: body[f.key], label: `${f.channel}: ${f.label}` })), { allowHostExceptions: false });
        if (bad) return json(res, { errors: [bad] }, 400);
      }
      return store.saveNotify(project.id, body), view();
    }
    if (req.method === 'POST' && p === '/api/admin/notify/test') {
      const cfg = store.notifyConf(project);
      // kiểm lại địa chỉ đã lưu trước khi gửi: admin hệ thống có thể đã lưu địa chỉ nội bộ mà dự án vừa đổi chủ
      if (self) {
        const bad = await checkPublic(WEBHOOK_FIELDS.map((f) => ({ value: cfg[f.key], label: `${f.channel}: ${f.label}` })), { allowHostExceptions: false });
        if (bad) return json(res, { ok: false, channels: [], message: bad });
      }
      const sent = await sendNotify(cfg, `🔔 Tin thử từ QC web, dự án ${project.name}. Nhận được tin này là cấu hình đúng.`);
      return json(res, { ok: !!sent.length && sent.every((x) => x.ok), channels: sent, message: sent.length ? sent.map((x) => `${x.channel}: ${x.ok ? 'gửi được' : 'lỗi ' + x.message}`).join('; ') : 'Chưa cấu hình nơi nhận nào, nhập rồi bấm Lưu trước' });
    }
    if (req.method === 'POST' && p === '/api/admin/env/delete') return store.deleteEnv(project.id, body.id), view();
    if (req.method === 'POST' && p === '/api/admin/env/test') {
      // ô mật khẩu để trống + có id = thử bằng mật khẩu đã lưu (chỉ khi cùng origin)
      const saved = project.envs.find((x) => x.id === body.id);
      const pick = (v, dflt) => v?.trim() || dflt || '';
      const same = !saved || !body.url?.trim() || sameOrigin(body.url, saved.url);
      if (saved && !same && !body.password?.trim()) {
        throw new Invalid('Đổi địa chỉ Odoo: nhập lại mật khẩu');
      }
      const s = { odooUrl: pick(body.url, saved?.url), odooDb: body.db?.trim() ?? saved?.db ?? '' };
      // Admin dự án không được khiến server gọi tới mạng nội bộ; admin hệ thống vẫn được
      if (self && s.odooUrl) {
        try { await assertPublicUrl(withScheme(s.odooUrl)); }
        catch (e) { return json(res, { ok: false, message: e.message }); }
      }
      const main = await testOdoo({ ...s, odooUser: pick(body.user, saved?.user), odooPassword: pick(body.password, same ? store.unseal(saved?.password) : '') });
      // thử luôn từng vai trò thêm, báo vai trò nào sai tài khoản/mật khẩu
      const roles = await Promise.all(store.parseRoles(body.roles, saved, true, same).map(async (r) => [r.name, await testOdoo({ ...s, odooUser: r.user, odooPassword: r.password })]));
      const bad = roles.filter(([, t]) => !t.ok);
      return json(res, { ok: main.ok && !bad.length, message: [main.message, ...bad.map(([n, t]) => `vai trò "${n}": ${t.message}`), ...(roles.length && !bad.length ? [`${roles.length} vai trò thêm đăng nhập được`] : [])].join('. ') });
    }
    if (req.method === 'POST' && p === '/api/admin/ai-models') {
      try {
        if (self && aiBadType(body.ai)) return json(res, { ok: false, message: AI_TYPE_ERROR });
        const next = { ...project.ai, ...body.ai };
        const same = isSameAiTarget(project.ai, next);
        const apiKey = body.ai?.apiKey?.trim() ? store.seal(body.ai.apiKey.trim()) : (same ? project.ai.apiKey : '');
        const ai = aiOf({ ai: { ...next, apiKey } });
        // Admin dự án: địa chỉ AI hiệu lực phải trỏ ra ngoài; kiểm trước để không có request nào tới địa chỉ nội bộ
        if (self) {
          const bad = await checkAiTarget(next);
          if (bad) return json(res, { ok: false, message: bad });
        }
        const models = await listModels(ai);
        return json(res, { ok: true, models, message: `Kết nối được, có ${models.length} model` });
      } catch (e) {
        return json(res, { ok: false, message: e.status === 401 || e.status === 403 ? 'API key không đúng hoặc không có quyền' : `Không kết nối được: ${e.cause?.code || safeMsg(e, e.status ? `HTTP ${e.status}` : 'lỗi từ nhà cung cấp AI')}` });
      }
    }
    if (req.method === 'POST' && p === '/api/admin/project-users') return store.setProjectUsers(project.id, body.users ?? []), view();
  }
}
