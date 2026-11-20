// Trang đăng nhập, giao diện chung (ui.css) và đăng xuất: các đường dẫn không cần phiên.
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { checkLogin, cookie, SESSION_MS, SESSIONS } from '../lib/auth.mjs';
import { ROOT } from '../lib/config.mjs';
import { clientIp, lockedFor, recordFail, recordOk } from '../lib/login-limit.mjs';
import { json, MIME, readJson, withUi } from '../lib/http.mjs';

// Biểu tượng tab: trình duyệt tự xin /favicon.ico (kể cả trang đăng nhập) nên phải phục vụ trước khi có phiên; có ?v= (link trong trang) thì giữ lâu, không thì 1 ngày; 'private' để Cloudflare không giữ
const ICONS = new Set(['/favicon.svg', '/favicon.ico', '/favicon-32.png', '/apple-touch-icon.png']);

export async function handle({ req, res, p, session }) {
  if ((req.method === 'GET' || req.method === 'HEAD') && ICONS.has(p)) {
    const file = join(ROOT, 'web', 'public', p);
    return res.writeHead(200, { 'content-type': MIME[extname(p)], 'cache-control': /[?&]v=/.test(req.url) ? 'private, max-age=31536000, immutable' : 'private, max-age=86400' }).end(req.method === 'HEAD' ? undefined : readFileSync(file));
  }
  if (req.method === 'GET' && p === '/ui.css') return res.writeHead(200, { 'content-type': MIME['.css'], 'cache-control': /[?&]v=/.test(req.url) ? 'private, max-age=31536000, immutable' : 'no-store' }).end(readFileSync(join(ROOT, 'web', 'public', 'ui.css')));
  if (req.method === 'GET' && p === '/login') return res.writeHead(200, { 'content-type': MIME['.html'], 'cache-control': 'no-store' }).end(withUi(readFileSync(join(ROOT, 'web', 'public', 'login.html'), 'utf8')));
  if (req.method === 'POST' && p === '/api/login') {
    const { user = '', password = '' } = await readJson(req);
    const ip = clientIp(req), name = String(user).trim();
    const wait = lockedFor(ip, name);
    if (wait) return res.writeHead(429, { 'content-type': MIME['.json'], 'retry-after': wait }).end(JSON.stringify({ errors: [`Đăng nhập sai quá nhiều lần, thử lại sau ${Math.ceil(wait / 60)} phút`] }));
    const acc = checkLogin(name, String(password));
    if (!acc) { recordFail(ip, name); return json(res, { errors: ['Sai tài khoản hoặc mật khẩu'] }, 401); }
    recordOk(name);
    const token = randomBytes(24).toString('base64url');
    SESSIONS.set(token, { role: acc[0], user: acc[1], expires: Date.now() + SESSION_MS });
    res.setHeader('set-cookie', cookie(req, token, SESSION_MS / 1000));
    return json(res, { role: acc[0] });
  }
  if (req.method === 'POST' && p === '/api/logout') {
    if (session) SESSIONS.delete(session.token);
    res.setHeader('set-cookie', cookie(req, '', 0));
    return json(res, { ok: true });
  }
}
