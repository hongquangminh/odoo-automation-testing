import 'dotenv/config';

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Thiếu biến môi trường ${name}. Xem .env.example`);
  return value;
}

export const config = {
  url: required('ODOO_URL').replace(/\/$/, ''),
  db: process.env.ODOO_DB || '',
  user: required('ODOO_USER'),
  password: required('ODOO_PASSWORD'),
};
