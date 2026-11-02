// Web cho QC: chọn dự án + môi trường, tải file mẫu, upload Excel/Gherkin, soạn Gherkin, bấm Chạy, xem báo cáo và lịch sử. Không cần git/npm.
// Chạy: WEB_PASSWORD=... node web/server.mjs  (hoặc docker compose up). Mật khẩu Odoo lấy từ .env, QC không phải nhập.
import 'dotenv/config';
import { createServer } from 'node:http';
import { spawn, execFileSync } from 'node:child_process';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { checkFeature } from '../scripts/check-feature.mjs';
import { aiGenerate, readSource } from './lib/ai-generate.mjs';
import { aiReady, aiReview, DEFAULT_MODEL, listModels, PROVIDERS } from './lib/ai-review.mjs';
import { labelHint, labelWarnings, menuPaths, notJson, suggest, withScheme } from './lib/odoo-labels.mjs';
import { exportRuns } from './lib/export.mjs';
import { Invalid, openStore, slug } from './lib/projects.mjs';
import { loadData, loadTemplates, pickTemplate } from './lib/templates.mjs';
import { caseInfo, summarize } from './lib/results.mjs';
import { CHANNEL_INFO, dueSlot, nextRun, runMessage, sendNotify } from './lib/schedule.mjs';
import { compareRuns, dashboard, forEnv, failedSchedules, histories, retryFiles, ticketIndex } from './lib/stats.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const RUNS = join(ROOT, 'runs');
const PORT = Number(process.env.PORT || 8080);
const BOOT = Date.now();
const { WEB_USER = 'qc', WEB_PASSWORD, ADMIN_USER = 'admin', ADMIN_PASSWORD } = process.env;
if (!WEB_PASSWORD) throw new Error('Thiếu biến môi trường WEB_PASSWORD (mật khẩu đăng nhập trang web)');
mkdirSync(RUNS, { recursive: true });

// 2 tài khoản: QC (soạn, chạy) và admin (thêm trang Cấu hình). Không đặt ADMIN_PASSWORD thì không ai vào được Cấu hình.
// Đăng nhập bằng trang /login + cookie phiên (thay Basic auth) để có nút Đăng xuất / đổi tài khoản.
const sha = (s) => createHash('sha256').update(s).digest();
const ACCOUNTS = [['qc', WEB_USER, sha(`${WEB_USER}:${WEB_PASSWORD}`)], ...(ADMIN_PASSWORD ? [['admin', ADMIN_USER, sha(`${ADMIN_USER}:${ADMIN_PASSWORD}`)]] : [])];
const checkLogin = (user, password) => {
  const got = sha(`${user}:${password}`);
  // thêm tài khoản QC do admin tạo (lưu băm scrypt trong runs/projects.json)
  return ACCOUNTS.find(([, , h]) => timingSafeEqual(got, h)) ?? (store.verify(user, password) ? ['qc', user] : null);
};
// shortcut: phiên lưu trong bộ nhớ, server khởi động lại thì phải đăng nhập lại; cần giữ phiên qua deploy thì lưu ra file
const SESSIONS = new Map(); // token → { role, user, expires }
const SESSION_MS = 12 * 3600_000;
const sessionOf = (req) => {
  const token = /(?:^|;\s*)qc_session=([\w-]+)/.exec(req.headers.cookie || '')?.[1];
  const s = token && SESSIONS.get(token);
  if (!s || s.expires < Date.now()) return (token && SESSIONS.delete(token), null);
  return { token, ...s };
};
const cookie = (req, token, maxAge) => `qc_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : ''}`;

// Dự án → Môi trường (kết nối Odoo) + AI của dự án: runs/projects.json, mật khẩu/API key mã hoá, không bao giờ gửi về trình duyệt (xem projects.mjs).
const PE = process.env;
const store = openStore({
  root: ROOT, secret: PE.SECRET_KEY, qcUser: WEB_USER, reserved: [WEB_USER, ADMIN_USER],
  legacy: { odooUrl: PE.ODOO_URL || PE.ODOO19E_URL || '', odooDb: PE.ODOO_DB || PE.ODOO19E_DB || '', odooUser: PE.ODOO_USER || '', odooPassword: PE.ODOO_PASSWORD || '' },
});
/** AI của dự án; ô nào để trống thì dùng mặc định trong .env */
const aiOf = (p) => ({
  provider: p?.ai.provider || PE.AI_PROVIDER || 'anthropic', baseUrl: p?.ai.baseUrl || PE.AI_BASE_URL || '',
  apiKey: store.unseal(p?.ai.apiKey) || PE.AI_API_KEY || PE.ANTHROPIC_API_KEY || '', model: p?.ai.model || PE.AI_MODEL || '',
});
const adminView = (p, listUsers) => ({
  id: p.id, name: p.name, owner: p.owner ?? null, providers: PROVIDERS, defaultModel: DEFAULT_MODEL,
  ai: { provider: p.ai.provider || 'anthropic', baseUrl: p.ai.baseUrl, model: p.ai.model, hasKey: !!store.unseal(p.ai.apiKey) },
  envs: p.envs.map((e) => ({ id: e.id, name: e.name, url: e.url, db: e.db, user: e.user, data: e.data ?? {}, hasPassword: !!store.unseal(e.password), roles: (e.roles ?? []).map((r) => ({ name: r.name, slug: slug(r.name), user: r.user, hasPassword: !!store.unseal(r.password) })) })),
  schedules: (p.schedules ?? []).map((s) => { const due = dueSlot(s); return { ...s, next: nextRun(s), waiting: !!due && !due.expired }; }), // waiting: đã đến giờ nhưng chờ lần chạy khác xong
  tags: [...new Set(listCases(p.id).flatMap((c) => c.tags))].sort(),
  channels: CHANNEL_INFO, notify: { baseUrl: p.notify?.baseUrl ?? '', values: Object.fromEntries(CHANNEL_INFO.flatMap((c) => c.fields.map((f) => [f.key, f.secret ? !!store.unseal(p.notify?.[f.key]) : p.notify?.[f.key] ?? '']))) }, // ô bí mật chỉ báo đã có hay chưa
  users: listUsers && !p.owner ? Object.entries(store.db.users).map(([name, u]) => ({ user: name, managed: !!u.hash, own: !!u.own, assigned: u.projects.includes(p.id) })) : [],
});

