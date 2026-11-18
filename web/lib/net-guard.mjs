// Chặn SSRF: admin dự án không được khiến server gọi tới địa chỉ nội bộ (loopback, private, link-local, metadata...).
// shortcut: DNS chỉ kiểm tra một lần lúc lưu/thử; không chống DNS rebinding (kết quả phân giải có thể đổi trước lúc gọi thật).
import { lookup } from 'node:dns/promises';

// Tên máy được phép trỏ vào mạng nội bộ (QC_ALLOW_PRIVATE_HOSTS, cách nhau dấu phẩy, không phân biệt hoa thường)
const allowList = () => new Set((process.env.QC_ALLOW_PRIVATE_HOSTS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean));

// IPv4: 0/8, 10/8, 100.64/10, 127/8, 169.254/16, 172.16/12, 192.168/16, multicast + reserved (>= 224)
const privateV4 = (octets) => {
  const [a, b] = octets;
  return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224;
};

// DNS có thể trả IPv6 với đuôi IPv4 dạng chấm (::ffff:127.0.0.1): đổi nhóm đó thành 2 nhóm hex
const expand = (g) => {
  const m = g.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  return m ? [((+m[1] << 8) | +m[2]).toString(16), ((+m[3] << 8) | +m[4]).toString(16)] : [g];
};

// Mở rộng IPv6 (kể cả dạng viết tắt ::) thành 16 byte
function bytesV6(ip) {
  const [head, tail] = ip.split('::');
  const h = (head ? head.split(':') : []).flatMap(expand);
  const t = (tail ? tail.split(':') : []).flatMap(expand);
  const groups = [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t];
  return groups.flatMap((g) => { const n = parseInt(g, 16); return [n >> 8, n & 255]; });
}

function privateV6(ip) {
  const b = bytesV6(ip);
  if (b.every((x) => x === 0)) return true; // ::
  if (b.slice(0, 15).every((x) => x === 0) && b[15] === 1) return true; // ::1
  if ((b[0] & 0xfe) === 0xfc) return true; // fc00::/7 (unique local)
  if (b[0] === 0xfe && (b[1] & 0xc0) === 0x80) return true; // fe80::/10 (link-local)
  if (b.slice(0, 10).every((x) => x === 0) && b[10] === 0xff && b[11] === 0xff) return privateV4(b.slice(12)); // IPv4-mapped ::ffff:a.b.c.d
  return false;
}

const isPrivate = (address) => (address.includes(':') ? privateV6(address) : privateV4(address.split('.').map(Number)));

/** Phản hồi chuyển hướng: fetch với redirect: 'manual' trả về 3xx thay vì tự đi theo */
export const isRedirect = (r) => (r.status >= 300 && r.status < 400) || r.type === 'opaqueredirect';

/** Lỗi chuyển hướng, chỉ nêu origin đích (không phản chiếu nội dung phản hồi); `label` để câu lỗi đúng chỗ: Odoo, API AI, webhook */
export function redirectError(r, base, label = 'này') {
  let dest = '';
  const loc = r.headers?.get?.('location');
  if (loc) {
    try { dest = new URL(loc, base).origin; } catch {}
  }
  const code = (r.status >= 300 && r.status < 400) ? `HTTP ${r.status}` : 'HTTP 30x';
  const hint = dest ? ` (ví dụ ${dest})` : ' (ví dụ https://…)';
  return new Error(`Địa chỉ ${label} chuyển hướng sang nơi khác (${code}). Admin kiểm tra và nhập đúng địa chỉ cuối cùng${hint} trong Cấu hình dự án`);
}

/**
 * Chỉ cho http(s) và mọi địa chỉ phân giải ra phải là địa chỉ công khai; sai thì ném lỗi tiếng Việt ngắn.
 * `resolve` chỉ để test giả lập DNS; truyền thẳng options cũng được. `allowHostExceptions: false` để không dùng
 * QC_ALLOW_PRIVATE_HOSTS (ngoại lệ đó chỉ dành cho Odoo; AI và webhook phải trỏ ra ngoài kể cả host đã cho phép).
 */
export async function assertPublicUrl(input, resolve = lookup, opts = {}) {
  if (resolve && typeof resolve === 'object') { opts = resolve; resolve = lookup; }
  let u;
  try { u = new URL(input); } catch { throw new Error('Địa chỉ không hợp lệ'); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('Chỉ chấp nhận địa chỉ http hoặc https');
  const host = u.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
  if (opts.allowHostExceptions !== false && allowList().has(host)) return u;
  let addresses;
  try { addresses = await resolve(host, { all: true }); } catch { throw new Error('Không phân giải được tên máy chủ này'); }
  if (!addresses.length) throw new Error('Không phân giải được tên máy chủ này');
  if (addresses.some(({ address }) => isPrivate(address))) throw new Error('Địa chỉ này trỏ vào mạng nội bộ, không được phép');
  return u;
}
