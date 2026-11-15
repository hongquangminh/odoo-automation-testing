// Chặn dò mật khẩu: quá MAX lần sai trong WINDOW thì khoá theo địa chỉ máy hoặc theo tên đăng nhập (bất kỳ cái nào chạm ngưỡng).
// shortcut: đếm trong bộ nhớ, server khởi động lại thì đếm lại từ đầu; cần bền hơn thì lưu ra file.
const MAX = Number(process.env.LOGIN_MAX_FAILS) || 10;
const WINDOW = 15 * 60_000;
const fails = new Map(); // khoá ("ip:..." / "user:...") → mốc thời gian các lần sai còn trong cửa sổ
const recent = (key, now) => {
  const hits = (fails.get(key) ?? []).filter((t) => now - t < WINDOW);
  hits.length ? fails.set(key, hits) : fails.delete(key);
  return hits;
};
// Sau Cloudflare thì cf-connecting-ip là địa chỉ khách; không có thì lấy địa chỉ kết nối
export const clientIp = (req) => String(req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for']?.split(',')[0] || req.socket.remoteAddress || '').trim();
const keys = (ip, user) => [`ip:${ip}`, `user:${String(user).toLowerCase()}`];
/** Số giây còn bị khoá (0 = được thử) */
export function lockedFor(ip, user, now = Date.now()) {
  return Math.max(0, ...keys(ip, user).map((k) => { const h = recent(k, now); return h.length >= MAX ? Math.ceil((h[0] + WINDOW - now) / 1000) : 0; }));
}
export function recordFail(ip, user, now = Date.now()) {
  if (fails.size > 10_000) for (const k of fails.keys()) recent(k, now); // dọn khoá cũ để không phình bộ nhớ khi bị dò bằng nhiều tên
  for (const k of keys(ip, user)) fails.set(k, [...recent(k, now), now]);
}
export const recordOk = (user) => fails.delete(keys('', user)[1]);
