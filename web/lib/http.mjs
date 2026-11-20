// Hàm trả lời HTTP dùng chung cho các route.
import { createReadStream, statSync } from 'node:fs';
import { extname } from 'node:path';
import { BOOT } from './config.mjs';
import { COMPAT, ICONS, lowerHtml } from './legacy.mjs';

// Biểu tượng tab: link tuyệt đối vì trang con (vd /huong-dan) cũng dùng; .ico (sizes cụ thể, không 'any' kẻo Chrome chọn nhầm .ico thay svg) cho trình duyệt cũ như Safari 12, svg cho trình duyệt mới, apple-touch-icon cho iPad/iPhone; favicon-32.png chỉ để ai/công cụ gọi trực tiếp
const FAVICON = `<link rel="icon" href="/favicon.ico?v=${BOOT}" sizes="32x32">\n<link rel="icon" href="/favicon.svg?v=${BOOT}" type="image/svg+xml">\n<link rel="apple-touch-icon" href="/apple-touch-icon.png?v=${BOOT}">`;
export const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.webm': 'video/webm', '.zip': 'application/zip', '.txt': 'text/plain; charset=utf-8', '.feature': 'text/plain; charset=utf-8', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };
export const send = (res, code, body, type = 'text/plain; charset=utf-8', download) => res.writeHead(code, { 'content-type': type, ...(download && { 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(download)}` }) }).end(body);
export const json = (res, data, code = 200) => send(res, code, JSON.stringify(data), 'application/json');
export const sendFile = (res, file, download) => {
  const headers = { 'content-type': MIME[extname(file)] || 'application/octet-stream', 'content-length': statSync(file).size };
  if (download) headers['content-disposition'] = `attachment; filename*=UTF-8''${encodeURIComponent(download)}`;
  res.writeHead(200, headers);
  createReadStream(file).pipe(res);
};
export const readBody = async (req) => {
  const chunks = [];
  let size = 0;
  for await (const c of req) { if ((size += c.length) > 10e6) throw Object.assign(new Error('File quá lớn (tối đa 10MB)'), { expose: true, status: 413 }); chunks.push(c); }
  return Buffer.concat(chunks);
};
/** Body JSON dạng object của request; rỗng = {}. Sai cú pháp hoặc không phải object: lỗi 400 cho người gọi, không phải lỗi máy chủ */
export const readJson = async (req) => {
  const text = (await readBody(req)).toString('utf8');
  let body;
  try { body = JSON.parse(text || '{}'); } catch { body = undefined; }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw Object.assign(new Error('Yêu cầu không đọc được'), { expose: true, status: 400 });
  return body;
};
export const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const busy = (res) => json(res, { errors: ['Đang chạy test, đợi chạy xong rồi thử lại'] }, 409);

/** Chèn compat.js + icons.js + giao diện chung (ui.css) sau <style> của trang để đè lên kiểu riêng; ?v= để Cloudflare không giữ bản CSS cũ. Script inline được hạ cú pháp cho Safari cũ (legacy.mjs) */
export const withUi = (html) => lowerHtml(html).replace('</head>', () => `${COMPAT}\n${ICONS}\n${FAVICON}\n<link rel="stylesheet" href="ui.css?v=${BOOT}">\n</head>`);

/** Request ghi (không phải GET/HEAD) có header Origin thì phải cùng host với trang này (hoặc nằm trong ALLOWED_ORIGINS, cách nhau dấu phẩy): chặn trang khác gửi form chéo (CSRF) dù cùng domain gốc. Không có Origin (curl, test) thì cho qua. */
export const sameOriginWrite = (req) => {
  const origin = req.headers.origin;
  if (!origin || req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return true;
  if ((process.env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).includes(origin)) return true;
  try { return new URL(origin).host === (req.headers['x-forwarded-host'] || req.headers.host); } catch { return false; }
};
