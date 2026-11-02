import { APIRequestContext } from '@playwright/test';
import { config } from './config';

/** Bản Odoo hỗ trợ chính thức. 20 chưa phát hành bản ổn định: đang giả định giống 18/19, chạy được thì ghi nhận, sai thì sửa ở `OdooApp`/`FormView`. */
export const SUPPORTED_MAJOR = [17, 18, 19, 20];

const cache = new Map<string, number>();

/** Số phiên bản chính của máy chủ (17, 18, 19...), lấy từ endpoint công khai /web/webclient/version_info; lưu lại cho cả lần chạy. */
export async function odooMajor(request: APIRequestContext): Promise<number> {
  const hit = cache.get(config.url);
  if (hit) return hit;
  const res = await request.post('/web/webclient/version_info', { data: { jsonrpc: '2.0', method: 'call', params: {} } });
  const major = Number((await res.json().catch(() => null))?.result?.server_version_info?.[0]);
  if (!major) throw new Error(`Không đọc được phiên bản Odoo từ ${config.url}/web/webclient/version_info (HTTP ${res.status()}). Kiểm tra lại đường dẫn Odoo.`);
  cache.set(config.url, major);
  return major;
}

/** Odoo 17 dùng /web#action=...; từ 18 đổi sang /odoo/action-... */
export const usesOdooPath = (major: number) => major >= 18;
