import { Locator, Page, expect } from '@playwright/test';
import { textLocator } from './compat';

async function shownValue(field: Locator): Promise<string> {
  if (await field.evaluate((el) => el.matches('input, textarea, select'))) return field.inputValue();
  // Odoo 17 đặt input trong widget thay vì gắn id trực tiếp lên input.
  const input = field.locator('input, textarea, select').first();
  return await input.count() ? input.inputValue() : (await field.innerText()).replace(/\s+/g, ' ').trim();
}

export async function expectFieldValue(field: Locator, value: string, timeout = 10_000) {
  await expect.poll(async () => comparable(await shownValue(field)), { timeout }).toBe(comparable(value));
}

/** So sánh số đầy đủ, chấp nhận dấu phân nhóm en-US và số 0 thập phân mà Odoo hiển thị. */
function comparable(value: string): string {
  const text = value.replace(/\s+/g, ' ').trim().toLowerCase(); // chữ hoa/thường không tính: kịch bản ghi "NCC công ty", Odoo hiện "NCC Công Ty"
  // giao diện tiếng Việt: dấu chấm phân nhóm, dấu phẩy thập phân ("1.234,50", "1,00000")
  const vi = /^[+-]?\d{1,3}(?:\.\d{3})+(?:,\d+)?$/.test(text) || (/^[+-]?\d+,\d+$/.test(text) && !/,\d{3}$/.test(text)) ? text.replace(/\./g, '').replace(',', '.') : text;
  return comparableNumber(vi);
}

function comparableNumber(text: string): string {
  if (!/^[+-]?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(text)) return text;
  const [integer, decimals = ''] = text.replace(/,/g, '').replace(/^[+-]/, '').split('.');
  const whole = integer.replace(/^0+(?=\d)/, '');
  const fraction = decimals.replace(/0+$/, '');
  const sign = text.startsWith('-') && (whole !== '0' || fraction) ? '-' : '';
  return `${sign}${whole}${fraction ? '.' + fraction : ''}`;
}

export async function expectLineValue(cell: Locator, value: string, timeout = 10_000) {
  await expect.poll(async () => comparable(await shownValue(cell)), { timeout }).toBe(comparable(value));
}

export async function expectTextAbsent(page: Page, value: string, timeout = 10_000, extra: string[] = []) {
  await expect(textLocator(page, value, extra).filter({ visible: true })).toHaveCount(0, { timeout });
}

const cellsOf = (rows: Locator) => rows.evaluateAll((trs) => trs.map((tr) => [tr.firstElementChild?.textContent ?? '', tr.lastElementChild?.textContent ?? '']));

/** Số tiền trong ô ("$ 300,000.00", "300.000 ₫" ở en_US...) → chuỗi số để so với `comparable`. */
const money = (text: string) => comparable(text.replace(/[^\d.,+-]/g, ''));

/** Dòng tổng tiền cuối form (Untaxed Amount, Total...): so cả số, bỏ ký hiệu tiền tệ. */
export async function expectTotal(page: Page, labels: string[], value: string, timeout = 10_000) {
  const want = labels.map((l) => l.trim().toLowerCase());
  let seen: string[] = [];
  await expect.poll(async () => {
    const rows = await cellsOf(page.locator('.o_form_view [name="tax_totals"] tr').filter({ visible: true }));
    seen = rows.map(([label]) => label.trim());
    const hit = rows.find(([label]) => want.includes(label.trim().replace(/:$/, '').toLowerCase()));
    return hit ? money(hit[1]) : `(không thấy dòng tổng "${labels[0]}"; đang có: ${seen.join(', ') || 'không có dòng nào'})`;
  }, { timeout }).toBe(comparable(value));
}

/** Nút thống kê trên đầu form ("1 Delivery", "2 Receipts"): so số trên nút. */
export async function expectStat(page: Page, labels: string[], value: string, timeout = 10_000) {
  const want = labels.map((l) => l.trim().toLowerCase());
  const read = async () => {
    const buttons = await page.locator('.o_form_view .oe_stat_button').filter({ visible: true }).evaluateAll((els) => els.map((b) => ({
      label: (b.querySelector('.o_stat_text')?.textContent ?? '').trim(),
      value: (b.querySelector('.o_stat_value')?.textContent ?? '').trim(),
    })));
    const hit = buttons.find((b) => want.includes(b.label.toLowerCase()));
    return hit ? hit.value : `(không thấy nút "${labels[0]}"; đang có: ${buttons.map((b) => b.label).join(', ') || 'không có nút nào'})`;
  };
  await expect.poll(read, { timeout }).toBe(value);
}

/** Dấu "Paid / In Payment / Partial" trên hóa đơn; "Not Paid" = chưa có dấu nào. "Paid" chấp nhận cả "In Payment": Odoo chỉ đổi sang Paid sau khi khớp sao kê ngân hàng. */
export async function expectPayment(page: Page, labels: string[], timeout = 10_000) {
  const want = labels.map((l) => l.trim().toLowerCase());
  if (want.includes('paid')) want.push('in payment');
  await expect.poll(async () => {
    const ribbons = (await page.locator('.o_form_view .o_widget_web_ribbon .ribbon').filter({ visible: true }).evaluateAll((els) => els.map((e) => (e.textContent ?? '').trim().toLowerCase()))).filter(Boolean);
    return ribbons.length ? ribbons.find((r) => want.includes(r)) ?? ribbons[0] : 'not paid';
  }, { timeout }).toBe(want.find((w) => w === 'not paid') ?? want[0]);
}
