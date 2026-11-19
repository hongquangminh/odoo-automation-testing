import type { Page } from '@playwright/test';

const unique = new WeakMap<Page, string>();

/** "{mã duy nhất}" → chuỗi 6 ký tự khác nhau mỗi lần chạy, giữ nguyên trong cả kịch bản (Odoo không cho trùng tên thuế, mã tài khoản...) */
export function uniqueValue(page: Page, value: string): string {
  if (!value.includes('{mã duy nhất}')) return value;
  if (!unique.has(page)) unique.set(page, Date.now().toString(36).slice(-6).toUpperCase());
  return value.replaceAll('{mã duy nhất}', unique.get(page)!);
}
