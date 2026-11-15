import { Locator, Page } from '@playwright/test';
import { escapeRegex } from '../pages/FormView';

/** Nút có nhãn khác nhau giữa các bản Odoo: nhãn trong kịch bản (bản 19) → nhãn cũ cần thử thêm. */
const BUTTON_ALIASES: Record<string, string[]> = {
  Receive: ['Receive Products'], // đơn mua (17)
  'Create Draft': ['Create Draft Invoice'], // hộp thoại tạo hóa đơn từ đơn bán (17, 18)
  Pay: ['Register Payment'], // hóa đơn: nút trả tiền (17, 18)
  Confirm: ['Ok'], // hộp thoại xác nhận hủy lệnh sản xuất (17)
};

/** Chữ hiển thị khác nhau giữa các bản Odoo, dùng khi "kiểm tra thấy chữ" và tìm nhãn field: nhãn trong kịch bản (bản 19) → nhãn cũ. */
export const TEXT_ALIASES: Record<string, string[]> = {
  'Open Register': ['New Session'], // nút mở quầy trên bảng điều khiển POS (17)
  Contact: ['Customer'], // field liên hệ của cơ hội CRM (17)
};

/** Cùng một bộ nhãn cho cả kiểm tra có và không có chữ trên màn hình. */
export const textLocator = (page: Page, text: string, extra: string[] = []): Locator => [text, ...(TEXT_ALIASES[text] ?? []), ...extra]
  .map((name) => page.getByText(name)).reduce((a, b) => a.or(b));

/** Nút theo nhãn hiển thị (và nhãn cũ, nhãn ngôn ngữ khác nếu có). Thanh giai đoạn (CRM) là nút dạng radio; nút chuyển kiểu xem (List View...) từ 17/18 chỉ có icon + tooltip. */
export function buttonLocator(page: Page, text: string, extra: string[] = []): Locator {
  const names = [text, ...(BUTTON_ALIASES[text] ?? []), ...extra];
  let loc = names
    .map((n) => page.getByRole('button', { name: n, exact: true }).or(page.getByRole('radio', { name: n, exact: true })))
    .reduce((a, b) => a.or(b));
  // nút thống kê (smart button "1 Delivery"): tên nút gồm cả số nên khớp theo chữ nhãn
  loc = loc.or(page.locator('.oe_stat_button').filter({ has: page.locator('.o_stat_text').filter({ hasText: new RegExp(`^\\s*(${names.map(escapeRegex).join('|')})\\s*$`, 'i') }) }));
  // Odoo 19 form: Save/Discard là nút icon không có chữ (chỉ có tooltip "Save manually")
  const icon = { Save: '.o_form_button_save', Discard: '.o_form_button_cancel' }[text];
  if (icon) loc = loc.or(page.locator(icon));
  const view = /^(\w+) View$/.exec(text);
  if (view) loc = loc.or(page.locator(`.o_switch_view[data-tooltip="${view[1]}"]`));
  return loc.filter({ visible: true }).first();
}

/** Hộp thoại xác nhận "Ok" (hủy đơn...) chỉ có từ Odoo 19; bản 17 và 18 hủy luôn. Trả true nếu đã xử lý (kể cả bỏ qua). */
export async function dismissConfirm(page: Page, text: string, major: number): Promise<boolean> {
  if (text !== 'Ok' || major >= 19) return false;
  const ok = buttonLocator(page, text);
  if (await ok.waitFor({ state: 'visible', timeout: 3_000 }).then(() => true, () => false)) await ok.click();
  return true;
}