/** Bản Odoo hỗ trợ chính thức (20: chưa phát hành bản ổn định, đang giả định giống 18/19; xem src/odoo-version.ts) */
const SUPPORTED_ODOO = [17, 18, 19, 20];

async function testOdoo(s) {
  if (!s.odooUrl || !s.odooUser || !s.odooPassword) return { ok: false, message: 'Điền đủ địa chỉ, tài khoản và mật khẩu' };
  try {
    const r = await fetch(`${withScheme(s.odooUrl)}/web/session/authenticate`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(20_000),
      body: JSON.stringify({ jsonrpc: '2.0', method: 'call', params: { db: s.odooDb, login: s.odooUser, password: s.odooPassword } }),
    });
    const d = await r.json().catch(() => null);
    if (d?.result?.uid) {
      const major = d.result.server_version_info?.[0]; // authenticate trả cả phiên bản máy chủ
      const ver = !major ? '' : SUPPORTED_ODOO.includes(major) ? `, Odoo ${major}` : `, Odoo ${major} (CHƯA được hỗ trợ chính thức, hỗ trợ ${SUPPORTED_ODOO[0]}–${SUPPORTED_ODOO.at(-1)})`;
      return { ok: true, message: `Kết nối được, đăng nhập là "${d.result.name || s.odooUser}"${d.result.db ? `, database ${d.result.db}` : ''}${ver}` };
    }
    const err = d ? d.error?.data?.message || d.error?.message || `HTTP ${r.status}` : notJson(r.status).message;
    return { ok: false, message: /access denied|wrong login/i.test(err) ? 'Sai tài khoản hoặc mật khẩu' : /database/i.test(err) ? `Database không đúng: ${err}` : err };
  } catch (e) {
    return { ok: false, message: `Không kết nối được tới ${s.odooUrl}: ${e.cause?.code || e.message}` };
  }
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.webm': 'video/webm', '.zip': 'application/zip', '.txt': 'text/plain; charset=utf-8', '.feature': 'text/plain; charset=utf-8', '.svg': 'image/svg+xml', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };
const send = (res, code, body, type = 'text/plain; charset=utf-8', download) => res.writeHead(code, { 'content-type': type, ...(download && { 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(download)}` }) }).end(body);
const json = (res, data, code = 200) => send(res, code, JSON.stringify(data), 'application/json');
const sendFile = (res, file, download) => {
  const headers = { 'content-type': MIME[extname(file)] || 'application/octet-stream', 'content-length': statSync(file).size };
  if (download) headers['content-disposition'] = `attachment; filename*=UTF-8''${encodeURIComponent(download)}`;
  res.writeHead(200, headers);
  createReadStream(file).pipe(res);
};
const readBody = async (req) => {
  const chunks = [];
  let size = 0;
  for await (const c of req) { if ((size += c.length) > 10e6) throw new Error('File quá lớn (tối đa 10MB)'); chunks.push(c); }
  return Buffer.concat(chunks);
};
const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Đường dẫn kịch bản QC được phép (tính từ thư mục gốc): testcases/<dự án>/<tên>.xlsx hoặc features/<dự án>/**.feature, <dự án> phải nằm trong `ids`. Chặn ../ và file sinh tự động. */
function qcPath(rel, ids) {
  const p = normalize(String(rel || '')).replaceAll('\\', '/');
  const parts = p.split('/');
  if (parts.some((s) => !s || s.startsWith('.') || s.startsWith('~$')) || !ids.includes(parts[1])) return null;
  if (parts.length === 3 && parts[0] === 'testcases' && p.endsWith('.xlsx')) return p;
  if (parts.length >= 3 && parts[0] === 'features' && p.endsWith('.feature')) return p;
  return null;
}
const walk = (dir) => (existsSync(join(ROOT, dir)) ? readdirSync(join(ROOT, dir), { recursive: true }).map((f) => `${dir}/${f.replaceAll('\\', '/')}`) : []);
const infoCache = new Map(); // path → { mtime, tags, app, suite }; Excel phải chuyển đổi mới đọc được nên chỉ đọc lại khi file đổi
function info(path, mtime) {
  const hit = infoCache.get(path);
  if (hit?.mtime === +mtime) return hit;
  let i = { tags: [], app: 'Khác', suite: '' };
  try { i = caseInfo(asGherkin(path)); } catch {}
  infoCache.set(path, { ...i, mtime: +mtime });
  return i;
}
const listCases = (id) => [...walk(`testcases/${id}`), ...walk(`features/${id}`)].filter((f) => qcPath(f, [id])).sort().map((path) => {
  const mtime = statSync(join(ROOT, path)).mtime;
  const { tags, app, suite } = info(path, mtime);
  return { path, mtime, tags, app, suite };
});

/** Nội dung Gherkin của kịch bản (Excel thì chuyển đổi) để gửi AI */
const asGherkin = (path) => path.endsWith('.xlsx')
  ? execFileSync('node', ['scripts/excel-to-feature.mjs', join(ROOT, path)], { cwd: ROOT, encoding: 'utf8' })
  : readFileSync(join(ROOT, path), 'utf8');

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

/** @id đã dùng ở file khác cùng dự án: ghép kịch bản giữa các lần chạy theo ID nên trùng là so sánh/ticket bị gộp nhầm 2 kịch bản */
function idConflicts(path, text) {
  const ids = caseInfo(text).tags.filter((t) => t.startsWith('id:'));
  if (!ids.length) return [];
  const others = listCases(path.split('/')[1]).filter((c) => c.path !== path);
  return ids.flatMap((id) => others.filter((c) => c.tags.includes(id)).map((c) => `${basename(path)}: @${id} đã dùng ở ${c.path}, mỗi kịch bản cần ID riêng trong cả dự án`));
}
const checkAll = (path, text) => { const errors = checkFeature(text, basename(path)); return errors.length ? errors : idConflicts(path, text); };

/** Chuyển file thành Gherkin và kiểm tra; trả { errors (rỗng = hợp lệ), text } */
function convert(path, buf) {
  if (path.endsWith('.feature')) { const text = buf.toString('utf8'); return { errors: checkAll(path, text), text }; }
  const tmp = join(RUNS, `.check-${process.hrtime.bigint()}.xlsx`);
  writeFileSync(tmp, buf);
  try {
    const text = execFileSync('node', ['scripts/excel-to-feature.mjs', tmp], { cwd: ROOT, stdio: 'pipe', encoding: 'utf8' });
    return { errors: checkAll(path, text), text }; // bước đã kiểm khi chuyển; check lại để bắt luật cấp file như @id trùng giữa các sheet và với file khác
  } catch (e) {
    const msg = /^\w*Error: (.+ \/ sheet .+)$/m.exec(String(e.stderr))?.[1] || 'File không phải Excel .xlsx hoặc bị hỏng';
    return { errors: [msg.replaceAll(basename(tmp), basename(path))], text: '' };
  } finally {
    unlinkSync(tmp);
  }
}
const check = (path, buf) => convert(path, buf).errors;
/** Lưu nếu hợp lệ; cảnh báo nhãn không thấy trên Odoo không chặn lưu */
async function save(path, buf, conn) {
  const errors = check(path, buf);
  if (errors.length) return { errors, warnings: [] };
  mkdirSync(dirname(join(ROOT, path)), { recursive: true });
  writeFileSync(join(ROOT, path) + '.tmp', buf);
  renameSync(join(ROOT, path) + '.tmp', join(ROOT, path));
  return { errors, warnings: await labelWarnings(conn, asGherkin(path), basename(path)) };
}

// Lệnh chạy test (nhận bộ lọc file qua "$@"); QC_RUN_CMD chỉ để test tự động thay bằng lệnh giả, không cần Odoo
const RUN_CMD = process.env.QC_RUN_CMD || 'npm run pretest --silent && npx playwright test --project=qc --reporter=list,html,json,./web/lib/progress-reporter.mjs "$@"';
let running = null; // id lần chạy hiện tại; chạy lần lượt vì dùng chung 1 tài khoản Odoo
let proc = null; // tiến trình test của lần chạy đó: { child, stoppedBy }; nút Dừng ngắt nhóm tiến trình này

function readMeta(id) {
  try { return JSON.parse(readFileSync(join(RUNS, id, 'meta.json'), 'utf8')); } catch { return null; }
}
function writeMeta(id, meta) { writeFileSync(join(RUNS, id, 'meta.json'), JSON.stringify(meta)); }
/** Lịch sử chạy của 1 dự án (mới nhất trước, mặc định tối đa 50); không truyền id thì lấy của mọi dự án */
function listRuns(projectId, limit = 50) {
  const out = [];
  for (const d of readdirSync(RUNS).sort().reverse()) {
    const m = readMeta(d);
    if (!m || (projectId && m.projectId !== projectId)) continue;
    out.push(withTests(m));
    if (out.length === limit) break;
  }
  return out;
}
const readProgress = (id) => { try { return JSON.parse(readFileSync(join(RUNS, id, 'progress.json'), 'utf8')); } catch { return null; } }; // do web/lib/progress-reporter.mjs ghi trong lúc chạy
const withTests = (m) => (m.status === 'running' ? { ...m, progress: readProgress(m.id) } : m.tests ? m : withResults(m));
/** Lần chạy của dự án, lọc theo môi trường (null = tất cả) và khoảng thời gian [from, to) dạng ISO */
const runsBetween = (projectId, envId, from, to) => listRuns(projectId, Infinity).filter((m) => (!envId || m.envId === envId) && (!from || m.startedAt >= from) && (!to || m.startedAt < to));
/** Phân hệ Odoo của file kịch bản trong 1 dự án */
const appOf = (projectId) => { const apps = Object.fromEntries(listCases(projectId).map((c) => [c.path, c.app])); return (file) => apps[file] || 'Khác'; };
/** Thêm kết quả theo kịch bản từ result.json; lần chạy cũ (trước khi có tính năng này) được bổ sung 1 lần */
function withResults(meta) {
  const dir = join(RUNS, meta.id);
  try {
    const next = { ...meta, ...summarize(JSON.parse(readFileSync(join(dir, 'result.json'), 'utf8')), dir) };
    writeMeta(meta.id, next);
    return next;
  } catch {
    return meta; // không có result.json: lỗi trước khi chạy (vd kịch bản không chuyển được)
  }
}

/** Không có result.json = lỗi trước khi chạy test (cấu hình, chuyển Excel...): lấy dòng lỗi cuối trong log để QC biết lý do */
function logReason(log) {
  let lines = [];
  try { lines = readFileSync(log, 'utf8').split('\n').map((l) => l.trim()).filter((l) => /error|lỗi|thiếu/i.test(l) && !l.startsWith('at ')); } catch {}
  return lines.length ? `Không chạy được: ${lines.at(-1).replace(/^\w*Error: /, '')}` : undefined;
}

/** `by` = ghi chú ai bấm chạy (lịch); `titles` = { file: [tên kịch bản] }: chỉ chạy các kịch bản này của từng file (chạy lại lỗi); `onDone(meta)` gọi sau khi lần chạy kết thúc */
function startRun(files, tag, project, target, { by, retryOf, titles, onDone } = {}) {
  const id = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  const dir = join(RUNS, id);
  mkdirSync(dir);
  const meta = { id, projectId: project.id, envId: target.id, envName: target.name, files, tag, status: 'running', startedAt: new Date().toISOString(), ...(by && { by }), ...(retryOf && { retryOf }) };
  writeMeta(id, meta);
  running = id;
  // Lọc theo file spec sinh ra trong .features-gen/; Excel được chuyển thành features/_excel/<tên>.feature
  const spec = (f) => escapeRegex(f.endsWith('.xlsx') ? `features/_excel/${f.slice('testcases/'.length, -'.xlsx'.length)}.feature` : f) + '\\.spec';
  const filters = files.map(spec);
  if (tag) filters.push('--grep', `@${escapeRegex(tag)}(?![^\\s])`); // chỉ chạy kịch bản có đúng tag này
  // Playwright so --grep với "dự án …/.features-gen/<file>.spec.js tính-năng [@tag] tên-kịch-bản [@tag…]" nối bằng dấu cách:
  // ghép từng file với tên kịch bản lỗi của chính file đó (kịch bản trùng tên đã đạt ở file khác không chạy lại), neo tên ở cuối (trước các tag)
  // shortcut: kịch bản có tên kết thúc bằng " <tên lỗi>" trong cùng file cũng chạy theo (chạy thừa, không bỏ sót); cần lọc theo vị trí nếu thành vấn đề
  if (titles) filters.push('--grep', `\\.features-gen/(?:${Object.entries(titles).map(([f, ts]) => `${spec(f)}\\.js .* (?:${ts.map(escapeRegex).join('|')})`).join('|')})(?: @\\S+)*$`);
  const log = createWriteStream(join(dir, 'log.txt'));
  const s = store.conn(target);
  const child = spawn('sh', ['-c', RUN_CMD, 'sh', ...filters], {
    cwd: ROOT, detached: true, // nhóm tiến trình riêng để Dừng ngắt được cả npm/playwright/trình duyệt
    env: {
      ...process.env,
      ODOO_URL: s.odooUrl, ODOO_DB: s.odooDb, ODOO_USER: s.odooUser, ODOO_PASSWORD: s.odooPassword, ODOO_ROLES: JSON.stringify(s.odooRoles), ODOO19E_DB: '', // không để biến cũ của server lẫn sang môi trường khác
      CI: '1', FORCE_COLOR: '0',
      PLAYWRIGHT_HTML_OUTPUT_DIR: join(dir, 'report'), PLAYWRIGHT_HTML_OPEN: 'never',
      PLAYWRIGHT_JSON_OUTPUT_NAME: join(dir, 'result.json'), QC_PROGRESS_FILE: join(dir, 'progress.json'),
    },
  });
  proc = { child };
  child.stdout.pipe(log, { end: false });
  child.stderr.pipe(log, { end: false });
  child.on('close', (code) => {
    log.end();
    const stoppedBy = proc?.stoppedBy;
    const done = withResults({ ...meta, status: stoppedBy ? 'stopped' : code === 0 ? 'passed' : 'failed', finishedAt: new Date().toISOString() });
    const final = stoppedBy ? { ...done, note: `Đã dừng bởi ${stoppedBy}${done.tests ? `, ${done.tests.filter((t) => t.status !== 'skipped').length} kịch bản đã chạy xong trước khi dừng` : ''}` }
      : done.tests ? done : { ...done, note: logReason(join(dir, 'log.txt')) };
    writeMeta(id, final);
    running = proc = null;
    onDone?.(final);
  });
  return id;
}

/** Dừng lần chạy đang diễn ra: SIGINT cho Playwright kịp ghi báo cáo phần đã chạy, 15 giây sau còn sống thì ngắt hẳn cả nhóm tiến trình */
function stopRun(by) {
  const { child } = proc;
  proc.stoppedBy = by;
  const kill = (sig) => { try { process.kill(-child.pid, sig); } catch {} };
  kill('SIGINT');
  setTimeout(() => proc?.child === child && kill('SIGKILL'), 15_000).unref();
}

/** Chạy theo lịch: kiểm tra mỗi 30 giây, đến giờ mà đang có lần chạy khác thì đợi (tối đa GRACE_MIN phút) vì dùng chung 1 tài khoản Odoo */
function runSchedule(p, s, key, skipNote) {
  const env = p.envs.find((e) => e.id === s.envId);
  const cfg = store.notifyConf(p);
  const notify = (m) => sendNotify(cfg, runMessage(m, { project: p, schedule: s, baseUrl: cfg.baseUrl, ticketOf: ticketIndex(p.tickets) }))
    .then((r) => r.filter((x) => !x.ok).forEach((x) => console.error(`Gửi ${x.channel} lỗi: ${x.message}`)));
  const fail = (note) => {
    store.markSchedule(p.id, s.id, { lastKey: key, last: { at: new Date().toISOString(), status: 'failed', note } });
    return notify({ status: 'failed', envName: env?.name ?? '(đã xoá)', note });
  };
  const conn = env && store.conn(env);
  if (skipNote) return fail(skipNote);
  if (!conn?.odooUrl || !conn.odooUser || !conn.odooPassword) return fail('Môi trường chưa đủ thông tin kết nối Odoo');
  const files = listCases(p.id).filter((c) => !s.tag || c.tags.includes(s.tag)).map((c) => c.path);
  if (!files.length) return fail(s.tag ? `Không có kịch bản nào gắn tag @${s.tag}` : 'Dự án chưa có kịch bản nào');
  const id = startRun(files, s.tag || undefined, p, env, {
    by: `Lịch: ${s.name}`,
    onDone: (m) => {
      store.markSchedule(p.id, s.id, { last: { at: m.finishedAt, runId: id, status: m.status } });
      if (m.status !== 'passed' || !s.onlyFail) notify(m);
    },
  });
  store.markSchedule(p.id, s.id, { lastKey: key, last: { at: new Date().toISOString(), runId: id, status: 'running' } });
}
function tickSchedules() {
  for (const p of store.db.projects) for (const s of p.schedules ?? []) {
    const due = dueSlot(s);
    if (due?.expired) runSchedule(p, s, due.key, 'Bỏ qua lần chạy này: server tắt hoặc đang chạy test khác quá lâu so với giờ hẹn');
    else if (due && !running) runSchedule(p, s, due.key);
  }
}

/** Xoá dữ liệu trên đĩa của dự án (lịch sử chạy, kịch bản); cấu hình trong projects.json do store lo */
function purge(id) {
  for (const d of readdirSync(RUNS)) if (readMeta(d)?.projectId === id) rmSync(join(RUNS, d), { recursive: true, force: true });
  for (const d of ['testcases', 'features', 'features/_excel']) rmSync(join(ROOT, d, id), { recursive: true, force: true });
}

const busy = (res) => json(res, { errors: ['Đang chạy test, đợi chạy xong rồi thử lại'] }, 409);

/** Chèn giao diện chung (ui.css) sau <style> của trang để đè lên kiểu riêng; ?v= để Cloudflare không giữ bản CSS cũ */
const withUi = (html) => html.replace('</head>', `<link rel="stylesheet" href="ui.css?v=${BOOT}">\n</head>`);

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = decodeURIComponent(url.pathname);
  const q = (k) => url.searchParams.get(k);
  try {
    if (req.method === 'GET' && p === '/ui.css') return res.writeHead(200, { 'content-type': MIME['.css'], 'cache-control': 'no-store' }).end(readFileSync(join(ROOT, 'web', 'public', 'ui.css')));
    if (req.method === 'GET' && p === '/login') return res.writeHead(200, { 'content-type': MIME['.html'], 'cache-control': 'no-store' }).end(withUi(readFileSync(join(ROOT, 'web', 'public', 'login.html'), 'utf8')));
    if (req.method === 'POST' && p === '/api/login') {
      const { user = '', password = '' } = JSON.parse((await readBody(req)).toString('utf8') || '{}');
      const acc = checkLogin(String(user).trim(), String(password));
      if (!acc) return json(res, { errors: ['Sai tài khoản hoặc mật khẩu'] }, 401);
      const token = randomBytes(24).toString('base64url');
      SESSIONS.set(token, { role: acc[0], user: acc[1], expires: Date.now() + SESSION_MS });
      res.setHeader('set-cookie', cookie(req, token, SESSION_MS / 1000));
      return json(res, { role: acc[0] });
    }
    const session = sessionOf(req);
    if (req.method === 'POST' && p === '/api/logout') {
      if (session) SESSIONS.delete(session.token);
      res.setHeader('set-cookie', cookie(req, '', 0));
      return json(res, { ok: true });
    }
    if (!session) {
      // trang HTML thì chuyển sang trang đăng nhập, API thì báo 401 để trang tự chuyển
      if (req.method === 'GET' && !p.startsWith('/api/')) return res.writeHead(302, { location: `/login?next=${encodeURIComponent(req.url)}` }).end();
      return json(res, { errors: ['Phiên đăng nhập đã hết, hãy đăng nhập lại'] }, 401);
    }
    const { role } = session;
    // Dự án + môi trường đang chọn (trình duyệt gửi x-project, x-env); không hợp lệ thì lấy cái đầu tiên được phép
    const visible = store.visible(role, session.user);
    const ids = visible.map((x) => x.id);
    const project = visible.find((x) => x.id === req.headers['x-project']) ?? visible[0] ?? null;
    const env = project?.envs.find((x) => x.id === req.headers['x-env']) ?? project?.envs[0] ?? null;
    const conn = store.conn(env);
    const qc = (rel) => qcPath(rel, project ? [project.id] : []);
    const noProject = () => json(res, { errors: ['Tài khoản chưa được giao dự án nào, nhờ admin thêm vào dự án'] }, 400);
    const pages = { '/': 'index.html', '/dashboard': 'dashboard.html', '/results': 'results.html', '/editor': 'editor.html', '/templates': 'templates.html', '/generate': 'generate.html', '/settings': 'settings.html', '/accounts': 'accounts.html', '/huong-dan': '../../docs/qc/huong-dan/index.html', '/ai.js': 'ai.js', '/nav.js': 'nav.js' };
    if (req.method === 'GET' && pages[p]) {
      // Cloudflare tự cache file .js nên nav.js/ai.js bản cũ còn hiện sau khi deploy: thêm ?v=<lần khởi động> vào link script để mỗi lần deploy là URL mới, và no-store để không cache nữa
      const text = withUi(readFileSync(join(ROOT, 'web', 'public', pages[p]), 'utf8')).replace(/src="(nav|ai)\.js"/g, `src="$1.js?v=${BOOT}"`);
      return res.writeHead(200, { 'content-type': MIME[extname(pages[p])], 'cache-control': 'no-store' }).end(text);
    }
    if (req.method === 'GET' && /^\/huong-dan\/img\/[\w-]+\.png$/.test(p)) { // ảnh trong trang hướng dẫn
      const f = join(ROOT, 'docs', 'qc', p);
      return existsSync(f) ? sendFile(res, f) : send(res, 404, 'Không có ảnh');
    }
    if (req.method === 'GET' && p === '/api/state') {
      const runs = project ? listRuns(project.id) : [];
      return json(res, {
        role, user: session.user, aiEnabled: aiReady(aiOf(project)), running, canConfig: role === 'admin' || store.selfManaged(session.user),
        projects: visible.map(({ id, name, owner }) => ({ id, name, private: !!owner })), project: project && { id: project.id, name: project.name },
        envs: project?.envs.map(({ id, name, url, roles = [] }) => ({ id, name, url, roles: roles.map((r) => r.name) })) ?? [], env: env?.id ?? null,
        tickets: project?.tickets ?? [], cases: project ? listCases(project.id) : [], runs, hist: histories(forEnv(project ? listRuns(project.id, 200) : [], env?.id)), // lịch sử theo môi trường đang chọn
        owners: Object.fromEntries(visible.filter((x) => x.owner).map((x) => [x.id, x.owner])), // admin hệ thống thấy dự án riêng: nhãn "riêng của ..."
      });
    }
    if (p.startsWith('/api/admin/')) {
      const self = store.selfManaged(session.user); // tài khoản tự quản lý: chỉ cấu hình dự án riêng của mình (visible đã lọc), không quản lý tài khoản
      if (role !== 'admin' && !self) return json(res, { errors: ['Chỉ tài khoản admin được xem và sửa cấu hình'] }, 403);
      if (req.method === 'POST' && p === '/api/admin/projects') {
        const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
        return json(res, { id: store.createProject(body.name, self ? session.user : undefined) });
      }
      if (self && /^\/api\/admin\/(users|project-users)/.test(p)) return json(res, { errors: ['Chỉ tài khoản admin được quản lý tài khoản'] }, 403);
      const body = req.method === 'POST' ? JSON.parse((await readBody(req)).toString('utf8') || '{}') : {};
      // Trang Tài khoản hệ thống: không phụ thuộc dự án đang chọn nên đứng trước kiểm tra dự án
      const userRows = () => Object.entries(store.db.users).map(([user, u]) => ({ user, managed: !!u.hash, own: !!u.own, projects: u.projects.length }));
      if (req.method === 'GET' && p === '/api/admin/users') return json(res, { users: userRows() });
      if (req.method === 'POST' && p === '/api/admin/users') return store.saveUser(body.user, body.password, body.own), json(res, { users: userRows() });
      if (req.method === 'POST' && p === '/api/admin/users/role') {
        if (running) return busy(res);
        store.setRole(body.user, !!body.own);
        return json(res, { users: userRows() });
      }
      if (req.method === 'POST' && p === '/api/admin/users/delete') {
        if (running) return busy(res);
        store.deleteUser(body.user).forEach(purge);
        return json(res, { users: userRows() });
      }
      if (!project) return json(res, { errors: ['Chưa có dự án nào'] }, 400);
      const view = () => json(res, adminView(project, !self));
      if (req.method === 'GET' && p === '/api/admin/project') return view();
      if (req.method === 'POST' && p === '/api/admin/project') return store.saveProject(project.id, body), view();
      if (req.method === 'POST' && p === '/api/admin/project/delete') {
        if (self && project.owner !== session.user) return json(res, { errors: ['Chỉ admin hệ thống xoá được dự án chung'] }, 403);
        // body.id phải khớp dự án đang chọn để không xoá nhầm khi trang cũ còn mở dự án khác
        if (body.id !== project.id) return json(res, { errors: ['Dự án đang chọn đã đổi, tải lại trang rồi thử lại'] }, 409);
        if (running) return busy(res);
        store.deleteProject(project.id);
        purge(project.id);
        return json(res, { ok: true });
      }
      if (req.method === 'POST' && p === '/api/admin/env') return store.saveEnv(project.id, body), view();
      if (req.method === 'POST' && p === '/api/admin/schedule') return store.saveSchedule(project.id, body), view();
      if (req.method === 'POST' && p === '/api/admin/schedule/delete') return store.deleteSchedule(project.id, body.id), view();
      if (req.method === 'POST' && p === '/api/admin/notify') return store.saveNotify(project.id, body), view();
      if (req.method === 'POST' && p === '/api/admin/notify/test') {
        const sent = await sendNotify(store.notifyConf(project), `🔔 Tin thử từ QC web, dự án ${project.name}. Nhận được tin này là cấu hình đúng.`);
        return json(res, { ok: !!sent.length && sent.every((x) => x.ok), channels: sent, message: sent.length ? sent.map((x) => `${x.channel}: ${x.ok ? 'gửi được' : 'lỗi ' + x.message}`).join('; ') : 'Chưa cấu hình nơi nhận nào, nhập rồi bấm Lưu trước' });
      }
      if (req.method === 'POST' && p === '/api/admin/env/delete') return store.deleteEnv(project.id, body.id), view();
      if (req.method === 'POST' && p === '/api/admin/env/test') {
        // ô mật khẩu để trống + có id = thử bằng mật khẩu đã lưu
        const saved = project.envs.find((x) => x.id === body.id);
        const pick = (v, dflt) => v?.trim() || dflt || '';
        const s = { odooUrl: pick(body.url, saved?.url), odooDb: body.db?.trim() ?? saved?.db ?? '' };
        const main = await testOdoo({ ...s, odooUser: pick(body.user, saved?.user), odooPassword: pick(body.password, store.unseal(saved?.password)) });
        // thử luôn từng vai trò thêm, báo vai trò nào sai tài khoản/mật khẩu
        const roles = await Promise.all(store.parseRoles(body.roles, saved, true).map(async (r) => [r.name, await testOdoo({ ...s, odooUser: r.user, odooPassword: r.password })]));
        const bad = roles.filter(([, t]) => !t.ok);
        return json(res, { ok: main.ok && !bad.length, message: [main.message, ...bad.map(([n, t]) => `vai trò "${n}": ${t.message}`), ...(roles.length && !bad.length ? [`${roles.length} vai trò thêm đăng nhập được`] : [])].join('. ') });
      }
      if (req.method === 'POST' && p === '/api/admin/ai-models') {
        try {
          const models = await listModels(aiOf({ ai: { ...project.ai, ...body.ai, apiKey: body.ai?.apiKey?.trim() ? store.seal(body.ai.apiKey.trim()) : project.ai.apiKey } }));
          return json(res, { ok: true, models, message: `Kết nối được, có ${models.length} model` });
        } catch (e) {
          return json(res, { ok: false, message: e.status === 401 || e.status === 403 ? 'API key không đúng hoặc không có quyền' : `Không kết nối được: ${e.cause?.code || e.message}` });
        }
      }
      if (req.method === 'POST' && p === '/api/admin/project-users') return store.setProjectUsers(project.id, body.users ?? []), view();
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
      try { source = await readSource(file, await readBody(req)); } catch (e) { return json(res, { errors: [e.message] }, 400); }
      return streamAi(res, 'sinh kịch bản', async () => {
        // chưa nối được Odoo thì vẫn sinh, chỉ thiếu danh sách menu thật
        const menus = await menuPaths(conn).catch(() => []);
        const labels = async (f) => ({ hint: await labelHint(conn, f), warnings: await labelWarnings(conn, f, file) });
        return { ...(await aiGenerate({ source, name: file, ai, menus, roles: conn.odooRoles?.length > 1 ? conn.odooRoles.map(({ name, slug }) => ({ name, slug })) : [], labels })), file, menusKnown: menus.length > 0 };
      });
    }
    if (req.method === 'GET' && p === '/api/run-detail') { // 1 lần chạy theo id (deep link từ Tổng quan, kể cả lần cũ hơn 50 lần gần nhất)
      const id = q('id'), m = /^\d{8}-\d{6}$/.test(id) ? readMeta(id) : null;
      if (!m || !ids.includes(m.projectId)) return json(res, { errors: ['Không có lần chạy này hoặc bạn không được xem'] }, 404);
      if (m.projectId !== project?.id) return json(res, { errors: ['Lần chạy này thuộc dự án khác, hãy đổi dự án ở thanh trên cùng rồi mở lại'] }, 404);
      return json(res, { run: withTests(m) });
    }
    if (req.method === 'GET' && p === '/api/compare') { // so sánh 2 lần chạy xong, cùng dự án và môi trường; server tự xếp cũ → mới
      const get = (id) => { const m = /^\d{8}-\d{6}$/.test(id) ? readMeta(id) : null; return m && m.projectId === project?.id && m.status !== 'running' ? withTests(m) : null; };
      const x = get(q('a')), y = get(q('b'));
      if (!x || !y || x.id === y.id) return json(res, { errors: ['Chọn 2 lần chạy khác nhau, đã chạy xong, thuộc dự án đang chọn'] }, 400);
      if (x.envId !== y.envId) return json(res, { errors: [`Hai lần chạy khác môi trường (${x.envName} và ${y.envName}), không so sánh được`] }, 400);
      const [older, newer] = x.startedAt <= y.startedAt ? [x, y] : [y, x];
      return json(res, { older: { id: older.id, at: older.startedAt }, newer: { id: newer.id, at: newer.startedAt }, env: newer.envName, ...compareRuns(older, newer) });
    }
    if (req.method === 'GET' && p === '/api/dashboard') {
      if (!project) return noProject();
      const envId = q('env') === 'all' ? null : q('env') || env?.id;
      const days = Math.min(Math.max(Number(q('days')) || 30, 1), 365);
      const from = new Date(Date.now() - days * 864e5).toISOString();
      const d = dashboard(runsBetween(project.id, envId, from), appOf(project.id)), ticketOf = ticketIndex(project.tickets);
      d.failing.forEach((t) => { t.ticket = ticketOf(t.envId, t); });
      return json(res, { ...d, failedSchedules: failedSchedules(project.schedules, project.envs, envId, from), env: envId, period: days });
    }
    if (req.method === 'GET' && p === '/api/export') {
      let runs, name;
      if (q('run')) {
        const m = /^\d{8}-\d{6}$/.test(q('run')) && readMeta(q('run'));
        runs = m && ids.includes(m.projectId) && m.status !== 'running' ? [withTests(m)] : [];
        name = `ket-qua-${q('run')}.xlsx`;
      } else if (project) {
        const [from, to] = [q('from'), q('to')];
        if (!(Date.parse(from) < Date.parse(to))) return json(res, { errors: ['Chọn khoảng ngày hợp lệ (từ ngày trước đến ngày)'] }, 400);
        runs = runsBetween(project.id, q('env') === 'all' ? null : q('env') || env?.id, from, to).filter((m) => m.status !== 'running');
        name = `ket-qua-${project.id}-${new Date().toISOString().slice(0, 10)}.xlsx`;
      }
      if (!runs?.length) return json(res, { errors: ['Không có lần chạy nào để xuất'] }, 404);
      return send(res, 200, await exportRuns(runs, appOf(runs[0].projectId), ticketIndex(store.project(runs[0].projectId)?.tickets)), MIME['.xlsx'], name);
    }
    if (req.method === 'GET' && p === '/api/keywords') return sendFile(res, join(ROOT, 'src/bdd/keywords.json'));
    if (req.method === 'GET' && p === '/mau.xlsx') {
      // Sinh lại mỗi lần để luôn khớp danh sách hành động trong src/bdd/keywords.json
      const out = join(RUNS, '.mau.xlsx');
      execFileSync('node', ['scripts/make-excel-template.mjs', out], { cwd: ROOT });
      return sendFile(res, out, 'Mau-kich-ban.xlsx');
    }
    if (req.method === 'GET' && p === '/api/file') {
      const f = qc(q('path'));
      return f && existsSync(join(ROOT, f)) ? sendFile(res, join(ROOT, f), q('download') ? basename(f) : undefined) : send(res, 404, 'Không có file');
    }
    if (req.method === 'GET' && p.startsWith('/runs/')) {
      // chỉ phục vụ thư mục của lần chạy thuộc dự án được phép (runs/ còn chứa cấu hình đã mã hoá, khoá, file tạm)
      const id = p.split('/')[2];
      if (!/^\d{8}-\d{6}$/.test(id) || !ids.includes(readMeta(id)?.projectId)) return send(res, 404, 'Không có file');
      let f = resolve(RUNS, '.' + p.slice('/runs'.length));
      if (!f.startsWith(join(RUNS, id) + sep)) return send(res, 403, 'Không được phép');
      if (existsSync(f) && statSync(f).isDirectory()) f = join(f, 'index.html');
      return existsSync(f) ? sendFile(res, f) : send(res, 404, 'Không có file');
    }
    if (req.method === 'POST' && p === '/api/check') {
      const text = (await readBody(req)).toString('utf8');
      const name = basename(q('path') || 'kịch bản');
      const errors = checkFeature(text, name);
      return json(res, { errors, warnings: errors.length ? [] : await labelWarnings(conn, text, name) });
    }
    if (req.method === 'POST' && p === '/api/suggest') {
      return json(res, await suggest(conn, (await readBody(req)).toString('utf8'), Number(q('pos'))));
    }
    // shortcut: không cho sửa file khi đang chạy vì bước chuyển đổi đọc cả thư mục; muốn sửa song song thì chép kịch bản ra thư mục riêng cho mỗi lần chạy
    if (req.method === 'POST' && p === '/api/upload') {
      // upload: chỉ lấy tên file, Excel vào testcases/, Gherkin vào features/
      const name = basename(String(q('name') || ''));
      if (!project) return noProject();
      const path = qc(name.endsWith('.xlsx') ? `testcases/${project.id}/${name}` : `features/${project.id}/${name}`);
      if (!path) return json(res, { errors: ['Chỉ nhận file .xlsx hoặc .feature'] }, 400);
      if (q('dry')) { // xem trước, không ghi: tên kịch bản trong file và file này có thay file cũ không
        const { errors, text } = convert(path, await readBody(req));
        return json(res, { errors, path, exists: existsSync(join(ROOT, path)), scenarios: [...text.matchAll(/^\s*(?:Kịch bản|Scenario)\s*:\s*(.+?)\s*$/gm)].map((x) => x[1]) });
      }
      if (running) return busy(res);
      const r = await save(path, await readBody(req), conn);
      return json(res, { ...r, path }, r.errors.length ? 400 : 200);
    }
    if (req.method === 'GET' && p === '/api/templates') return json(res, { modules: loadTemplates(ROOT), data: loadData(ROOT) });
    if (req.method === 'POST' && p === '/api/template/use') {
      if (!project) return noProject();
      const t = pickTemplate(ROOT, q('id'), project.id, (f) => existsSync(join(ROOT, f)), env?.data);
      if (!t) return json(res, { errors: ['Không có bộ mẫu này'] }, 404);
      if (running) return busy(res);
      const r = await save(t.path, t.text, conn);
      return json(res, { ...r, path: t.path, replaced: t.replaced }, r.errors.length ? 400 : 200);
    }
    if (req.method === 'POST' && p === '/api/save') {
      const path = qc(q('path'));
      if (!path?.endsWith('.feature')) return json(res, { errors: ['Tên file không hợp lệ'] }, 400);
      if (running) return busy(res);
      const r = await save(path, await readBody(req), conn);
      return json(res, { ...r, path }, r.errors.length ? 400 : 200);
    }
    if (req.method === 'POST' && p === '/api/delete') {
      const path = qc(q('path'));
      if (running) return busy(res);
      if (path && existsSync(join(ROOT, path))) unlinkSync(join(ROOT, path));
      return json(res, { errors: [] });
    }
    if (req.method === 'POST' && p === '/api/ticket') { // mọi tài khoản có quyền vào dự án đều gắn được link ticket; chỉ lưu link
      if (!project) return noProject();
      store.setTicket(project.id, JSON.parse((await readBody(req)).toString('utf8') || '{}'));
      return json(res, { errors: [] });
    }
    if (req.method === 'POST' && p === '/api/stop') {
      const m = running && readMeta(running);
      if (!m || m.projectId !== project?.id) return json(res, { errors: ['Không có lần chạy nào đang diễn ra trong dự án này'] }, 404);
      if (!proc.stoppedBy) stopRun(session.user);
      return json(res, { id: running });
    }
    if (req.method === 'POST' && p === '/api/run') {
      if (running) return json(res, { errors: ['Đang có lần chạy khác'] }, 409);
      if (!project) return noProject();
      if (q('retry')) { // chạy lại các kịch bản lỗi của 1 lần chạy, trên đúng môi trường của lần đó, với phiên bản kịch bản hiện tại
        const from = q('retry'), m = /^\d{8}-\d{6}$/.test(from) ? readMeta(from) : null;
        if (!m || m.projectId !== project.id || m.status === 'running') return json(res, { errors: ['Không có lần chạy đã xong này trong dự án đang chọn'] }, 404);
        const target = project.envs.find((e) => e.id === m.envId);
        if (!target) return json(res, { errors: [`Môi trường "${m.envName}" của lần chạy này đã bị xoá nên không chạy lại được`] }, 400);
        const c = store.conn(target);
        if (!c.odooUrl || !c.odooUser || !c.odooPassword) return json(res, { errors: [`Môi trường "${target.name}" chưa đủ thông tin kết nối Odoo`] }, 400);
        const { files, gone, titles, cases } = retryFiles(withTests(m), (f) => existsSync(join(ROOT, f)));
        if (!files.length) return json(res, { errors: [gone ? `Cả ${gone} file lỗi đã bị xoá khỏi dự án, không còn gì để chạy lại` : 'Lần chạy này không có kịch bản lỗi nào'] }, 400);
        return json(res, { id: startRun(files, undefined, project, target, { retryOf: from, titles }), files: files.length, cases, gone });
      }
      if (!conn.odooUrl || !conn.odooUser || !conn.odooPassword) return json(res, { errors: [env ? `Môi trường "${env.name}" chưa đủ thông tin: admin vào ⚙ Cấu hình dự án, nhập địa chỉ, tài khoản, mật khẩu Odoo rồi bấm Lưu` : 'Dự án chưa có môi trường Odoo nào: admin vào ⚙ Cấu hình dự án để thêm'] }, 400);
      const tag = q('tag');
      const files = tag ? listCases(project.id).filter((c) => c.tags.includes(tag)).map((c) => c.path)
        : url.searchParams.getAll('file').map(qc).filter((f) => f && existsSync(join(ROOT, f)));
      if (!files.length) return json(res, { errors: [tag ? `Không có kịch bản nào gắn tag @${tag}` : 'Chọn ít nhất 1 kịch bản'] }, 400);
      return json(res, { id: startRun(files, tag || undefined, project, env) });
    }
    send(res, 404, 'Không tìm thấy');
  } catch (e) {
    if (e instanceof Invalid) return json(res, { errors: [e.message] }, 400);
    console.error(e);
    json(res, { errors: [String(e.message || e)] }, 500);
  }
});

// Lần chạy bị ngắt giữa chừng (server tắt) thì đánh dấu lỗi
for (const { progress, ...m } of listRuns()) if (m.status === 'running') writeMeta(m.id, { ...m, status: 'failed', note: 'Server khởi động lại khi đang chạy' });
setInterval(tickSchedules, 30_000);
server.listen(PORT, () => console.log(`Web QC: http://localhost:${PORT}`));
