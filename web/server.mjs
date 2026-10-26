// Web cho QC: tải file mẫu, upload Excel/Gherkin, soạn Gherkin, bấm Chạy, xem báo cáo và lịch sử. Không cần git/npm.
// Chạy: WEB_PASSWORD=... node web/server.mjs  (hoặc docker compose up). Mật khẩu Odoo lấy từ .env, QC không phải nhập.
import 'dotenv/config';
import { createServer } from 'node:http';
import { spawn, execFileSync } from 'node:child_process';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { checkFeature } from '../scripts/check-feature.mjs';
import { aiReady, aiReview, DEFAULT_MODEL, listModels, PROVIDERS } from './ai-review.mjs';
import { labelHint, labelWarnings, suggest, withScheme } from './odoo-labels.mjs';
import { caseInfo, summarize } from './results.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const RUNS = join(ROOT, 'runs');
const PORT = Number(process.env.PORT || 8080);
const { WEB_USER = 'qc', WEB_PASSWORD, ADMIN_USER = 'admin', ADMIN_PASSWORD } = process.env;
if (!WEB_PASSWORD) throw new Error('Thiếu biến môi trường WEB_PASSWORD (mật khẩu đăng nhập trang web)');
mkdirSync(RUNS, { recursive: true });

// 2 tài khoản: QC (soạn, chạy) và admin (thêm trang Cấu hình). Không đặt ADMIN_PASSWORD thì không ai vào được Cấu hình.
// Đăng nhập bằng trang /login + cookie phiên (thay Basic auth) để có nút Đăng xuất / đổi tài khoản.
const sha = (s) => createHash('sha256').update(s).digest();
const ACCOUNTS = [['qc', WEB_USER, sha(`${WEB_USER}:${WEB_PASSWORD}`)], ...(ADMIN_PASSWORD ? [['admin', ADMIN_USER, sha(`${ADMIN_USER}:${ADMIN_PASSWORD}`)]] : [])];
const checkLogin = (user, password) => {
  const got = sha(`${user}:${password}`);
  return ACCOUNTS.find(([, , h]) => timingSafeEqual(got, h)) ?? null;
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

// Cấu hình kết nối: lưu ở runs/settings.json (ổ dữ liệu của server), mặc định lấy từ .env. Mật khẩu/API key không bao giờ gửi về trình duyệt.
const SETTINGS = join(RUNS, 'settings.json');
const SECRETS = ['odooPassword', 'aiApiKey'];
function settings() {
  let saved = {};
  try { saved = JSON.parse(readFileSync(SETTINGS, 'utf8')); } catch {}
  const env = process.env;
  const defaults = {
    odooUrl: env.ODOO_URL || env.ODOO19E_URL || '', odooDb: env.ODOO_DB || env.ODOO19E_DB || '',
    odooUser: env.ODOO_USER || '', odooPassword: env.ODOO_PASSWORD || '',
    aiProvider: env.AI_PROVIDER || 'anthropic', aiBaseUrl: env.AI_BASE_URL || '', aiApiKey: env.AI_API_KEY || env.ANTHROPIC_API_KEY || '', aiModel: env.AI_MODEL || '',
  };
  return Object.fromEntries(Object.entries(defaults).map(([k, v]) => [k, saved[k] || v]));
}
const publicSettings = (s) => ({ ...Object.fromEntries(Object.entries(s).filter(([k]) => !SECRETS.includes(k))), hasOdooPassword: !!s.odooPassword, hasApiKey: !!s.aiApiKey, providers: PROVIDERS, defaultModel: DEFAULT_MODEL });
const aiOf = (s) => ({ provider: s.aiProvider, baseUrl: s.aiBaseUrl, apiKey: s.aiApiKey, model: s.aiModel });
/** Gộp giá trị trên form vào cấu hình hiện tại; ô mật khẩu để trống = giữ nguyên */
const merge = (cur, body) => Object.fromEntries(Object.keys(cur).map((k) => [k, typeof body[k] === 'string' && (body[k].trim() || !SECRETS.includes(k)) ? body[k].trim() : cur[k]]));

async function testOdoo(s) {
  if (!s.odooUrl || !s.odooUser || !s.odooPassword) return { ok: false, message: 'Điền đủ địa chỉ, tài khoản và mật khẩu' };
  try {
    const r = await fetch(`${withScheme(s.odooUrl)}/web/session/authenticate`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(20_000),
      body: JSON.stringify({ jsonrpc: '2.0', method: 'call', params: { db: s.odooDb, login: s.odooUser, password: s.odooPassword } }),
    });
    const d = await r.json().catch(() => null);
    if (d?.result?.uid) return { ok: true, message: `Kết nối được, đăng nhập là "${d.result.name || s.odooUser}"${d.result.db ? `, database ${d.result.db}` : ''}` };
    const err = d?.error?.data?.message || d?.error?.message || `HTTP ${r.status}`;
    return { ok: false, message: /access denied|wrong login/i.test(err) ? 'Sai tài khoản hoặc mật khẩu' : /database/i.test(err) ? `Database không đúng: ${err}` : err };
  } catch (e) {
    return { ok: false, message: `Không kết nối được tới ${s.odooUrl}: ${e.cause?.code || e.message}` };
  }
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.webm': 'video/webm', '.zip': 'application/zip', '.txt': 'text/plain; charset=utf-8', '.feature': 'text/plain; charset=utf-8', '.svg': 'image/svg+xml', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };
const send = (res, code, body, type = 'text/plain; charset=utf-8') => res.writeHead(code, { 'content-type': type }).end(body);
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

/** Đường dẫn kịch bản QC được phép (tính từ thư mục gốc): testcases/<tên>.xlsx hoặc features/**.feature. Chặn ../ và file sinh tự động. */
function qcPath(rel) {
  const p = normalize(String(rel || '')).replaceAll('\\', '/');
  const parts = p.split('/');
  if (parts.some((s) => !s || s.startsWith('.') || s.startsWith('~$'))) return null;
  if (parts.length === 2 && parts[0] === 'testcases' && p.endsWith('.xlsx')) return p;
  if (parts.length >= 2 && parts[0] === 'features' && parts[1] !== '_excel' && p.endsWith('.feature')) return p;
  return null;
}
const walk = (dir) => (existsSync(join(ROOT, dir)) ? readdirSync(join(ROOT, dir), { recursive: true }).map((f) => `${dir}/${f.replaceAll('\\', '/')}`) : []);
const infoCache = new Map(); // path → { mtime, tags, app }; Excel phải chuyển đổi mới đọc được nên chỉ đọc lại khi file đổi
function info(path, mtime) {
  const hit = infoCache.get(path);
  if (hit?.mtime === +mtime) return hit;
  let i = { tags: [], app: 'Khác' };
  try { i = caseInfo(asGherkin(path)); } catch {}
  infoCache.set(path, { ...i, mtime: +mtime });
  return i;
}
const listCases = () => [...walk('testcases'), ...walk('features')].filter(qcPath).sort().map((path) => {
  const mtime = statSync(join(ROOT, path)).mtime;
  const { tags, app } = info(path, mtime);
  return { path, mtime, tags, app };
});

/** Nội dung Gherkin của kịch bản (Excel thì chuyển đổi) để gửi AI */
const asGherkin = (path) => path.endsWith('.xlsx')
  ? execFileSync('node', ['scripts/excel-to-feature.mjs', join(ROOT, path)], { cwd: ROOT, encoding: 'utf8' })
  : readFileSync(join(ROOT, path), 'utf8');

/** Kiểm tra trước khi nhận file; trả về danh sách lỗi (rỗng = hợp lệ) */
function check(path, buf) {
  if (path.endsWith('.feature')) return checkFeature(buf.toString('utf8'), basename(path));
  const tmp = join(RUNS, `.check-${process.hrtime.bigint()}.xlsx`);
  writeFileSync(tmp, buf);
  try {
    execFileSync('node', ['scripts/excel-to-feature.mjs', tmp], { cwd: ROOT, stdio: 'pipe' });
    return [];
  } catch (e) {
    const msg = /^\w*Error: (.+ \/ sheet .+)$/m.exec(String(e.stderr))?.[1] || 'File không phải Excel .xlsx hoặc bị hỏng';
    return [msg.replaceAll(basename(tmp), basename(path))];
  } finally {
    unlinkSync(tmp);
  }
}
/** Lưu nếu hợp lệ; cảnh báo nhãn không thấy trên Odoo không chặn lưu */
async function save(path, buf) {
  const errors = check(path, buf);
  if (errors.length) return { errors, warnings: [] };
  mkdirSync(dirname(join(ROOT, path)), { recursive: true });
  writeFileSync(join(ROOT, path) + '.tmp', buf);
  renameSync(join(ROOT, path) + '.tmp', join(ROOT, path));
  return { errors, warnings: await labelWarnings(settings(), asGherkin(path), basename(path)) };
}

let running = null; // id lần chạy hiện tại; chạy lần lượt vì dùng chung 1 tài khoản Odoo

function readMeta(id) {
  try { return JSON.parse(readFileSync(join(RUNS, id, 'meta.json'), 'utf8')); } catch { return null; }
}
function writeMeta(id, meta) { writeFileSync(join(RUNS, id, 'meta.json'), JSON.stringify(meta)); }
const listRuns = () => readdirSync(RUNS).filter((d) => existsSync(join(RUNS, d, 'meta.json'))).sort().reverse().slice(0, 50).map(readMeta).filter(Boolean)
  .map((m) => (m.status === 'running' || m.tests ? m : withResults(m)));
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

function startRun(files, tag) {
  const id = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  const dir = join(RUNS, id);
  mkdirSync(dir);
  const meta = { id, files, tag, status: 'running', startedAt: new Date().toISOString() };
  writeMeta(id, meta);
  running = id;
  // Lọc theo file spec sinh ra trong .features-gen/; Excel được chuyển thành features/_excel/<tên>.feature
  const filters = files.map((f) => escapeRegex(f.endsWith('.xlsx') ? `features/_excel/${basename(f, '.xlsx')}.feature` : f) + '\\.spec');
  if (tag) filters.push('--grep', `@${escapeRegex(tag)}(?![^\\s])`); // chỉ chạy kịch bản có đúng tag này
  const log = createWriteStream(join(dir, 'log.txt'));
  const s = settings();
  const child = spawn('sh', ['-c', 'npm run pretest --silent && npx playwright test --project=qc --reporter=list,html,json "$@"', 'sh', ...filters], {
    cwd: ROOT,
    env: {
      ...process.env,
      ODOO_URL: s.odooUrl, ODOO_DB: s.odooDb, ODOO_USER: s.odooUser, ODOO_PASSWORD: s.odooPassword,
      CI: '1', FORCE_COLOR: '0',
      PLAYWRIGHT_HTML_OUTPUT_DIR: join(dir, 'report'), PLAYWRIGHT_HTML_OPEN: 'never',
      PLAYWRIGHT_JSON_OUTPUT_NAME: join(dir, 'result.json'),
    },
  });
  child.stdout.pipe(log, { end: false });
  child.stderr.pipe(log, { end: false });
  child.on('close', (code) => {
    log.end();
    const done = withResults({ ...meta, status: code === 0 ? 'passed' : 'failed', finishedAt: new Date().toISOString() });
    writeMeta(id, done.tests ? done : { ...done, note: logReason(join(dir, 'log.txt')) });
    running = null;
  });
  return id;
}

const busy = (res) => json(res, { errors: ['Đang chạy test, đợi chạy xong rồi thử lại'] }, 409);

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = decodeURIComponent(url.pathname);
  const q = (k) => url.searchParams.get(k);
  try {
    if (req.method === 'GET' && p === '/login') return sendFile(res, join(ROOT, 'web', 'login.html'));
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
    const pages = { '/': 'index.html', '/editor': 'editor.html', '/settings': 'settings.html', '/ai.js': 'ai.js', '/nav.js': 'nav.js' };
    if (req.method === 'GET' && pages[p]) return sendFile(res, join(ROOT, 'web', pages[p]));
    if (req.method === 'GET' && p === '/api/state') return json(res, { role, user: session.user, aiEnabled: aiReady(aiOf(settings())), running, cases: listCases(), runs: listRuns() });
    if (p.startsWith('/api/settings')) {
      if (role !== 'admin') return json(res, { errors: ['Chỉ tài khoản admin được xem và sửa cấu hình'] }, 403);
      if (req.method === 'GET' && p === '/api/settings') return json(res, publicSettings(settings()));
      const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
      if (req.method === 'POST' && p === '/api/settings/test') return json(res, await testOdoo(merge(settings(), body)));
      if (req.method === 'POST' && p === '/api/settings/ai-models') {
        try {
          const models = await listModels(aiOf(merge(settings(), body)));
          return json(res, { ok: true, models, message: `Kết nối được, có ${models.length} model` });
        } catch (e) {
          return json(res, { ok: false, message: e.status === 401 || e.status === 403 ? 'API key không đúng hoặc không có quyền' : `Không kết nối được: ${e.cause?.code || e.message}` });
        }
      }
      if (req.method === 'POST' && p === '/api/settings') {
        const next = merge(settings(), body);
        writeFileSync(SETTINGS, JSON.stringify(next), { mode: 0o600 });
        return json(res, publicSettings(next));
      }
    }
    if (req.method === 'POST' && p === '/api/ai') {
      const ai = aiOf(settings());
      if (!aiReady(ai)) return json(res, { errors: ['Chưa bật AI kiểm tra: admin cần nhập API key trong trang Cấu hình'] }, 400);
      // kịch bản đang soạn (gửi kèm nội dung) hoặc file đã lưu (?path=)
      const path = qcPath(q('path'));
      const body = (await readBody(req)).toString('utf8');
      if (!body && !(path && existsSync(join(ROOT, path)))) return json(res, { errors: ['Không có kịch bản để kiểm tra'] }, 400);
      // AI có thể mất hơn 100 giây; Cloudflare cắt (524, trang HTML) nếu chưa có phản hồi nào. Gửi header ngay và dấu cách giữ kết nối,
      // rồi JSON ở cuối (khoảng trắng đầu JSON vẫn hợp lệ). Vì đã gửi 200 nên lỗi nằm trong { errors } như các API khác.
      res.writeHead(200, { 'content-type': 'application/json' }).flushHeaders();
      const keepAlive = setInterval(() => res.write(' '), 15_000);
      try {
        const file = basename(path || q('path') || 'kịch bản');
        const text = body || asGherkin(path);
        res.end(JSON.stringify({ ...(await aiReview(text, file, ai, await labelHint(settings(), text))), file }));
      } catch (e) {
        console.error(e);
        res.end(JSON.stringify({ errors: [e.status === 401 ? 'API key AI không đúng, admin kiểm tra lại trong trang Cấu hình' : `AI kiểm tra lỗi: ${e.message}`] }));
      } finally {
        clearInterval(keepAlive);
      }
      return;
    }
    if (req.method === 'GET' && p === '/api/keywords') return sendFile(res, join(ROOT, 'src/bdd/keywords.json'));
    if (req.method === 'GET' && p === '/mau.xlsx') {
      // Sinh lại mỗi lần để luôn khớp danh sách hành động trong src/bdd/keywords.json
      const out = join(RUNS, '.mau.xlsx');
      execFileSync('node', ['scripts/make-excel-template.mjs', out], { cwd: ROOT });
      return sendFile(res, out, 'Mau-kich-ban.xlsx');
    }
    if (req.method === 'GET' && p === '/api/file') {
      const f = qcPath(q('path'));
      return f && existsSync(join(ROOT, f)) ? sendFile(res, join(ROOT, f), q('download') ? basename(f) : undefined) : send(res, 404, 'Không có file');
    }
    if (req.method === 'GET' && p.startsWith('/runs/')) {
      let f = resolve(RUNS, '.' + p.slice('/runs'.length));
      if (!f.startsWith(RUNS + sep)) return send(res, 403, 'Không được phép');
      if (existsSync(f) && statSync(f).isDirectory()) f = join(f, 'index.html');
      return existsSync(f) ? sendFile(res, f) : send(res, 404, 'Không có file');
    }
    if (req.method === 'POST' && p === '/api/check') {
      const text = (await readBody(req)).toString('utf8');
      const name = basename(q('path') || 'kịch bản');
      const errors = checkFeature(text, name);
      return json(res, { errors, warnings: errors.length ? [] : await labelWarnings(settings(), text, name) });
    }
    if (req.method === 'POST' && p === '/api/suggest') {
      return json(res, await suggest(settings(), (await readBody(req)).toString('utf8'), Number(q('pos'))));
    }
    // shortcut: không cho sửa file khi đang chạy vì bước chuyển đổi đọc cả thư mục; muốn sửa song song thì chép kịch bản ra thư mục riêng cho mỗi lần chạy
    if (req.method === 'POST' && p === '/api/upload') {
      // upload: chỉ lấy tên file, Excel vào testcases/, Gherkin vào features/
      const name = basename(String(q('name') || ''));
      const path = qcPath(name.endsWith('.xlsx') ? `testcases/${name}` : `features/${name}`);
      if (!path) return json(res, { errors: ['Chỉ nhận file .xlsx hoặc .feature'] }, 400);
      if (running) return busy(res);
      const r = await save(path, await readBody(req));
      return json(res, { ...r, path }, r.errors.length ? 400 : 200);
    }
    if (req.method === 'POST' && p === '/api/save') {
      const path = qcPath(q('path'));
      if (!path?.endsWith('.feature')) return json(res, { errors: ['Tên file không hợp lệ'] }, 400);
      if (running) return busy(res);
      const r = await save(path, await readBody(req));
      return json(res, { ...r, path }, r.errors.length ? 400 : 200);
    }
    if (req.method === 'POST' && p === '/api/delete') {
      const path = qcPath(q('path'));
      if (running) return busy(res);
      if (path && existsSync(join(ROOT, path))) unlinkSync(join(ROOT, path));
      return json(res, { errors: [] });
    }
    if (req.method === 'POST' && p === '/api/run') {
      if (running) return json(res, { errors: ['Đang có lần chạy khác'] }, 409);
      const s = settings();
      if (!s.odooUrl || !s.odooUser || !s.odooPassword) return json(res, { errors: ['Chưa có kết nối Odoo: admin vào trang ⚙ Cấu hình kết nối, nhập địa chỉ, tài khoản, mật khẩu Odoo rồi bấm Lưu'] }, 400);
      const tag = q('tag');
      const files = tag ? listCases().filter((c) => c.tags.includes(tag)).map((c) => c.path)
        : url.searchParams.getAll('file').map(qcPath).filter((f) => f && existsSync(join(ROOT, f)));
      if (!files.length) return json(res, { errors: [tag ? `Không có kịch bản nào gắn tag @${tag}` : 'Chọn ít nhất 1 kịch bản'] }, 400);
      return json(res, { id: startRun(files, tag || undefined) });
    }
    send(res, 404, 'Không tìm thấy');
  } catch (e) {
    console.error(e);
    json(res, { errors: [String(e.message || e)] }, 500);
  }
});

// Lần chạy bị ngắt giữa chừng (server tắt) thì đánh dấu lỗi
for (const m of listRuns()) if (m.status === 'running') writeMeta(m.id, { ...m, status: 'failed', note: 'Server khởi động lại khi đang chạy' });
server.listen(PORT, () => console.log(`Web QC: http://localhost:${PORT}`));
