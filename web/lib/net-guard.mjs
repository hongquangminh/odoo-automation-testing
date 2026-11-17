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

// Mở rộng IPv6 (kể cả dạng viết tắt ::) thành 16 byte
function bytesV6(ip) {
  const [head, tail] = ip.split('::');
  const h = head ? head.split(':') : [];
  const t = tail ? tail.split(':') : [];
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

/** Chỉ cho http(s) và mọi địa chỉ phân giải ra phải là địa chỉ công khai; sai thì ném lỗi tiếng Việt ngắn */
export async function assertPublicUrl(input) {
  let u;
  try { u = new URL(input); } catch { throw new Error('Địa chỉ không hợp lệ'); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('Chỉ chấp nhận địa chỉ http hoặc https');
  const host = u.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
  if (allowList().has(host)) return u;
  let addresses;
  try { addresses = await lookup(host, { all: true }); } catch { throw new Error('Không phân giải được tên máy chủ này'); }
  if (!addresses.length) throw new Error('Không phân giải được tên máy chủ này');
  if (addresses.some(({ address }) => isPrivate(address))) throw new Error('Địa chỉ này trỏ vào mạng nội bộ, không được phép');
  return u;
}
