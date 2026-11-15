// Đăng nhập: 2 tài khoản từ .env + tài khoản QC do admin tạo; phiên lưu trong bộ nhớ.
import { createHash, timingSafeEqual } from 'node:crypto';
import { ADMIN_PASSWORD, ADMIN_USER, WEB_PASSWORD, WEB_USER } from './config.mjs';
import { store } from './store.mjs';

// 2 tài khoản: QC (soạn, chạy) và admin (thêm trang Cấu hình). Không đặt ADMIN_PASSWORD thì không ai vào được Cấu hình.
// Đăng nhập bằng trang /login + cookie phiên (thay Basic auth) để có nút Đăng xuất / đổi tài khoản.
const sha = (s) => createHash('sha256').update(s).digest();
const ACCOUNTS = [['qc', WEB_USER, sha(`${WEB_USER}:${WEB_PASSWORD}`)], ...(ADMIN_PASSWORD ? [['admin', ADMIN_USER, sha(`${ADMIN_USER}:${ADMIN_PASSWORD}`)]] : [])];
export const checkLogin = (user, password) => {
  const got = sha(`${user}:${password}`);
  // thêm tài khoản QC do admin tạo (lưu băm scrypt trong runs/projects.json)
  return ACCOUNTS.find(([, , h]) => timingSafeEqual(got, h)) ?? (store.verify(user, password) ? ['qc', user] : null);
};
// shortcut: phiên lưu trong bộ nhớ, server khởi động lại thì phải đăng nhập lại; cần giữ phiên qua deploy thì lưu ra file
export const SESSIONS = new Map(); // token → { role, user, expires }
export const SESSION_MS = 12 * 3600_000;
export const revokeSessions = (user) => {
  const u = String(user ?? '').trim();
  for (const [token, s] of SESSIONS) if (s.user === u) SESSIONS.delete(token);
};
export const sessionOf = (req) => {
  const token = /(?:^|;\s*)qc_session=([\w-]+)/.exec(req.headers.cookie || '')?.[1];
  const s = token && SESSIONS.get(token);
  if (!s || s.expires < Date.now()) return (token && SESSIONS.delete(token), null);
  if (s.user !== WEB_USER && s.user !== ADMIN_USER && !store.db.users[s.user]) return (SESSIONS.delete(token), null);
  return { token, ...s };
};
export const cookie = (req, token, maxAge) => `qc_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${req.headers['x-forwarded-proto'] === 'https' || process.env.COOKIE_SECURE === '1' ? '; Secure' : ''}`;
