// Cấu hình chung của web QC: thư mục gốc, thư mục chạy, cổng, tài khoản đăng nhập (từ biến môi trường).
import 'dotenv/config';
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const ROOT = resolve(import.meta.dirname, '..', '..');
export const RUNS = join(ROOT, 'runs');
export const PORT = Number(process.env.PORT || 8080);
export const BOOT = Date.now();
export const PE = process.env;
export const { WEB_USER = 'qc', WEB_PASSWORD, ADMIN_USER = 'admin', ADMIN_PASSWORD } = process.env;
if (!WEB_PASSWORD) throw new Error('Thiếu biến môi trường WEB_PASSWORD (mật khẩu đăng nhập trang web)');
mkdirSync(RUNS, { recursive: true });
