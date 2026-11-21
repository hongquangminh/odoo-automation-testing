import { Locator, Page, expect } from '@playwright/test';
import type { OdooRpc } from '../odoo-rpc';
import { textLocator } from './compat';

async function shownValue(field: Locator, firstLineOnly = false): Promise<string> {
  // ô tích chọn: "true"/"false" (inputValue của checkbox luôn là "on", không phân biệt được)
  const value = (el: Locator) => el.evaluate((e) => (e as HTMLInputElement).type === 'checkbox' ? String((e as HTMLInputElement).checked) : (e as HTMLInputElement).value);
  if (await field.evaluate((el) => el.matches('input, textarea, select'))) return value(field);
  // Odoo 17 đặt input trong widget thay vì gắn id trực tiếp lên input.
  const input = field.locator('input, textarea, select').first();
  if (await input.count()) return value(input);
  const text = await field.innerText();
  return (firstLineOnly ? text.split('\n')[0] : text).replace(/\s+/g, ' ').trim();
}

export async function expectFieldValue(field: Locator, value: string, timeout = 10_000) {
  const want = comparable(value);
  await expect.poll(async () => {
    const full = comparable(await shownValue(field));
    // Odoo 19 Enterprise hiện thêm địa chỉ dưới tên đối tác (ô chỉ đọc): tên đứng ở dòng đầu cũng tính là khớp
    return full === want || comparable(await shownValue(field, true)) === want ? want : full;
  }, { timeout }).toBe(want);
}

/** Giá trị do hệ thống sinh ra (số hóa đơn, mã cơ quan thuế...) không biết trước: chỉ cần ô có chữ. */
export async function expectFieldFilled(field: Locator, timeout = 10_000) {
  await expect.poll(async () => (await shownValue(field)).trim().length, { timeout }).toBeGreaterThan(0);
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
  await expect.poll(async () => comparable(await read()), { timeout }).toBe(comparable(value));
}

/** Dấu "Paid / In Payment / Partial" trên hóa đơn; "Not Paid" = chưa có dấu nào. "Paid" và "Partial" chấp nhận cả "In Payment": Odoo Enterprise chỉ đổi sang Paid sau khi khớp sao kê ngân hàng, và hóa đơn trả một phần vẫn hiện "In Payment" cho tới lúc đó (bản Community hiện thẳng Paid/Partial). */
export async function expectPayment(page: Page, labels: string[], timeout = 10_000) {
  const want = labels.map((l) => l.trim().toLowerCase());
  if (want.includes('chưa thanh toán')) want.push('not paid'); // bản tiếng Việt không có dấu khi chưa thanh toán
  if (want.includes('paid') || want.includes('partial')) want.push('in payment');
  await expect.poll(async () => {
    const ribbons = (await page.locator('.o_form_view .o_widget_web_ribbon .ribbon').filter({ visible: true }).evaluateAll((els) => els.map((e) => (e.textContent ?? '').trim().toLowerCase()))).filter(Boolean);
    const hit = ribbons.find((r) => want.includes(r));
    if (!ribbons.length) return want.includes('not paid') ? want[0] : 'not paid'; // chưa có dấu nào = chưa thanh toán; kịch bản ghi nhãn tiếng Việt thì labels đã kèm "Not Paid"
    return hit ? want[0] : ribbons[0]; // khớp bất kỳ nhãn nào được chấp nhận ("Paid" hoặc "In Payment") thì coi như đúng
  }, { timeout }).toBe(want[0]);
}

/**
 * Phiên đã bắt đầu gần nhất của quầy phải đã đóng và ghi sổ (state "closed" = "Closed & Posted"). Đọc qua RPC: danh sách Sessions có sẵn nhiều phiên cũ
 * cùng trạng thái nên kiểm chữ trên màn hình luôn đúng, không chứng minh được phiên của lần chạy này đã đóng (#194).
 * Bỏ qua phiên "opening_control": đóng quầy xong POS tải lại màn đăng nhập quầy và Odoo tự tạo một phiên rỗng như vậy (tên "/"), mới nhất theo id.
 */
export async function expectLastSessionClosed(rpc: Pick<OdooRpc, 'call'>, shop: string) {
  const [session] = await rpc.call<{ name: string; state: string }[]>('pos.session', 'search_read', [[['config_id.name', '=', shop], ['state', '!=', 'opening_control']]], { fields: ['name', 'state'], order: 'id desc', limit: 1 });
  if (!session) throw new Error(`Quầy "${shop}" chưa có phiên nào`);
  if (session.state !== 'closed') throw new Error(`Phiên ${session.name} của quầy "${shop}" đang ở trạng thái "${session.state}", chưa đóng và ghi sổ`);
}

/**
 * Bản ghi account.move đang mở phải là bút toán đảo: có hóa đơn gốc (reversed_entry_id). Hóa đơn nháp bình thường cũng qua được kiểm
 * Draft/khách hàng/số tiền chưa thuế nên các kiểm đó không chứng minh được điều này (#194). Đọc qua RPC vì "Reversal of: INV/…" nằm trong ô nhập.
 */
export async function expectReversalEntry(rpc: Pick<OdooRpc, 'call'>, id: number) {
  const [move] = await rpc.call<{ move_type: string; reversed_entry_id: [number, string] | false }[]>('account.move', 'read', [[id], ['move_type', 'reversed_entry_id']]);
  if (!move?.reversed_entry_id) throw new Error(`Bút toán #${id} (${move?.move_type ?? 'không đọc được'}) không phải bút toán đảo: không có hóa đơn gốc`);
}

