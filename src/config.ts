import 'dotenv/config';

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Thiếu biến môi trường ${name}. Xem .env.example`);
  return value;
}

/** Cho phép ghi 'o19e.m4x.id.vn' không kèm https:// */
const withScheme = (url: string) => (/^https?:\/\//.test(url) ? url : `https://${url}`);

type Role = { name: string; slug: string; user: string; password: string };

const user = required('ODOO_USER');
const password = required('ODOO_PASSWORD');

export const config = {
  // ODOO19E_*: tên biến có sẵn trong cloud environment của dự án
  url: withScheme(process.env.ODOO_URL || process.env.ODOO19E_URL || required('ODOO_URL')).replace(/\/$/, ''),
  db: process.env.ODOO_DB || process.env.ODOO19E_DB || '',
  user,
  password,
  /** Vai trò Odoo của môi trường (web QC truyền qua ODOO_ROLES); chạy tay không có thì chỉ có tài khoản chính */
  roles: JSON.parse(process.env.ODOO_ROLES || 'null') as Role[] ?? [{ name: 'Mặc định', slug: 'mac-dinh', user, password }],
};

/** Tìm vai trò theo slug (tag @vai-tro-<slug>) hoặc theo tên hiển thị (bước "đăng nhập với vai trò ...") */
export function findRole(key: string): Role {
  const k = key.trim().toLowerCase();
  const role = config.roles.find((r) => r.slug === k || r.name.toLowerCase() === k);
  if (!role) throw new Error(`Môi trường chưa khai báo vai trò "${key}". Đang có: ${config.roles.map((r) => r.name).join(', ')}. Admin thêm vai trò ở Cấu hình dự án > Môi trường.`);
  return role;
}
