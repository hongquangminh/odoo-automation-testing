import 'dotenv/config';

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Thiếu biến môi trường ${name}. Xem .env.example`);
  return value;
}

/** Cho phép ghi 'o19e.m4x.id.vn' không kèm https:// */
const withScheme = (url: string) => (/^https?:\/\//.test(url) ? url : `https://${url}`);

export const config = {
  // ODOO19E_*: tên biến có sẵn trong cloud environment của dự án
  url: withScheme(process.env.ODOO_URL || process.env.ODOO19E_URL || required('ODOO_URL')).replace(/\/$/, ''),
  db: process.env.ODOO_DB || process.env.ODOO19E_DB || '',
  user: required('ODOO_USER'),
  password: required('ODOO_PASSWORD'),
};
