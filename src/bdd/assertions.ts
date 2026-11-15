import { Locator, Page, expect } from '@playwright/test';
import { textLocator } from './compat';

async function shownValue(field: Locator): Promise<string> {
  if (await field.evaluate((el) => el.matches('input, textarea, select'))) return field.inputValue();
  // Odoo 17 đặt input trong widget thay vì gắn id trực tiếp lên input.
  const input = field.locator('input, textarea, select').first();
  return await input.count() ? input.inputValue() : (await field.innerText()).replace(/\s+/g, ' ').trim();
}

export async function expectFieldValue(field: Locator, value: string, timeout = 10_000) {
  await expect.poll(() => shownValue(field), { timeout }).toBe(value);
}

/** So sánh số đầy đủ, chấp nhận dấu phân nhóm en-US và số 0 thập phân mà Odoo hiển thị. */
function comparable(value: string): string {
  const text = value.replace(/\s+/g, ' ').trim();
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
